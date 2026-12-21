from collections import Counter
from datetime import timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select

from backend.models.base import now, value
from backend.models.clinical import Recommendation, Report, ReportVersion, Round
from backend.models.execution import Handover, Task
from backend.models.identity import Account, Audit, Patient
from backend.models.work import Finding

from .cases import case_view
from .coordination import nurse_handles_feedback
from .core import LIVE, rows
from .external_receipt import pending as receipt_pending
from .jobs import recent_report_checks
from .operations import logs, metric, series, stats
from .query import bounds, match, page
from .scope import Scope
from .views import appointments, rounds

LOCAL = ZoneInfo("Asia/Shanghai")


def month_window():
    today = now().astimezone(LOCAL)
    month = today.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    labels = []
    for _ in range(6):
        labels.append(month.strftime("%Y-%m"))
        start = month
        month = (month - timedelta(days=1)).replace(day=1)
    return start, list(reversed(labels))


def case_trend(s):
    # Same V4 unit as the case list: currently published case sheets by
    # creation month. Multiple corrections and receipts never add another sheet.
    _, labels = month_window()
    totals = Counter(
        sheet.created_at.astimezone(LOCAL).strftime("%Y-%m")
        for sheet in s.cases.values()
        if sheet.status == "PUBLISHED"
    )
    return series({label: totals[label] for label in labels})


def activity_trend(ctx):
    start, labels = month_window()
    bucket = func.to_char(func.timezone("Asia/Shanghai", Audit.created_at), "YYYY-MM")
    totals = dict(
        ctx.db.execute(
            select(bucket, func.count())
            .where(
                Audit.actor_id == ctx.actor,
                Audit.role == ctx.role,
                Audit.created_at >= start,
                Audit.category == "CLINICAL",
            )
            .group_by(bucket)
        ).all()
    )
    return series({label: totals.get(label, 0) for label in labels})


def round_label(s, r):
    """Use only the rounds and targets in the current assignment scope."""
    patient = s.patients[r.patient_id].name
    target = s.targets[r.target_id]
    identifier = f" · {target.identifier}" if s.role == "DOCTOR" else ""
    return f"{patient} · {target.label} · 第 {r.sequence} 轮{identifier}"


def finding_labels(s, issues):
    # Corrections from one round can arrive together. Fetch the cited revision
    # numbers in one query without loading report text into the worklist.
    revisions = {
        f.id: f.basis["versionIds"][-1]
        for f in issues
        if f.basis.get("decision") and f.basis.get("versionIds")
    }
    codes = {}
    if revisions and "report.read" in s.grants:
        query = (
            select(
                Report.patient_id, Report.code, ReportVersion.id, ReportVersion.version
            )
            .join(ReportVersion, ReportVersion.report_id == Report.id)
            .where(
                Report.patient_id.in_(s.ids),
                ReportVersion.id.in_(set(revisions.values())),
            )
        )
        codes = {
            (pid, vid): f"{code} · V{version}"
            for pid, code, vid, version in s.db.execute(query)
        }
    similar = Counter((f.patient_id, f.summary) for f in issues)
    labels = {}
    for f in issues:
        detail = s.patients[f.patient_id].name
        if f.round_id in s.rounds:
            detail = round_label(s, s.rounds[f.round_id])
        elif (
            similar[f.patient_id, f.summary] > 1
            and "followup.read" in s.grants
            and f.target_id in s.targets
        ):
            target = s.targets[f.target_id]
            detail += f" · {target.label} · {target.identifier}"
        if code := codes.get((f.patient_id, revisions.get(f.id))):
            detail += f" · {code}"
        labels[f.id] = detail
    counts = Counter((f.summary, labels[f.id]) for f in issues)
    for f in issues:
        if counts[f.summary, labels[f.id]] > 1:
            labels[f.id] += f" · 核查号 {f.id[:10]}"
    return labels


def followup_reminders(ctx, s, add):
    cutoff = now().astimezone(LOCAL).date() + timedelta(
        days=ctx.settings["reminderDays"]
    )
    for t in s.tasks.values():
        if t.status != "IN_PROGRESS":
            continue
        r = s.rounds[t.round_id]
        a = s.appointments.get(t.appointment_id)
        due = bounds(s.plans[r.id][0].period)[1]
        linked = s.activities[t.id]
        if any(v.kind == "SUPPLEMENT" and v.status == "OPEN" for v in linked):
            kind = "待补材料"
        elif t.examination_id:
            continue
        elif due < now().astimezone(LOCAL).date():
            kind = "逾期跟进"
        elif (a.date if a else due) <= cutoff:
            kind = "复查提醒"
        elif not any(v.kind in ("VISIT", "PHONE") for v in linked):
            kind = "待联系"
        elif not a and "appointment.manage" in s.grants:
            kind = "预约登记"
        else:
            continue
        add(
            t,
            kind,
            kind,
            "/nurse/tasks/" + r.id,
            round_label(s, r),
            kind in ("待补材料", "逾期跟进", "复查提醒"),
        )


