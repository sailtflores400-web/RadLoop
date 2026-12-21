import base64
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import array

from backend.errors import allow, current, require, valid
from backend.models.clinical import Case, CaseVersion, File, Report, ReportVersion

from .core import get
from .scope import Scope


def file_view(f):
    return f.view("name type size owner_id")


def upload(ctx, b, key):
    if ctx.role == "PATIENT":
        allow(ctx.bound)
    mime, raw = ctx.file
    name = b["file"]
    valid(
        0 < len(raw) <= min(20, ctx.settings["maxFileMB"]) * 1024**2,
        "文件为空或超出大小限额",
    )
    valid(
        len(name) <= 80
        and Path(name).name == name
        and "\\" not in name
        and not any(ord(ch) < 32 for ch in name)
    )
    valid(
        mime == "text/plain" and name.lower().endswith(".txt") and b"\x00" not in raw,
        "隔离演练仅接受 UTF-8 文本 .txt",
    )
    try:
        valid(bool(raw.decode("utf-8").strip()))
    except UnicodeError:
        valid(False, "请提供 UTF-8 文本")
    f = ctx.add(
        File, name=name, type=mime, size=len(raw), owner_id=ctx.actor, content=raw
    )
    ctx.proof["temporary"] = f.id
    return file_view(f)


def referenced(db, ids):
    """Check all historical versions in one query, even if a forward link is missing."""
    keys = array(ids)
    case = select(CaseVersion.id).where(CaseVersion.data["fileIds"].has_any(keys))
    report = select(ReportVersion.id).where(ReportVersion.file_ids.has_any(keys))
    return db.scalar(select(case.exists() | report.exists()))


def attach(ctx, ids, *, case_id=None, report_id=None, inherited=()):
    valid(len(ids) == len(set(ids)) and len(ids) <= 10)
    if not ids:
        return
    files = list(
        ctx.db.scalars(
            select(File).where(File.id.in_(ids)).order_by(File.id).with_for_update()
        )
    )
    valid(len(files) == len(ids), "附件失效")
    staged = []
    for f in files:
        if case_id and f.case_id == case_id and f.id in inherited:
            continue
        allow(
            f.owner_id == ctx.actor and not f.case_id and not f.report_id,
            "附件已引用或不属于当前账号",
        )
        staged.append(f)
    if staged:
        allow(not referenced(ctx.db, [f.id for f in staged]), "附件已被引用")
    for f in staged:
        ctx.change(f, case_id=case_id, report_id=report_id)


def discard(ctx, b, key):
    f = ctx.db.get(File, key, with_for_update=True)
    require(f, "附件不存在", "NOT_FOUND", 404)
    allow(f.owner_id == ctx.actor)
    require(not f.case_id and not f.report_id, "仅限移除临时附件")
    current(f, b)
    require(not referenced(ctx.db, [key]), "仅限移除临时附件")
    ctx.db.delete(f)
    return {"message": "已移除临时文件"}


def download(ctx, b, key):
    f = get(ctx.db, File, key)
    if f.case_id:
        ctx.can("caseSheet.read")
        sheet = get(ctx.db, Case, f.case_id)
        s = Scope(ctx, sheet.patient_id)
        allow(sheet.id in s.cases)
        allow(
            ctx.role == "DOCTOR" or f.id in s.case_versions[sheet.id][0].data["fileIds"]
        )
    elif f.report_id:
        ctx.can("report.read")
        d = get(ctx.db, Report, f.report_id)
        s = Scope(ctx, d.patient_id)
        allow(d.id in s.reports)
        allow(ctx.role == "DOCTOR" or f.id in s.versions[d.id][0].file_ids)
    else:
        allow(f.owner_id == ctx.actor and not referenced(ctx.db, [key]))
        if ctx.role == "PATIENT":
            ctx.can("patient.self", "followup.read", "report.read")
            allow(ctx.bound)
        elif ctx.role == "NURSE":
            ctx.can("report.verifyMaterials")
        else:
            ctx.can("caseSheet.create")
    return {"file": file_view(f), "base64": base64.b64encode(f.content).decode()}


handlers = {"upload": upload, "download": download, "discardFile": discard}
