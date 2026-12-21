from backend.contracts import schema
from backend.errors import allow, current, require, valid
from backend.models.base import now
from backend.models.identity import Account, Department, Policy, Settings
from backend.models.work import Job

from .auth import invalidate, invalidate_many, passwords, user_view
from .core import can_cover, eligible, get, rows
from .jobs import finish_attempt
from .query import match, page
from .responsibility import check_queues, repair


def users(ctx, q, key):
    depts = {d.id: d for d in rows(ctx.db, Department)}
    return page(
        q,
        [
            user_view(ctx.db, u, depts)
            for u in rows(ctx.db, Account)
            if match(
                q,
                u.account,
                u.name,
                u.phone,
                departmentId=u.department_id,
                status="ENABLED" if u.enabled else "DISABLED",
                kind=u.roles,
            )
        ],
    )


def staff(ctx, q, key):
    members = ctx.operation == "departmentMembers"
    dept = get(ctx.db, Department, key if members else ctx.dept)
    output = []
    for u in rows(ctx.db, Account, Account.department_id == dept.id):
        if not members and not (u.enabled and match(q, u.name, kind=u.roles)):
            continue
        if not members:
            role = q.get("kind")
            if "ADMIN" in u.roles or (
                role in ("DOCTOR", "NURSE") and not eligible(ctx.db, u, role, dept.id)
            ):
                continue
        row = dict(**u.fields("id name department_id roles"), departmentName=dept.name)
        if members:
            row.update(u.fields("account enabled"))
            row["coverageRoles"] = [
                role
                for role in ("DOCTOR", "NURSE")
                if can_cover(ctx.db, u, role, dept.id)
            ]
        output.append(row)
    return output if members else page(q, output)


def roles(b):
    result = b["roles"]
    valid(
        len(set(result)) == len(result)
        and ("ADMIN" not in result or result == ["ADMIN"]),
        "管理员不得兼任医疗身份",
    )
    return result


def create_user(ctx, b, key):
    dep = get(ctx.db, Department, b["departmentId"])
    valid(not b["account"].isdigit(), "员工登录名不能是纯数字")
    return ctx.add(
        Account,
        account=b["account"].strip().casefold(),
        password_hash=passwords.hash(b["password"]),
        roles=roles(b),
        name=b["name"],
        phone=b["phone"],
        department_id=dep.id,
        force_change=True,
    ).ref()


def update_user(ctx, b, key):
    u = get(ctx.db, Account, key)
    allow(u.id != ctx.actor, "不能变更本人的身份或授权")
    current(u, b)
    op = ctx.operation
    old = u.department_id
    if op == "setEnabled":
        require(u.enabled != b["enabled"], "启停状态未变化")
        ctx.change(u, enabled=b["enabled"])
    else:
        allow(old, "患者账号不能编辑员工授权或密码")
        if op == "updateUser":
            rs = roles(b)
            allow(
                ("ADMIN" in u.roles) == ("ADMIN" in rs), "禁止将管理账号与医疗账号互换"
            )
            dep = get(ctx.db, Department, b["departmentId"])
            ctx.change(
                u, name=b["name"], phone=b["phone"], department_id=dep.id, roles=rs
            )
            if old != dep.id:
                ctx.change(u, managed_departments=[], grants=[], denials=[])
        elif op == "grant":
            granted = set(b["grants"])
            ceiling = set().union(*(schema()["x-role-ceilings"][r] for r in u.roles))
            allow(
                granted <= ceiling
                and set(b["denials"]) <= ceiling
                and not granted.intersection(b["denials"])
            )
            allow(
                not b["managedDepartments"]
                or ("DOCTOR" in u.roles and b["managedDepartments"] == [old])
            )
            ctx.change(
                u,
                grants=b["grants"],
                denials=b["denials"],
                managed_departments=b["managedDepartments"],
            )
        elif op == "resetPassword":
            allow("ADMIN" not in u.roles, "不得代其他管理员重置密码")
            ctx.change(
                u, password_hash=passwords.hash(b["password"]), force_change=True
            )
    if old:
        dep = get(ctx.db, Department, old)
        for name, role in (("manager_ids", "DOCTOR"), ("duty_ids", "NURSE")):
            ids = getattr(dep, name)
            if u.id in ids and not can_cover(ctx.db, u, role, old):
                ctx.change(dep, **{name: [i for i in ids if i != u.id]})
        if u.managed_departments and not can_cover(ctx.db, u, "DOCTOR", old):
            allow(op != "grant", "协调人必须具有同科室完整办理权限")
            ctx.change(u, managed_departments=[])
        repair(ctx, [u], "账号或授权变更")
        check_queues(ctx.db)
    invalidate(ctx.db, u.id)
    return u.ref()


