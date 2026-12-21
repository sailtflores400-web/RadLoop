"""A missing forward reference cannot turn a historical file into a new upload."""

from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import File

from .test_case_basis import sheet
from .test_exam_registration import payload
from .test_plans import setup, version
from .test_records import file, target


def test_prior_case_versions_still_protect_an_attachment(doctor, bound):
    pid, patient = bound
    t = dict(target(doctor, pid), label="右肺上叶结节")
    fid = file(doctor)
    original = sheet(pid, t, fileIds=[fid])
    first = doctor.post("/case-sheets/publications", {"draft": original})
    path = "/case-sheets/" + first["id"]
    correction = path + "/corrections"
    second = doctor.post(correction, version(first, **original, reason="沿用附件"))
    doctor.post(correction, version(second, **sheet(pid, t), reason="新版本不附原件"))
    url = "/files/" + fid
    patient.get(url, status=403)
    assert doctor.get(url)["file"]["id"] == fid
    with Session(engine()) as db, db.begin():
        # Fault injection only in this test's isolated copy.
        db.get(File, fid).case_id = None
        v = db.get(File, fid).version
    doctor.get(url, status=403)
    doctor.post("/case-sheets", original, status=403)
    doctor.request("DELETE", url, {"expectedVersion": v}, status=409)
    assert [r["fileIds"] for r in doctor.get(path + "/versions")] == [[], [fid], [fid]]
    with Session(engine()) as db:
        assert db.get(File, fid).content == b"text"


def test_report_version_protects_file_even_if_ownership_pointer_is_missing(
    doctor, nurse, bound
):
    pid, p = bound
    url, _ = setup(doctor, pid, nurse)
    data = {"file": ("fiction.txt", b"original", "text/plain")}
    fid = p.post("/files", files=data, key="firstAttachment")["id"]
    report = p.post("/reports", payload(p.get(url)["task"], fid))
    path = "/files/" + fid
    with Session(engine()) as db, db.begin():
        db.get(File, fid).report_id = None
        v = db.get(File, fid).version
    p.get(path, status=403)
    p.post("/files", files=data, key="firstAttachment", status=403)
    p.post("/reports", payload(p.get(url)["task"], fid), status=403)
    p.request("DELETE", path, {"expectedVersion": v}, status=409)
    assert doctor.get("/reports/" + report["id"])["current"]["fileIds"] == [fid]
    with Session(engine()) as db:
        assert db.get(File, fid).content == b"original"
