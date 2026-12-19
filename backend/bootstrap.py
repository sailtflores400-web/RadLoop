"""Only for a freshly migrated, explicitly isolated demonstration database."""

from sqlalchemy.orm import Session

from .contracts import schema
from .db import engine, ready
from .models.identity import Account, Department, Policy, Settings
from .services.auth import isolated, passwords
from .services.core import insert, one


def initialize(users):
    if not (isolated() and engine().url.database == "radloop_test" and ready()):
        raise RuntimeError("Only for isolated, migrated databases")
    with Session(engine()) as db, db.begin():
        if one(db, Settings):
            raise RuntimeError("Already initialized")
        for role, grants in schema()["x-role-ceilings"].items():
            scope = {
                "DOCTOR": "PATIENTS",
                "NURSE": "TASKS",
                "PATIENT": "SELF",
                "ADMIN": "ORGANIZATION",
            }[role]
            insert(db, Policy, id=role, role=role, permissions=grants, scope=scope)
        dep = insert(db, Department, name="虚构影像科", code="DEMO")
        for login, name, role, password, designation in users:
            u = insert(
                db,
                Account,
                account=login,
                name=name,
                roles=[role],
                department_id=dep.id,
                password_hash=passwords.hash(password),
            )
            if designation == "manager":
                dep.manager_ids = dep.manager_ids + [u.id]
            if designation == "duty":
                dep.duty_ids = dep.duty_ids + [u.id]
        insert(
            db,
            Settings,
            id="site",
            data={
                "hospital": "影迹虚构医院",
                "contact": "科室值守队列",
                "sessionMinutes": 60,
                "reminderDays": 3,
                "notifications": True,
                "maxFileMB": 5,
                "aiEnabled": True,
                "model": "服务端配置",
            },
        )
