import json

import pytest
from conftest import sign_in
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.main import app
from app.workspace.db import Record, User, database
from app.workspace.supply import DEMO_REQUEST_KIND, MOVEMENT_KIND, PURCHASE_ORDER_KIND, REQUEST_KIND, STOCK_KIND, SUPPLIER_KIND

CATALOG = "/api/supply/catalog"
REQUESTS = "/api/supply/requests"


@pytest.fixture(autouse=True)
def supply_demo_off(monkeypatch):
    monkeypatch.delenv("BAYLAB_SUPPLY_DEMO", raising=False)


def session(org="lkpi", role="formulator", email="formulator@example.test"):
    client = TestClient(app, base_url="http://127.0.0.1")
    sign_in(client, org, role, email)
    with database() as db:
        owner_id = db.scalar(select(User.id).where(User.org_id == org, User.email == email))
    return client, owner_id


def stock(owner_id, org="lkpi", *, archived=False):
    with database() as db:
        row = Record(
            org_id=org,
            kind=STOCK_KIND,
            created_by=owner_id,
            archived=archived,
            data={
                "code": "TEST-01",
                "name": "Bahan Uji",
                "cas": None,
                "category": "Bahan baku",
                "location": "Rak Uji",
                "unit": "kg",
                "stock": 8.5,
                "minimum": 2,
                "batches": [{"number": "B-01", "expiry": "2028-12-31", "coa": None}],
            },
        )
        db.add(row)
        db.flush()
        return row.id


def payload(*items, kind="distribution", **changes):
    return {
        "type": kind,
        "items": list(items),
        "purpose": "Percobaan uji",
        "needed_by": "2028-05-01",
        "priority": "normal",
        "destination": "Lab Uji",
        "note": "",
        **changes,
    }


def test_formulator_role_session_origin_and_csrf():
    anonymous = TestClient(app, base_url="http://127.0.0.1")
    assert anonymous.get(CATALOG).status_code == 401
    assert anonymous.get(REQUESTS).status_code == 401
    assert anonymous.post(REQUESTS, json={}).status_code == 401
    for role in ("admin", "viewer"):
        c, _ = session(role=role, email=f"{role}@example.test")
        assert c.get(CATALOG).status_code == 403
        assert c.get(REQUESTS).status_code == 403
        assert c.post(REQUESTS, json=payload(
            {"name": "Contoh", "unit": "kg", "quantity": 1}, kind="procurement"
        )).status_code == 403
    client, _ = session()
    assert client.get(CATALOG, headers={"Origin": "https://untrusted.test"}).status_code == 403
    client.headers.pop("X-CSRF-Token")
    assert client.post(REQUESTS, json={}).status_code == 403


def test_catalog_and_request_isolation_and_distribution_never_changes_stock():
    c, owner = session()
    peer, _ = session(email="peer@example.test")
    other, other_owner = session(org="other")
    material_id = stock(owner)
    hidden = stock(owner, archived=True)
    foreign = stock(other_owner, "other")
    expected = c.get(CATALOG).json()
    assert expected["illustrative"] is False
    assert [item["id"] for item in expected["items"]] == [material_id]
    assert expected["items"][0]["batches"][0]["expiry"] == "2028-12-31"
    assert peer.get(CATALOG).json() == expected
    assert [item["id"] for item in other.get(CATALOG).json()["items"]] == [foreign]
    for unavailable in (hidden, foreign, "missing"):
        body = payload({"material_id": unavailable, "quantity": 1})
        assert c.post(REQUESTS, json=body).status_code == 422
    body = payload({"material_id": material_id, "quantity": 8.5, "name": "Client-supplied"})
    first = c.post(REQUESTS, json=body)
    assert first.status_code == 201, first.text
    saved = first.json()
    assert saved["type"] == "distribution" and saved["status"] == "submitted"
    assert saved["created_at"].endswith("Z")
    assert saved["items"] == [
        {"material_id": material_id, "name": "Bahan Uji", "quantity": 8.5, "unit": "kg"}
    ]
    assert c.post(REQUESTS, json=body).status_code == 201  # No reservation.
    assert len(c.get(REQUESTS).json()["items"]) == 2
    assert c.get(CATALOG).json() == expected
    assert peer.get(REQUESTS).json() == other.get(REQUESTS).json() == {
        "items": [], "illustrative": False,
    }
    with database() as db:
        row = db.get(Record, saved["id"])
        row.data = {**row.data, "status": "shipped"}
    assert any(item["status"] == "shipped" for item in c.get(REQUESTS).json()["items"])
    assert c.patch(REQUESTS + "/" + saved["id"], json={"status": "received"}).status_code == 404


