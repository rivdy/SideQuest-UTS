import pytest
from conftest import sign_in
from fastapi.testclient import TestClient

from app.main import app
from app.workspace.db import Audit, database

STOCK = "/api/warehouse/stock"
QUEUE = "/api/warehouse/requests"
PROFILE = "/api/warehouse/profile"
SUPPLY = "/api/supply/requests"


@pytest.fixture(autouse=True)
def supply_demo_off(monkeypatch):
    monkeypatch.delenv("BAYLAB_SUPPLY_DEMO", raising=False)


def client(role, email=None, org="lkpi"):
    c = TestClient(app, base_url="http://127.0.0.1")
    sign_in(c, org, role, email or role + "@example.test")
    return c


def material(**changes):
    return {
        "code": "H2O2-50",
        "name": "Hidrogen peroksida 50%",
        "category": "Bahan baku",
        "location": "Rak A1",
        "unit": "kg",
        "stock": 10,
        "minimum": 2,
        "batches": [{"number": "B-1", "expiry": "2028-01-31", "coa": True}],
        **changes,
    }


def order(material_id, kind="distribution", quantity=4):
    item = (
        {"material_id": material_id, "quantity": quantity}
        if material_id
        else {"name": "Bahan baru", "unit": "kg", "quantity": quantity}
    )
    return {
        "type": kind,
        "items": [item],
        "purpose": "Trial formula",
        "needed_by": "2028-05-01",
        "priority": "normal",
        "destination": "Lab R&D",
    }


def move(c, rid, status, note=""):
    return c.post(f"{QUEUE}/{rid}/status", json={"status": status, "note": note})


def test_profile_saved_by_warehouse_and_readable_by_members():
    gudang = client("warehouse")
    assert gudang.get(PROFILE).json() is None
    r = gudang.put(PROFILE, json={"name": "Gudang Bahan Baku", "address": "Baki, Sukoharjo"})
    assert r.status_code == 200, r.text
    assert gudang.put(PROFILE, json={"name": "Gudang Utama"}).json()["address"] == ""
    assert client("formulator").get(PROFILE).json()["name"] == "Gudang Utama"
    assert (
        client("formulator", "f2@example.test").put(PROFILE, json={"name": "X Y"}).status_code
        == 403
    )
    assert client("warehouse", org="other").get(PROFILE).json() is None


def test_stock_management_roles_validation_and_unique_code():
    gudang = client("warehouse")
    created = gudang.post(STOCK, json=material())
    assert created.status_code == 201, created.text
    sid = created.json()["id"]
    assert gudang.post(STOCK, json=material(name="Lain")).status_code == 409
    assert gudang.put(f"{STOCK}/{sid}", json=material(stock=7.5)).json()["stock"] == 7.5
    assert gudang.post(STOCK, json=material(code="X", stock=-1)).status_code == 422
    assert gudang.post(STOCK, json=material(code="Y", hidden=True)).status_code == 422
    assert client("formulator").post(STOCK, json=material(code="Z")).status_code == 403
    assert client("viewer").get(STOCK).status_code == 403
    assert (
        client("warehouse", org="other").put(f"{STOCK}/{sid}", json=material()).status_code == 404
    )
    # The formulator catalog reads the same warehouse records.
    assert client("formulator").get("/api/supply/catalog").json()["items"][0]["stock"] == 7.5


def test_distribution_workflow_moves_stock_once_and_requester_confirms():
    gudang, formulator = client("warehouse"), client("formulator")
    sid = gudang.post(STOCK, json=material()).json()["id"]
    rid = formulator.post(SUPPLY, json=order(sid)).json()["id"]
    queue = gudang.get(QUEUE).json()
    assert queue[0]["requester"] and queue[0]["status"] == "submitted"
    assert move(gudang, rid, "shipped").status_code == 409  # cannot skip steps
    assert move(formulator, rid, "approved").status_code == 403
    for status in ("approved", "prepared", "shipped"):
        assert move(gudang, rid, status).status_code == 200
    assert gudang.get(STOCK).json()[0]["stock"] == 6
    assert move(client("formulator", "other@example.test"), rid, "received").status_code == 403
    done = move(formulator, rid, "received")
    assert done.status_code == 200
    assert [h["status"] for h in done.json()["history"]] == [
        "approved",
        "prepared",
        "shipped",
        "received",
    ]
    assert gudang.get(STOCK).json()[0]["stock"] == 6
    assert formulator.get(SUPPLY).json()["items"][0]["history"][-1]["status"] == "received"
    with database() as db:
        actions = [a.action for a in db.query(Audit).filter(Audit.record_id == rid)]
    assert "supply_request.shipped" in actions


def test_insufficient_stock_blocks_shipping_without_partial_changes():
    gudang, formulator = client("warehouse"), client("formulator")
    sid = gudang.post(STOCK, json=material()).json()["id"]
    rid = formulator.post(SUPPLY, json=order(sid, quantity=8)).json()["id"]
    for status in ("approved", "prepared"):
        move(gudang, rid, status)
    gudang.put(f"{STOCK}/{sid}", json=material(stock=3))
    assert move(gudang, rid, "shipped").status_code == 409
    assert gudang.get(STOCK).json()[0]["stock"] == 3
    assert gudang.get(QUEUE).json()[0]["status"] == "prepared"


def test_procurement_receipt_adds_stock_and_rejection_needs_reason():
    gudang, formulator = client("warehouse"), client("formulator")
    sid = gudang.post(STOCK, json=material(stock=0)).json()["id"]
    rid = formulator.post(SUPPLY, json=order(sid, "procurement", 5)).json()["id"]
    for status in ("approved", "ordered", "received"):
        assert move(gudang, rid, status).status_code == 200
    assert gudang.get(STOCK).json()[0]["stock"] == 5
    other = formulator.post(SUPPLY, json=order(None, "procurement")).json()["id"]
    assert move(gudang, other, "rejected").status_code == 422
    assert move(gudang, other, "rejected", "Anggaran belum tersedia").json()["status"] == "rejected"
    assert move(gudang, other, "approved").status_code == 409
    assert move(client("admin"), rid, "approved").status_code == 409


def test_queue_isolated_by_organization():
    formulator = client("formulator")
    sid = client("warehouse").post(STOCK, json=material()).json()["id"]
    rid = formulator.post(SUPPLY, json=order(sid)).json()["id"]
    outsider = client("warehouse", org="other")
    assert outsider.get(QUEUE).json() == []
    assert move(outsider, rid, "approved").status_code == 404