def overview(ctx, *, include_report_checks=False):
    out = {
        "metrics": [],
        "todos": [],
        "cases": [],
        "rounds": [],
        "appointments": [],
        "feedback": [],
        "taskStats": [],
        "caseStats": [],
        "anomalyStats": [],
        "trend": [],
        "departments": [],
        "logs": [],
        "aiEnabled": ctx.ai,
    }
    grants = ctx.grants
    if ctx.role == "ADMIN":
        if "admin.supervise" in grants:
            out["departments"] = stats(ctx.db)
            out["taskStats"] = series(
                dict(
                    ctx.db.execute(
                        select(Task.status, func.count()).group_by(Task.status)
                    ).all()
                )
            )
            out["metrics"] = [
                metric(
                    "患者档案",
                    ctx.db.scalar(select(func.count()).select_from(Patient)),
                    "/admin/supervision",
                ),
                metric(
                    "未关闭计划",
                    ctx.db.scalar(
                        select(func.count())
                        .select_from(Round)
                        .where(Round.status == "OPEN")
                    ),
                    "/admin/supervision",
                ),
                metric(
                    "有效执行任务",
                    ctx.db.scalar(
                        select(func.count())
                        .select_from(Task)
                        .where(Task.status.in_(LIVE))
                    ),
                    "/admin/supervision",
                ),
            ]
        if "admin.user.manage" in grants:
            out["metrics"].append(
                metric(
                    "启用账号",
                    ctx.db.scalar(
                        select(func.count())
                        .select_from(Account)
                        .where(Account.enabled.is_(True))
                    ),
                    "/admin/users",
                )
            )
        if "admin.audit" in grants:
            out["logs"] = logs(ctx, {"pageSize": 6}, "")["items"]
        return out

    s = Scope(ctx)
    todos = out["todos"]

    def add(obj, title, kind, route, detail="", high=False):
        todos.append(
            {
                "id": obj.id + "-" + kind,
                "title": title,
                "kind": kind,
                "route": route,
                "detail": detail,
                "priority": "HIGH" if high else "NORMAL",
                "at": value(obj.updated_at),
            }
        )

    # The doctor's polling endpoint shares the dashboard's worklist rules,
    # but needs none of its case text, task projections or trend charts.
    only_todos = ctx.operation == "todos"
    if not only_todos:
        if "caseSheet.read" in grants:
            out["cases"] = [case_view(s, c) for c in s.cases.values()]
            out["caseStats"] = case_trend(s)
        if "followup.read" in grants:
            out["rounds"] = rounds(s, {})
            out["taskStats"] = series(Counter(t.status for t in s.tasks.values()))
            if ctx.role == "DOCTOR":
                out["trend"] = activity_trend(ctx)
        if "appointment.read" in grants:
            out["appointments"] = sorted(
                appointments(s, {"status": "BOOKED"}), key=lambda x: x["date"]
            )
    if ctx.role == "PATIENT":
        for c in out["cases"]:
            if c["receipt"] and c["receipt"]["status"] == "PENDING":
                add(
                    s.cases[c["id"]],
                    "病例单待确认",
                    "病例单",
                    "/patient/cases/" + c["id"],
                )
        repeated = Counter(
            (r["target"]["label"], r["sequence"], r["plan"]["exam"])
            for r in out["rounds"]
            if r["status"] == "OPEN"
        )
        for r in out["rounds"]:
            row = s.rounds[r["id"]]
            url = "/patient/followups/" + row.id
            detail = (
                f"{r['target']['label']} · 第 {r['sequence']} 轮 · {r['plan']['exam']}"
            )
            if repeated[r["target"]["label"], r["sequence"], r["plan"]["exam"]] > 1:
                detail += " · " + r["target"]["identifier"]
            if r["published"] and not r["published"]["receivedAt"]:
                add(row, "复查安排待确认", "回执", url, detail)
            if r["task"] and r["task"]["needsSupplement"]:
                add(row, "请补充复查材料", "补证", url, detail, high=True)
        todos.sort(key=lambda t: (t["priority"] == "HIGH", t["at"]), reverse=True)
        return out

    if "feedback.manage" in grants:
        from .views import feedback_view

        for tid, acts in s.activities.items():
            t = s.tasks[tid]
            for a in acts:
                if a.kind == "FEEDBACK":
                    if not only_todos:
                        out["feedback"].append(feedback_view(s, t, a))
                    if a.status == "RESOLVED" or (
                        t.status == "CANCELLED" and not a.dispute
                    ):
                        continue
                    answered = any(not rep.get("internal") for rep in a.replies)
                    supervisor = a.status == "ESCALATED" or not nurse_handles_feedback(
                        t
                    )
                    if ctx.role == "DOCTOR" and supervisor:
                        add(
                            a,
                            "反馈待核实" if answered else "反馈待回复",
                            "患者反馈",
                            "/doctor/patients/" + t.patient_id + "?tab=feedback",
                            round_label(s, s.rounds[t.round_id]),
                        )
                    if ctx.role == "NURSE" and not supervisor:
                        add(
                            a,
                            "患者反馈",
                            "待跟进" if answered else "待回复",
                            "/nurse/feedback",
                            round_label(s, s.rounds[t.round_id]),
                        )
    if ctx.role == "DOCTOR":
        issues = []
        if "audit.read" in grants:
            issues = rows(
                ctx.db,
                Finding,
                Finding.patient_id.in_(s.ids),
                Finding.status == "PENDING_REVIEW",
            )
            out["anomalyStats"] = series(Counter(f.kind for f in issues))
            if only_todos and include_report_checks and "report.read" in grants:
                out["reportChecks"] = recent_report_checks(s, issues)
            labels = finding_labels(s, issues)
            for f in issues:
                add(
                    f,
                    f.summary,
                    "核查",
                    "/doctor/audit/" + f.id,
                    labels[f.id],
                    True,
                )
        if "followup.read" in grants:
            missing_rounds = {i.round_id for i in issues if i.kind == "MISSING"}
            for a in s.appointments.values():
                if receipt_pending(s, a):
                    add(
                        a,
                        "请核实外部预约回执",
                        "预约核实",
                        "/doctor/followups/" + a.round_id,
                        s.patients[a.patient_id].name,
                        True,
                    )
            for r in s.rounds.values():
                t = s.task_for.get(r.id)
                url = "/doctor/followups/" + r.id
                detail = round_label(s, r)
                if r.status != "OPEN":
                    continue
                if not t and r.id not in missing_rounds:
                    title = (
                        "确认草稿"
                        if s.plans[r.id][0].status == "PENDING_REVIEW"
                        else "登记任务"
                    )
                    add(r, title, "安排", url, detail)
                elif t and t.status == "PENDING_ASSIGNMENT":
                    add(t, "待分派", "执行", url, detail)
                elif (
                    t
                    and t.status == "PENDING_REVIEW"
                    and "report.medicalReview" in grants
                ):
                    add(t, "复查结果待审核", "审核", url, detail, True)
                if t and not any(p.status == "PUBLISHED" for p in s.round_pubs[r.id]):
                    add(r, "待发布安排", "发布", url, detail)
                if t and "appointment.read" in grants:
                    for c in s.changes[t.id]:
                        if c.status == "PROCESSING":
                            add(c, "计划外改期待审批", "改期", url, detail)
            if "report.medicalReview" in grants:
                displayed = {f.recommendation_id for f in issues}
                for rec in rows(
                    ctx.db,
                    Recommendation,
                    Recommendation.round_id.in_(s.rounds),
                    Recommendation.next_round_id.is_(None),
                ):
                    previous = s.rounds[rec.round_id]
                    if previous.status == "CANCELLED" or rec.id in displayed:
                        continue
                    if rec.status == "PENDING_REVIEW" or (
                        rec.status == "CONFIRMED" and previous.status == "COMPLETED"
                    ):
                        add(
                            rec,
                            "下一轮建议",
                            "独立审核",
                            "/doctor/followups/" + rec.round_id,
                            round_label(s, previous),
                        )
        out["metrics"] = [
            metric("医生待办", len(todos), "/doctor/todos"),
            metric(
                "未关闭计划",
                sum(r["status"] == "OPEN" for r in out["rounds"]),
                "/doctor/followups?status=OPEN",
            ),
            metric(
                "有效执行任务",
                sum(
                    bool(r["task"]) and r["task"]["status"] in LIVE
                    for r in out["rounds"]
                ),
                "/doctor/followups?kind=LIVE",
            ),
            metric(
                "执行中",
                sum(
                    bool(r["task"]) and r["task"]["status"] == "IN_PROGRESS"
                    for r in out["rounds"]
                ),
                "/doctor/followups?kind=IN_PROGRESS",
            ),
        ]
        if "patient.read" in grants:
            out["metrics"].append(
                metric("负责患者", len(s.patients), "/doctor/patients")
            )
        if "followup.read" in grants:
            out["metrics"].append(
                metric(
                    "已完成随访",
                    sum(r.status == "COMPLETED" for r in s.rounds.values()),
                    "/doctor/followups?status=COMPLETED",
                )
            )
    else:
        if "followup.read" in grants:
            followup_reminders(ctx, s, add)
        if "followup.accept" in grants:
            for t in rows(
                ctx.db,
                Task,
                Task.assigned_id == ctx.actor,
                Task.status == "PENDING_ACCEPTANCE",
                Task.department_id == ctx.dept,
            ):
                add(t, "任务待签收", "签收", "/nurse/tasks")
        if "handover.read" in grants:
            for h in rows(
                ctx.db,
                Handover,
                Handover.to_id == ctx.actor,
                Handover.status == "PENDING",
            ):
                add(h, "交接待接收", "交接", "/nurse/handovers")
        if "report.verifyMaterials" in grants:
            for d in s.reports.values():
                if d.status == "PENDING_CHECK":
                    r = s.rounds.get(d.round_id)
                    add(
                        d,
                        "材料待核对",
                        "核验",
                        "/nurse/reports/" + d.id,
                        round_label(s, r) if r else "",
                        high=True,
                    )
        if {"appointment.manage", "appointment.read"} <= grants:
            for task_id, requests in s.changes.items():
                r = s.rounds[s.tasks[task_id].round_id]
                for c in requests:
                    if c.status == "PENDING":
                        add(
                            c,
                            "改期待协调",
                            "预约",
                            "/nurse/tasks/" + r.id,
                            f"{round_label(s, r)} · 申请 {c.desired_date}",
                        )
        out["metrics"] = [
            metric("护士待办", len(todos), "/nurse/assistant"),
            metric(
                "执行中",
                sum(r["task"]["status"] == "IN_PROGRESS" for r in out["rounds"]),
                "/nurse/tasks?status=IN_PROGRESS",
            ),
            metric(
                "待协调",
                sum(t["kind"] == "预约" for t in todos),
                "/nurse/appointments?tab=changes&status=PENDING",
            ),
            metric(
                "逾期任务",
                sum(r["overdue"] for r in out["rounds"]),
                "/nurse/tasks?kind=OVERDUE",
            ),
        ]
    todos.sort(key=lambda t: (t["priority"] == "HIGH", t["at"]), reverse=True)
    return out