def test_procurement_accepts_registered_and_free_text_and_rejects_duplicates():
    c, owner = session()
    material_id = stock(owner)
    registered = {"material_id": material_id, "quantity": 1000}
    new = {"name": "  Bahan Baru  ", "unit": " g ", "quantity": 2.5}
    r = c.post(REQUESTS, json=payload(registered, new, kind="procurement"))
    assert r.status_code == 201, r.text
    assert r.json()["items"][1] == {
        "material_id": None, "name": "Bahan Baru", "unit": "g", "quantity": 2.5,
    }
    for items in (
        [registered, registered],
        [new, {**new, "name": "bahan   baru", "unit": "kg"}],
        [registered, {**new, "name": "bahan uji"}],
        [new | {"unit": " "}],
        [{"name": "Bahan Baru", "quantity": 1}],
        [{**new, "material_id": "missing"}],
    ):
        assert c.post(REQUESTS, json=payload(*items, kind="procurement")).status_code == 422
    assert c.post(REQUESTS, json=payload(new)).status_code == 422
    assert c.post(REQUESTS, json=payload(registered)).status_code == 409
    assert c.post(REQUESTS, json=payload({**registered, "unit": "g"})).status_code == 422
    assert len(c.get(REQUESTS).json()["items"]) == 1


@pytest.mark.parametrize("quantity", [0, -1, "2", True, "NaN", float("inf"), float("nan")])
def test_invalid_quantities_are_rejected(quantity):
    c, _ = session()
    body = payload({"name": "Contoh", "unit": "kg", "quantity": quantity}, kind="procurement")
    r = c.post(REQUESTS, content=json.dumps(body), headers={"Content-Type": "application/json"})
    assert r.status_code == 422, r.text
    assert c.get(REQUESTS).json()["items"] == []


def test_validates_dates_and_does_not_accept_status_override():
    c, _ = session()
    item = {"name": "Contoh", "unit": "kg", "quantity": 1}
    for changes in (
        {"needed_by": "2028-02-30"},
        {"needed_by": "2028-05-01T00:00:00"},
        {"priority": "urgent"},
        {"status": "approved"},
        {"destination": " "},
    ):
        body = payload(item, kind="procurement", **changes)
        assert c.post(REQUESTS, json=body).status_code == 422


def test_demo_namespace_isolated_from_real_data_and_other_owners(monkeypatch):
    c, owner = session()
    peer, _ = session(email="peer@example.test")
    real_stock = stock(owner)
    body = payload({"material_id": real_stock, "quantity": 1})
    real_request = c.post(REQUESTS, json=body).json()["id"]
    monkeypatch.setenv("BAYLAB_SUPPLY_DEMO", "1")
    demo = c.get(CATALOG).json()
    assert demo["illustrative"] and real_stock not in [item["id"] for item in demo["items"]]
    starting = c.get(REQUESTS).json()
    assert starting["illustrative"] and starting["items"][0]["purpose"] == "Data contoh ilustratif"
    assert c.post(REQUESTS, json=body).status_code == 422
    preview_body = payload({"material_id": demo["items"][0]["id"], "quantity": 1})
    response = c.post(REQUESTS, json=preview_body)
    assert response.status_code == 201, response.text
    preview_request = response.json()["id"]
    assert len(c.get(REQUESTS).json()["items"]) == len(starting["items"]) + 1
    assert peer.get(REQUESTS).json() == starting
    with database() as db:
        assert db.get(Record, real_request).kind == REQUEST_KIND
        assert db.get(Record, preview_request).kind == DEMO_REQUEST_KIND
    model = c.get("/api/workspace/model/status?target=h2o2_retention&protocol=TEST")
    assert model.json()["eligible_rows"] == 0
    monkeypatch.setenv("BAYLAB_SUPPLY_DEMO", "true")  # Only the string "1" enables demo.
    requests = c.get(REQUESTS).json()
    assert requests["illustrative"] is False
    assert [item["id"] for item in requests["items"]] == [real_request]
    assert c.post(REQUESTS, json=preview_body).status_code == 422


