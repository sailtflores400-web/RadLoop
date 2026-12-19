import hashlib
import json
from dataclasses import dataclass, field
from functools import cached_property

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from backend.contracts import routes, schema
from backend.errors import allow, require
from backend.models.base import now, uid, value
from backend.models.clinical import CaseVersion, Plan, Publication, ReportVersion, Round
from backend.models.execution import Task
from backend.models.identity import (
    Account,
    Audit,
    Binding,
    Department,
    LoginSession,
    Notice,
    Patient,
    Policy,
    Settings,
)
from inference.provider import Config


def digest(data):
    if not isinstance(data, str):
        data = json.dumps(
            data, sort_keys=True, ensure_ascii=False, separators=(",", ":")
        )
    return hashlib.sha256(data.encode()).hexdigest()


def lock(db, key, shared=False):
    fn = "pg_advisory_xact_lock_shared" if shared else "pg_advisory_xact_lock"
    db.execute(text(f"SELECT {fn}(hashtextextended(:key, 0))"), {"key": key})


def get(db, model, key):
    row = db.get(model, key) if key else None
    require(row is not None, "记录不存在或已失效", "NOT_FOUND", 404)
    return row


def _ordered(model, clauses):
    """Keep single-record and grouped reads on the same business revision."""
    stmt = select(model).where(*clauses)
    if model in (CaseVersion, ReportVersion):
        # Immutable revisions have a per-document sequence, even if clocks drift.
        return stmt.order_by(model.version.desc(), model.id)
    if model is Plan:
        # Plan.version is an optimistic lock on one row, not the plan sequence.
        # Each revision supersedes its predecessor, including edits to drafts.
        stmt = stmt.order_by(Plan.status == "SUPERSEDED")
    return stmt.order_by(model.created_at.desc(), model.id)


def rows(db, model, *clauses):
    return list(db.scalars(_ordered(model, clauses)))


def one(db, model, *clauses):
    return db.scalar(_ordered(model, clauses).limit(1))


def insert(db, model, **values):
    item = model(**values)
    db.add(item)
    db.flush()
    return item


def modify(item, **values):
    for key, v in values.items():
        setattr(item, key, v)
    item.version += 1
    item.updated_at = now()
    return item


def permissions(db, user, role):
    # A service session lives for one request. Keep policy rows referenced so
    # SQLAlchemy's weak identity map does not re-read a role for each employee.
    policies = db.info.setdefault("policies", {})
    if role not in policies:
        policies[role] = get(db, Policy, role)
    policy = policies[role]
    allowed = (set(policy.permissions) | set(user.grants)) & set(
        schema()["x-role-ceilings"][role]
    )
    allowed -= set(user.denials)
    while True:
        deny = {
            p
            for p, deps in schema()["x-permission-dependencies"].items()
            if p in allowed and not allowed.issuperset(deps)
        }
        if not deny:
            return allowed
        allowed -= deny


def eligible(db, person, role, dept):
    if not (
        person
        and person.enabled
        and not person.force_change
        and role in person.roles
        and person.department_id == dept
    ):
        return False
    essentials = {
        "DOCTOR": {
            "patient.read",
            "followup.plan",
            "followup.register",
            "followup.complete",
            "followup.assign",
            "audit.review",
            "feedback.manage",
            "appointment.read",
        },
        "NURSE": {
            "followup.accept",
            "appointment.manage",
            "contact.create",
            "report.verifyMaterials",
            "feedback.manage",
            "handover.accept",
        },
    }
    return permissions(db, person, role).issuperset(essentials[role])


def can_cover(db, person, role, dept):
    grant = "followup.duty" if role == "NURSE" else "patient.transfer"
    return eligible(db, person, role, dept) and grant in permissions(db, person, role)


def authorized_coverage(db, department, role, members):
    def listed(user):
        if role == "NURSE":
            return user.id in department.duty_ids
        return (
            user.id in department.manager_ids
            or department.id in user.managed_departments
        )

    return [u for u in members if listed(u) and can_cover(db, u, role, department.id)]