def dashboard(ctx, q, key):
    data = overview(ctx, include_report_checks=q.get("includeReportChecks") == "1")
    if ctx.operation == "todos":
        ctx.can("todo.read")
        result = page(
            q,
            [
                i
                for i in data["todos"]
                if match(
                    q, i["title"], i["detail"], kind=i["kind"], status=i["priority"]
                )
            ],
        )
        if "reportChecks" in data:
            result["reportChecks"] = data["reportChecks"]
        return result
    if ctx.operation == "assistant":
        drafts = []
        for r in data["rounds"]:
            task = r["task"]
            if not task or task["status"] != "IN_PROGRESS":
                continue
            done = ["已签收"]
            remaining = []
            if task["contacted"]:
                done.append("已联系")
            else:
                remaining.append("联系患者")
            if task["appointment"]:
                done.append("已登记预约")
            if r["examinedAt"]:
                done.append("已记录检查")
            if task["needsSupplement"]:
                remaining.append("跟进补证")
            elif not r["examinedAt"]:
                remaining.append("核对检查进度")
            else:
                remaining.append("核实材料及审核状态")
            reminder = (
                "请查看已发布的随访安排，如有问题请联系科室。"
                if r["published"]
                else "请联系科室核对随访进度。"
            )
            drafts.append(
                {
                    "task": task,
                    "reminder": reminder,
                    "done": "、".join(done),
                    "remaining": "、".join(remaining),
                }
            )
        pairs = [
            {
                "feedback": f,
                "category": "已提交医生" if f["status"] == "ESCALATED" else "待跟进",
                "candidate": "请核实原文并记录处理结果"
                if f["status"] != "ESCALATED"
                else "待主管医生核实",
            }
            for f in data["feedback"]
            if f["status"] != "RESOLVED"
        ]
        return {
            "enabled": False,
            "summary": f"当前有 {len(drafts)} 项执行中任务，{len(pairs)} 条反馈待处理。草稿按任务记录生成，请核对后操作。",
            "priorities": data["todos"],
            "pairs": pairs,
            "drafts": drafts,
        }
    return data


handlers = {"dashboard": dashboard, "todos": dashboard, "assistant": dashboard}