def test_warehouse_role_org_scope_and_inventory_adjustments():
    c, owner = session(role="warehouse", email="warehouse@example.test")
    formulator, _ = session(role="formulator", email="formulator@example.test")
    other, other_owner = session(org="other", role="warehouse", email="warehouse@example.test")
    material = stock(owner)
    foreign = stock(other_owner, "other")
    assert c.get("/api/supply/warehouse/dashboard").status_code == 200
    assert formulator.get("/api/supply/warehouse/dashboard").status_code == 403
    assert c.put(f"/api/supply/warehouse/inventory/{foreign}", json={"code":"X","name":"X","category":"X","location":"X","unit":"kg"}).status_code == 404
    response = c.post(f"/api/supply/warehouse/inventory/{material}/adjustments", json={"direction":"outbound","quantity":2,"note":"Pemakaian"})
    assert response.status_code == 201, response.text
    with database() as db:
        assert db.get(Record, material).data["stock"] == 6.5
    assert c.post(f"/api/supply/warehouse/inventory/{material}/adjustments", json={"direction":"outbound","quantity":99,"note":"Lebih"}).status_code == 409
    assert other.get("/api/supply/warehouse/dashboard").json()["inventory"][0]["id"] == foreign


def test_request_approve_prepare_ship_exactly_once():
    warehouse, owner = session(role="warehouse", email="warehouse@example.test")
    material = stock(owner)
    form, _ = session(role="formulator", email="formulator@example.test")
    request = form.post(REQUESTS, json=payload({"material_id":material,"quantity":2})).json()
    base = "/api/supply/warehouse/requests/" + request["id"]
    assert warehouse.patch(base+"/decision", json={"decision":"approve"}).status_code == 200
    assert warehouse.patch(base+"/decision", json={"decision":"approve"}).status_code == 409
    assert warehouse.post(base+"/prepare").status_code == 200
    assert warehouse.post(base+"/prepare").status_code == 409
    partial_ship = {"items":[{"material_id":material,"quantity":1}]}
    assert warehouse.post(base+"/ship", json=partial_ship).status_code == 422
    ship = {"items":[{"material_id":material,"quantity":2}]}
    assert warehouse.post(base+"/ship", json=ship).status_code == 200
    assert warehouse.post(base+"/ship", json=ship).status_code == 409
    with database() as db:
        assert db.get(Record, material).data["stock"] == 6.5
        movements = db.scalars(select(Record).where(Record.kind == MOVEMENT_KIND, Record.org_id == "lkpi")).all()
        assert len(movements) == 1


def test_purchase_order_gates_schema_ids_and_quarantines_missing_coa():
    warehouse, owner = session(role="warehouse", email="warehouse@example.test")
    material = stock(owner)
    base = "/api/supply/warehouse"
    inactive = warehouse.post(base+"/suppliers", json={"name":"Vendor","materials":["Bahan Uji"],"active":False,"documents_complete":True}).json()
    po_body = {"supplier_id":inactive["id"],"items":[{"name":"Bahan Uji","material_id":material,"quantity":3,"unit":"kg"}],"expected_date":"2028-05-01"}
    assert warehouse.post(base+"/purchase-orders", json=po_body).status_code == 409
    supplier = warehouse.post(base+"/suppliers", json={"name":"Vendor 2","materials":["Bahan Uji"],"active":True,"documents_complete":True}).json()
    po_body["supplier_id"] = supplier["id"]
    po = warehouse.post(base+"/purchase-orders", json=po_body)
    assert po.status_code == 201, po.text
    po = po.json()
    assert po["items"][0]["id"]
    assert warehouse.post(base+"/purchase-orders", json=po_body | {"unknown":"value"}).status_code == 422
    receipt = {"reference":"GRN-1","received_at":"2028-05-01","receiver":"Gudang","checks":{"package_ok":True,"label_ok":True,"quantity_ok":True},"items":[{"purchase_item_id":po["items"][0]["id"],"received_quantity":3,"batch_number":"B-2","expiry":"2029-01-01","coa":False}]}
    partial_receipt = receipt | {"items":[receipt["items"][0] | {"received_quantity":2}]}
    assert warehouse.post(f"{base}/receipts/{po['id']}", json=partial_receipt).status_code == 422
    got = warehouse.post(f"{base}/receipts/{po['id']}", json=receipt)
    assert got.status_code == 201, got.text
    assert got.json()["items"][0]["quarantined"] is True
    assert warehouse.post(f"{base}/receipts/{po['id']}", json=receipt).status_code == 409
    with database() as db:
        stored = db.get(Record, material).data
        assert stored["stock"] == 8.5
        assert stored["batches"][-1]["quarantined"] is True