def coverage(db, dept, role):
    department = get(db, Department, dept)
    members = rows(
        db, Account, Account.department_id == dept, Account.enabled.is_(True)
    )
    return authorized_coverage(db, department, role, members)


@dataclass
class Context:
    db: Session
    config: Config
    operation: str
    request_id: str = field(default_factory=uid)
    session: LoginSession | None = None
    user: Account | None = None
    role: str = ""
    grants: set = field(default_factory=set)
    bound: str | None = None
    manager: bool = False
    duty: bool = False
    changes: list = field(default_factory=list)
    proof: dict = field(default_factory=dict)
    file: tuple | None = None
    reason: str = ""

    @property
    def actor(self):
        return self.user.id if self.user else "system"

    @property
    def dept(self):
        return self.user.department_id

    @cached_property
    def settings(self):
        return get(self.db, Settings, "site").data

    @property
    def ai(self):
        return self.config.provider != "off" and self.settings["aiEnabled"]

    def authorize(self, token):
        op = routes()[self.operation][2]
        perm = op["x-permission"]
        if perm == "public":
            return
        self.session = self.db.get(LoginSession, digest(token)) if token else None
        s = self.session
        require(
            s and not s.revoked_at and s.expires_at > now(),
            "会话已失效，请重新登录",
            "SESSION_EXPIRED",
            401,
        )
        self.user = get(self.db, Account, s.user_id)
        self.role = s.role
        require(
            self.user.enabled and s.role in self.user.roles,
            "账号或授权已失效",
            "SESSION_REVOKED",
            401,
        )
        if self.user.force_change:
            allow(
                self.operation in ("me", "logout", "changePassword"), "请先修改临时密码"
            )
        self.grants = permissions(self.db, self.user, s.role)
        allow(self.role in op["x-roles"])
        if perm != "session":
            self.can(perm)
        more = op.get("x-additional-any-of-by-role", {}).get(self.role)
        if more:
            allow(self.grants.intersection(more))
        if self.role == "PATIENT":
            self.can(*op.get("x-patient-required-permissions", []))
            bind = one(
                self.db,
                Binding,
                Binding.user_id == self.actor,
                Binding.revoked_at.is_(None),
            )
            self.bound = (
                bind.patient_id if bind and "patient.self" in self.grants else None
            )
        if self.role in ("DOCTOR", "NURSE"):
            dep = get(self.db, Department, self.dept)
            authorized = bool(authorized_coverage(self.db, dep, self.role, [self.user]))
            self.manager = self.role == "DOCTOR" and authorized
            self.duty = self.role == "NURSE" and authorized

    def can(self, *keys):
        allow(self.grants.issuperset(keys))

    def patient(self, key):
        p = get(self.db, Patient, key)
        if self.role == "DOCTOR":
            allow(self.actor == p.doctor_id and self.dept == p.department_id)
        elif self.role == "PATIENT":
            allow(self.bound == key)
        elif self.role == "NURSE":
            allow(
                self.dept == p.department_id
                and one(
                    self.db,
                    Task,
                    Task.patient_id == key,
                    Task.owner_id == self.actor,
                    Task.status.in_(ACTIVE),
                )
            )
        else:
            allow(False)
        self.proof["patient"] = key
        return p

    def round(self, key, *, allow_private=False):
        r = get(self.db, Round, key)
        self.patient(r.patient_id)
        if self.role == "NURSE":
            allow(
                one(
                    self.db,
                    Task,
                    Task.round_id == key,
                    Task.owner_id == self.actor,
                    Task.status.in_(ACTIVE),
                )
            )
        if self.role == "PATIENT" and not allow_private:
            self.can("followup.read")
            pub = one(
                self.db,
                Publication,
                Publication.round_id == key,
                Publication.status == "PUBLISHED",
            )
            allow(pub)
            self.proof["publication"] = pub.id
        self.proof["round"] = key
        return r

    def task(self, key, active=False):
        t = get(self.db, Task, key)
        self.round(t.round_id)
        if self.role == "NURSE":
            allow(t.owner_id == self.actor)
        if active:
            require(t.status == "IN_PROGRESS", "仅执行中的任务可操作")
        self.proof["task"] = key
        return t

    def change(self, item, **values):
        safe = {
            "status",
            "requires_coordination",
            "doctor_id",
            "owner_id",
            "assigned_id",
            "plan_id",
            "appointment_id",
            "enabled",
            "roles",
            "department_id",
            "grants",
            "denials",
            "managed_departments",
            "manager_ids",
            "duty_ids",
            "permissions",
            "scope",
            "valid_to",
            "result_under_review",
            "examination_id",
            "case_id",
            "round_id",
            "next_round_id",
            "needs_doctor",
            "date",
            "user_id",
            "revoked_at",
            "consumed_at",
        }
        keys = safe.intersection(values)
        before = {"version": item.version, **{k: value(getattr(item, k)) for k in keys}}
        modify(item, **values)
        self.changes.append(
            {
                "table": item.__tablename__,
                "id": item.id,
                "before": before,
                "after": {
                    "version": item.version,
                    **{k: value(getattr(item, k)) for k in keys},
                },
            }
        )
        return item

    def add(self, model, **values):
        obj = insert(self.db, model, **values)
        return self.record_insert(obj, values)

    def record_insert(self, obj, values):
        self.changes.append(
            {
                "table": obj.__tablename__,
                "id": obj.id,
                "before": None,
                "after": {
                    "version": obj.version,
                    **{
                        k: value(values[k])
                        for k in (
                            "status",
                            "role",
                            "decision",
                            "doctor_id",
                            "user_id",
                            "plan_id",
                            "case_id",
                            "case_version_id",
                            "source_version_id",
                            "round_id",
                            "evidence_ids",
                            "patient_id",
                            "task_id",
                        )
                        if k in values
                    },
                },
            }
        )
        return obj

    def log(self, resource, category, reason=""):
        insert(
            self.db,
            Audit,
            actor_id=self.actor,
            role=self.role,
            action=self.operation,
            category=category,
            request_id=self.request_id,
            resource=resource,
            reason=reason or self.reason,
            changes=self.changes,
        )

    def notify(
        self,
        user,
        role,
        title,
        route,
        patient_id=None,
        content=None,
        *,
        work=False,
        publication_id=None,
        round_id=None,
    ):
        if user and (not work or self.settings["notifications"]):
            insert(
                self.db,
                Notice,
                user_id=user,
                role=role,
                title=title,
                route=route,
                patient_id=patient_id,
                content=content,
                publication_id=publication_id,
                round_id=round_id,
            )

    def to_patient(
        self, key, title, route, content=None, *, publication_id=None, mandatory=False
    ):
        b = one(
            self.db,
            Binding,
            Binding.patient_id == key,
            Binding.revoked_at.is_(None),
            Binding.consumed_at.is_not(None),
        )
        if mandatory:
            require(b, "患者尚未绑定，无法发送站内提醒，请另行联系")
        if b:
            self.notify(
                b.user_id,
                "PATIENT",
                title,
                route,
                key,
                content,
                publication_id=publication_id,
            )

    def to_round(self, r, title, content=None, *, mandatory=False):
        pub = one(
            self.db,
            Publication,
            Publication.round_id == r.id,
            Publication.status == "PUBLISHED",
        )
        if mandatory:
            require(pub, "请医生先发布当前安排")
        if pub:
            self.to_patient(
                r.patient_id,
                title,
                "/patient/followups/" + r.id,
                content,
                publication_id=pub.id,
                mandatory=mandatory,
            )


ACTIVE = ("IN_PROGRESS", "PENDING_REVIEW")
LIVE = ("PENDING_ASSIGNMENT", "PENDING_ACCEPTANCE", *ACTIVE)
