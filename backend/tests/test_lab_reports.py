from conftest import sign_in
from fastapi.testclient import TestClient

from app.main import app

URL = "/api/workspace/lab-reports"


def client(org="lkpi", role="formulator"):
    c = TestClient(app, base_url="http://127.0.0.1")
    sign_in(c, org, role, role + "@example.test")
    return c


def payload():
    return {
        "product": "Sample",
        "batch": "B1",
        "protocol": "P1",
        "source": "Test fixture",
        "origin": "Data contoh ilustratif",
        "analyst": "Tester",
        "observations": [
            {
                "condition": "60 C",
                "parameter": "pH",
                "criterion": "2-5",
                "day14": "3.66",
                "assessment": "Memenuhi",
            }
        ],
    }


def test_round_trip_isolation_and_no_training_data():
    c = client()
    r = c.post(URL, json=payload())
    assert r.status_code == 201, r.text
    ident = r.json()["id"]
    assert c.get(URL).json()[0]["observations"][0]["day0"] == ""
    assert c.get("/api/workspace/experiments").json() == []
    update = {**payload(), "conclusion": "Updated"}
    assert c.put(URL + "/" + ident, json=update).status_code == 200
    assert c.get(URL).json()[0]["conclusion"] == "Updated"
    other = client("other")
    assert other.get(URL).json() == []
    assert other.put(URL + "/" + ident, json=update).status_code == 404


def test_access_and_csrf():
    anon = TestClient(app, base_url="http://127.0.0.1")
    assert anon.get(URL).status_code == 401
    c = client()
    ident = c.post(URL, json=payload()).json()["id"]
    viewer = client(role="viewer")
    assert viewer.get(URL).status_code == 200
    assert viewer.post(URL, json=payload()).status_code == 403
    assert viewer.put(URL + "/" + ident, json=payload()).status_code == 403
    c.headers.pop("X-CSRF-Token")
    assert c.post(URL, json=payload()).status_code == 403


def test_missing_evidence_and_unknown_fields_rejected():
    c = client()
    p = payload()
    p["observations"][0]["day14"] = ""
    assert c.post(URL, json=p).status_code == 422
    p["observations"][0]["assessment"] = "Belum dinilai"
    assert c.post(URL, json=p).status_code == 201
    p["observations"][0]["assessment"] = "Memenuhi"
    p["observations"][0]["day14"] = "3.66"
    p["observations"][0]["criterion"] = ""
    assert c.post(URL, json=p).status_code == 422
    p = payload()
    p["approved"] = True
    assert c.post(URL, json=p).status_code == 422


def test_form_sections_round_trip_and_validation():
    c = client()
    p = payload()
    p.update(
        materials=[{"code": "M1", "name": "Bahan uji", "amount": "10 g"}],
        equipment=[{"category": "Pengujian", "name": "pH meter", "calibration": "2025"}],
        procedure=[{"instruction": "Langkah satu", "note": "09.00"}],
        trial_results=[{"parameter": "pH", "criterion": "2-5", "result": "4"}],
        documents=[{"kind": "Analisa", "name": "Spesifikasi", "verification": "Sesuai"}],
        schedule=[{"day": "0", "date": "1 Jan", "temperature": "25", "rh": "50"}],
        process=[{"condition": "60 C", "day": "7", "activity": "Uji pH"}],
    )
    saved = c.post(URL, json=p).json()
    assert saved["materials"][0]["density"] == ""
    assert saved["schedule"][0]["verification"] == "Belum diverifikasi"
    assert c.get(URL).json()[0]["equipment"][0]["name"] == "pH meter"
    bad = {**p, "schedule": p["schedule"] * 2}
    assert c.post(URL, json=bad).status_code == 422
    bad = {**p, "process": [{"condition": "60 C", "day": "30", "activity": "Uji"}]}
    assert c.post(URL, json=bad).status_code == 422
    bad = {**p, "materials": [{"name": "X", "hidden": "1"}]}
    assert c.post(URL, json=bad).status_code == 422
    bad = {**p, "equipment": [{"category": "Lain", "name": "X"}]}
    assert c.post(URL, json=bad).status_code == 422
