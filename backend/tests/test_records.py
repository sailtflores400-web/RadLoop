import secrets

from .conftest import person


def target(doctor, pid, label="右肺上叶结节", description=""):
    return doctor.post(
        "/followup-targets",
        {"patientId": pid, "label": label, "description": description},
    )


def sign(doctor, pid, tid, content="虚构原文，建议对照复查。", **kwargs):
    body = {
        "patientId": pid,
        "code": "D-" + secrets.token_hex(5),
        "exam": "胸部 CT",
        "hospital": "虚构院",
        "kind": "ORIGINAL",
        "examDate": "2026-01-10",
        "signedAt": "2026-01-10T11:00:00+08:00",
        "content": content,
        "targetIds": [tid] if tid else [],
        "parentVersionId": None,
        "conclusion": "UNSPECIFIED",
    }
    return doctor.post("/documents", {**body, **kwargs})


def file(actor, content=b"text"):
    return actor.post("/files", files={"file": ("fiction.txt", content, "text/plain")})[
        "id"
    ]


def test_case_versions(doctor, bound, api, database):
    pid, patient = bound
    t = target(doctor, pid)
    d = sign(doctor, pid, t["id"])
    path = "/reports/" + d["id"]
    patient.get(path, status=403)
    version = doctor.get(path)["current"]["id"]
    fid = file(doctor)
    b = {
        "patientId": pid,
        "exam": "胸部 CT",
        "examDate": "2026-01-10",
        "department": "虚构科室",
        "reportIds": [d["id"]],
        "reportVersionIds": [version],
        "fileIds": [fid],
        "content": "虚构公开内容",
        "opinion": "复核",
        "targetId": t["id"],
        "targetLabel": "右肺上叶结节",
        "period": None,
        "requirements": "",
    }
    draft = doctor.post("/case-sheets", b)
    url = "/case-sheets/" + draft["id"]
    assert doctor.get(url + "/preview")["status"] == "DRAFT"
    patient.get(url, status=403)
    patient.get("/files/" + fid, status=403)
    pub = doctor.post(url + "/publish", {"expectedVersion": draft["version"]})
    assert patient.get(path)["current"]["id"] == version
    assert patient.get("/files/" + fid)["file"]["id"] == fid
    old = patient.get(url)
    ack = patient.post(
        url + "/acknowledgements",
        {"expectedVersion": pub["version"], "publicationId": old["publication"]["id"]},
    )
    new = doctor.post(
        url + "/corrections", dict(**b, expectedVersion=ack["version"], reason="修订")
    )
    assert patient.get(url)["receipt"]["status"] == "PENDING"
    patient.post(
        url + "/acknowledgements",
        {"expectedVersion": new["version"], "publicationId": old["publication"]["id"]},
        status=409,
    )
    assert doctor.get(url + "/versions")[1]["receipt"]["status"] == "ACKNOWLEDGED"
    patient.get(url + "/versions", status=403)
    api.login("docb", database).get("/files/" + fid, status=403)
    doctor.post(
        url + "/withdraw", {"expectedVersion": new["version"], "reason": "核对"}
    )
    patient.get(url, status=403)
    patient.get(path, status=403)
    patient.get("/files/" + fid, status=403)


def test_file_and_idempotency(doctor):
    for filename, content in [
        ("x.html", b"x"),
        ("x.txt", b"\x00"),
        ("x.txt", b""),
        ("x.txt", b"\xff"),
    ]:
        doctor.post(
            "/files", files={"file": (filename, content, "text/plain")}, status=422
        )
    k = secrets.token_hex(16)
    b = person()
    r = doctor.post("/patients", b, key=k)
    assert doctor.post("/patients", b, key=k) == r
    doctor.post("/patients", dict(b, name="不同载荷"), key=k, status=409)


def test_exact_codepoint_limit_is_not_utf16_or_bytes(doctor, bound):
    pid, _ = bound
    label = "🫁" * 79 + "甲"
    t = target(doctor, pid, label)
    content = "🫁" * 4998 + "\n。"
    doc = sign(doctor, pid, t["id"], content)
    d = doctor.get("/reports/" + doc["id"])
    assert d["current"]["content"] == content
    doctor.post(
        "/documents/" + doc["id"] + "/corrections",
        {
            "expectedVersion": d["version"],
            "reason": "边界测试",
            "targetIds": [t["id"]],
            "content": content + "乙",
        },
        status=422,
    )
    assert doctor.get("/reports/" + doc["id"]) == d


def test_external_ids_cannot_be_duplicated_by_padding(doctor):
    data = person()
    pid = doctor.post("/patients", data)["id"]
    t = target(doctor, pid)
    doc = {
        "kind": "ORIGINAL",
        "patientId": pid,
        "code": "R-EQUALITY",
        "exam": "胸部 CT",
        "content": "  原文首尾和内嵌空白必须保留。\n",
        "examDate": "2026-01-10",
        "signedAt": "2026-01-10T11:00:00+08:00",
        "hospital": "虚构院",
        "targetIds": [t["id"]],
        "parentVersionId": None,
        "conclusion": "UNSPECIFIED",
    }
    path = "/appointments/external"
    booking = {
        "patientId": pid,
        "code": "B-EQUALITY",
        "targetId": t["id"],
        "exam": "胸部 CT",
        "date": "2026-09-10",
        "slot": "10:00",
        "hospital": "虚构院",
    }
    signed = doctor.post("/documents", doc)
    doctor.post(path, booking)
    for url, field, body in [
        ("/patients", "number", data),
        ("/documents", "code", doc),
        (path, "code", booking),
    ]:
        for value in (" " + body[field], body[field] + "\u3000", body[field] + "\n"):
            doctor.post(url, {**body, field: value}, status=422)
    assert doctor.get("/patients")["total"] == 1
    assert (
        doctor.get("/documents")["total"] == doctor.get("/appointments")["total"] == 1
    )
    assert (
        doctor.get("/reports/" + signed["id"])["current"]["content"] == doc["content"]
    )
