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