def departments(ctx, q, key):
    all_depts = rows(ctx.db, Department)
    if ctx.operation == "departmentOptions":
        return [d.fields("id name") for d in all_depts]
    return page(
        q,
        [
            d.view("name code parent_id manager_ids duty_ids")
            for d in all_depts
            if match(q, d.code, d.name)
        ],
    )


def department(ctx, b, key):
    parent = b["parentId"]
    while parent:
        valid(parent != key, "上级科室不能构成环")
        parent = get(ctx.db, Department, parent).parent_id
    ids = set(b["dutyIds"] + b["managerIds"])
    people = (
        {p.id: p for p in rows(ctx.db, Account, Account.id.in_(ids))} if ids else {}
    )
    for field, role in (("dutyIds", "NURSE"), ("managerIds", "DOCTOR")):
        valid(len(set(b[field])) == len(b[field]))
        for person_id in b[field]:
            allow(
                key and can_cover(ctx.db, people.get(person_id), role, key),
                "值守或协调人须具有同科室完整办理权限",
            )
    values = {
        "name": b["name"],
        "code": b["code"],
        "parent_id": b["parentId"],
        "duty_ids": b["dutyIds"],
        "manager_ids": b["managerIds"],
    }
    if key:
        dep = get(ctx.db, Department, key)
        current(dep, b)
        ctx.change(dep, **values)
        check_queues(ctx.db)
    else:
        dep = ctx.add(Department, **values)
    return dep.ref()


def update_policy(ctx, b, key):
    p = get(ctx.db, Policy, key)
    current(p, b)
    allow(p.role != "ADMIN", "不得通过角色策略修改自己的授权")
    valid(
        set(b["permissions"]) <= set(schema()["x-role-ceilings"][p.role]),
        "不能超出角色授权上限",
    )
    # Never broaden clinical access to everyone in a department.
    allow(p.scope == b["scope"], "正式范围变更须另行核准，当前只支持责任范围")
    ctx.change(p, permissions=b["permissions"])
    affected = rows(ctx.db, Account, Account.roles.contains([p.role]))
    repair(ctx, affected, "角色权限变更")
    invalidate_many(ctx.db, [u.id for u in affected])
    check_queues(ctx.db)
    return p.ref()


def update_settings(ctx, b, key):
    s = get(ctx.db, Settings, "site")
    current(s, b)
    valid(b["model"] == s.data["model"], "提供方仅由服务端配置")
    if not b["aiEnabled"] and s.data["aiEnabled"]:
        for j in rows(ctx.db, Job, Job.status.in_(["RUNNING", "QUEUED"])):
            if j.lease_token:
                finish_attempt(ctx.db, j, "DISABLED")
            ctx.change(
                j,
                status="CANCELLED",
                lease_token=None,
                lease_until=None,
                last_error="DISABLED",
                finished_at=now(),
            )
    return ctx.change(
        s, data={k: v for k, v in b.items() if k != "expectedVersion"}
    ).ref()


handlers = {
    "users": users,
    "user": lambda c, b, k: user_view(c.db, get(c.db, Account, k)),
    "staff": staff,
    "departmentMembers": staff,
    "createUser": create_user,
    "updateUser": update_user,
    "setEnabled": update_user,
    "resetPassword": update_user,
    "grant": update_user,
    "departmentOptions": departments,
    "departments": departments,
    "createDepartment": department,
    "updateDepartment": department,
    "policies": lambda c, b, k: [
        r.view("role permissions scope") for r in rows(c.db, Policy)
    ],
    "updatePolicy": update_policy,
    "settings": lambda c, b, k: {**get(c.db, Settings, "site").view(), **c.settings},
    "updateSettings": update_settings,
}
