"""Local supply catalog and owner-scoped Formulator requests."""

import os
from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime
from typing import Annotated, Literal, TypedDict

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.workspace.db import Record, audit, database


class SupplyRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as exc:
                # Don't echo request values (which can include non-finite JSON numbers).
                detail = [
                    {key: error[key] for key in ("loc", "msg", "type")} for error in exc.errors()
                ]
                raise HTTPException(422, detail) from exc

        return handle


router = APIRouter(prefix="/api/supply", tags=["supply"], route_class=SupplyRoute)

STOCK_KIND = "supply_stock"
REQUEST_KIND = "supply_request"
DEMO_REQUEST_KIND = "supply_request_demo"
MOVEMENT_KIND = "supply_movement"
SUPPLIER_KIND = "supply_supplier"
PURCHASE_ORDER_KIND = "supply_purchase_order"
RECEIPT_KIND = "supply_receipt"
BATCH_KIND = "supply_batch"

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
RequestType = Literal["distribution", "procurement"]
Priority = Literal["normal", "high"]
RequestStatus = Literal[
    "submitted", "approved", "prepared", "shipped", "received", "ordered", "rejected"
]
Quantity = Annotated[float, Field(strict=True, allow_inf_nan=False, gt=0)]
StockQuantity = Annotated[float, Field(strict=True, allow_inf_nan=False, ge=0)]


class Actor(TypedDict):
    id: str
    org_id: str
    role: str


class Batch(BaseModel):
    number: str
    expiry: date | None = None
    coa: bool | str | None = None


class StockItem(BaseModel):
    id: str
    code: Text
    name: Text
    cas: str | None = None
    category: str
    location: str
    unit: Text
    stock: StockQuantity
    minimum: StockQuantity
    batches: list[Batch] = Field(default_factory=list)


class Catalog(BaseModel):
    items: list[StockItem]
    illustrative: bool


class ItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    material_id: Text | None = None
    name: Text | None = None
    quantity: Quantity
    unit: Text | None = None


class RequestDetails(BaseModel):
    purpose: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
    needed_by: date
    priority: Priority
    destination: Text
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] = ""


class RequestInput(RequestDetails):
    model_config = ConfigDict(extra="forbid")

    type: RequestType
    items: list[ItemInput] = Field(min_length=1, max_length=50)

    @field_validator("needed_by", mode="before")
    @classmethod
    def iso_date_only(cls, value: object) -> date:
        if isinstance(value, str):
            try:
                parsed = date.fromisoformat(value)
            except ValueError:
                pass
            else:
                if parsed.isoformat() == value:
                    return parsed
        raise ValueError("Tanggal dibutuhkan harus berformat YYYY-MM-DD.")


class RequestItem(BaseModel):
    material_id: str | None
    name: Text
    quantity: Quantity
    unit: Text


class SupplyRequest(RequestDetails):
    id: str
    type: RequestType
    status: RequestStatus
    items: list[RequestItem]
    created_at: datetime


class RequestList(BaseModel):
    items: list[SupplyRequest]
    illustrative: bool


# Static, fictitious examples are never stored as real stock or training data.
DEMO_STOCK = (
    StockItem(
        id="demo-stock-001",
        code="DEMO-001",
        name="Bahan Baku Contoh A",
        category="Bahan baku",
        location="Rak Contoh A1",
        unit="kg",
        stock=12.5,
        minimum=3,
        batches=[Batch(number="DEMO-BATCH-01", expiry=date(2028, 1, 31), coa=True)],
    ),
    StockItem(
        id="demo-stock-002",
        code="DEMO-002",
        name="Bahan Baku Contoh B",
        category="Bahan baku",
        location="Rak Contoh B1",
        unit="L",
        stock=0,
        minimum=5,
    ),
)
DEMO_REQUEST = SupplyRequest(
    id="demo-request-001",
    type="distribution",
    status="shipped",
    items=[
        RequestItem(
            material_id=DEMO_STOCK[0].id,
            name=DEMO_STOCK[0].name,
            quantity=2,
            unit=DEMO_STOCK[0].unit,
        )
    ],
    purpose="Data contoh ilustratif",
    needed_by=date(2026, 11, 5),
    priority="normal",
    destination="Laboratorium Contoh",
    created_at=datetime(2026, 11, 4, 8, tzinfo=UTC),
)


def require_formulator(request: Request) -> Actor:
    actor: Actor = request.state.user
    if actor["role"] != "formulator":
        raise HTTPException(403, "Akses ini hanya untuk formulator.")
    return actor


def demo_enabled() -> bool:
    return os.getenv("BAYLAB_SUPPLY_DEMO") == "1"


def active_records(org_id: str, kind: str) -> Select[tuple[Record]]:
    return select(Record).where(
        Record.org_id == org_id, Record.kind == kind, Record.archived.is_(False)
    )


def stock_item(row: Record) -> StockItem:
    return StockItem.model_validate({**row.data, "id": row.id})


def request_item(row: Record) -> SupplyRequest:
    return SupplyRequest.model_validate(
        {**row.data, "id": row.id, "created_at": datetime.fromtimestamp(row.created, UTC)}
    )


def normalized(value: str) -> str:
    return " ".join(value.split()).casefold()


def resolve_items(payload: RequestInput, stocks: dict[str, StockItem]) -> list[RequestItem]:
    resolved: list[RequestItem] = []
    seen_ids: set[str] = set()
    registered_names: set[str] = set()
    free_text_names: set[str] = set()
    for item in payload.items:
        if item.material_id is not None:
            stock = stocks.get(item.material_id)
            if stock is None:
                raise HTTPException(422, "Bahan tidak terdaftar pada katalog gudang.")
            name_key = normalized(stock.name)
            if stock.id in seen_ids or name_key in free_text_names:
                raise HTTPException(422, "Bahan yang sama tidak boleh diajukan lebih dari sekali.")
            if item.unit is not None and item.unit != stock.unit:
                raise HTTPException(422, "Satuan pengajuan harus sama dengan satuan katalog.")
            if payload.type == "distribution" and item.quantity > stock.stock:
                raise HTTPException(409, "Jumlah pengajuan melebihi stok saat ini.")
            seen_ids.add(stock.id)
            registered_names.add(name_key)
            resolved.append(
                RequestItem(
                    material_id=stock.id, name=stock.name, quantity=item.quantity, unit=stock.unit
                )
            )
        else:
            if payload.type == "distribution":
                raise HTTPException(422, "Distribusi hanya untuk bahan yang terdaftar di gudang.")
            if item.name is None or item.unit is None:
                raise HTTPException(422, "Nama dan satuan wajib diisi untuk bahan baru.")
            name_key = normalized(item.name)
            if name_key in free_text_names or name_key in registered_names:
                raise HTTPException(422, "Bahan yang sama tidak boleh diajukan lebih dari sekali.")
            free_text_names.add(name_key)
            resolved.append(
                RequestItem(
                    material_id=None, name=item.name, quantity=item.quantity, unit=item.unit
                )
            )
    return resolved


def selected_stock(
    db: Session, actor: Actor, payload: RequestInput, illustrative: bool
) -> dict[str, StockItem]:
    if illustrative:
        return {item.id: item for item in DEMO_STOCK}
    ids = {item.material_id for item in payload.items if item.material_id is not None}
    if not ids:
        return {}
    rows = db.scalars(active_records(actor["org_id"], STOCK_KIND).where(Record.id.in_(ids)))
    return {row.id: stock_item(row) for row in rows}


Formulator = Annotated[Actor, Depends(require_formulator)]


@router.get("/catalog", response_model=Catalog)
def catalog(actor: Formulator) -> Catalog:
    if demo_enabled():
        return Catalog(items=list(DEMO_STOCK), illustrative=True)
    with database() as db:
        rows = db.scalars(active_records(actor["org_id"], STOCK_KIND).order_by(Record.id))
        items = [stock_item(row) for row in rows]
    return Catalog(items=items, illustrative=False)


@router.get("/requests", response_model=RequestList)
def list_requests(actor: Formulator) -> RequestList:
    illustrative = demo_enabled()
    kind = DEMO_REQUEST_KIND if illustrative else REQUEST_KIND
    with database() as db:
        rows = db.scalars(
            active_records(actor["org_id"], kind)
            .where(Record.created_by == actor["id"])
            .order_by(Record.created.desc(), Record.id)
        )
        items = [request_item(row) for row in rows]
    if illustrative:
        items.append(DEMO_REQUEST)
    return RequestList(items=items, illustrative=illustrative)


@router.post("/requests", status_code=201, response_model=SupplyRequest)
def create_request(payload: RequestInput, actor: Formulator) -> SupplyRequest:
    illustrative = demo_enabled()
    kind = DEMO_REQUEST_KIND if illustrative else REQUEST_KIND
    with database() as db:
        items = resolve_items(payload, selected_stock(db, actor, payload, illustrative))
        row = Record(
            org_id=actor["org_id"], kind=kind, created_by=actor["id"],
            data={**payload.model_dump(mode="json", exclude={"items"}),
                  "status": "submitted", "items": [item.model_dump(mode="json") for item in items]},
        )
        db.add(row)
        db.flush()
        audit(db, actor["org_id"], actor["id"], f"{kind}.create", row.id)
        return request_item(row)


def warehouse_dependency(request: Request) -> Actor:
    return require_warehouse(request)


Warehouse = Annotated[Actor, Depends(warehouse_dependency)]


def require_warehouse(request: Request) -> Actor:
    actor: Actor = request.state.user
    if actor["role"] != "warehouse":
        raise HTTPException(403, "Akses ini hanya untuk petugas gudang.")
    return actor


class StockInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: Text
    name: Text
    cas: str | None = None
    category: Text
    location: Text
    unit: Text
    stock: StockQuantity = 0
    minimum: StockQuantity = 0


class Adjustment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    direction: Literal["inbound", "outbound", "adjustment"]
    quantity: Quantity
    note: Text
    reference: str | None = None


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    decision: Literal["approve", "reject"]
    reason: str | None = None


class Shipment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[ItemInput] = Field(min_length=1)
    note: str | None = None


class SupplierInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Text
    materials: list[Text] = Field(default_factory=list, max_length=100)
    lead_time: Annotated[int, Field(strict=True, ge=0, le=3650)] = 0
    status: Text = "Aktif"
    documents: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] = ""
    documents_complete: bool = False
    coa_complete: bool = False
    sds_complete: bool = False
    active: bool = True
    coverage: list[Text] = Field(default_factory=list, max_length=100)


class PurchaseItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    material_id: Text | None = None
    name: Text
    quantity: Quantity
    unit: Text
    price: Annotated[float, Field(strict=True, allow_inf_nan=False, ge=0)] | None = None

    @field_validator("price", mode="before")
    @classmethod
    def numeric_price(cls, value: object) -> object:
        if value is None:
            return value
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("Harga harus berupa angka.")
        return float(value)


class PurchaseOrderInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    supplier_id: Text
    request_id: Text | None = None
    items: list[PurchaseItemInput] = Field(min_length=1, max_length=50)
    expected_date: date


class ReceiptChecks(BaseModel):
    model_config = ConfigDict(extra="forbid")
    package_ok: bool
    label_ok: bool
    quantity_ok: bool


class ReceiptItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    purchase_item_id: Text
    received_quantity: Quantity
    batch_number: Text
    expiry: date | None = None
    coa: bool


class ReceiptInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reference: Text
    received_at: date
    receiver: Text
    checks: ReceiptChecks
    items: list[ReceiptItemInput] = Field(min_length=1, max_length=50)


def org_rows(db: Session, org: str, kind: str) -> list[dict]:
    return [{"id": r.id, **r.data} for r in db.scalars(active_records(org, kind)).all()]


def owned_supply(db: Session, org: str, key: str, kind: str) -> Record:
    row = db.scalar(active_records(org, kind).where(Record.id == key))
    if row is None:
        raise HTTPException(404, "Data tidak ditemukan dalam organisasi ini.")
    return row


def save_supply(db: Session, actor: Actor, kind: str, data: dict) -> Record:
    row = Record(org_id=actor["org_id"], kind=kind, created_by=actor["id"], data=data)
    db.add(row)
    db.flush()
    audit(db, actor["org_id"], actor["id"], kind + ".create", row.id)
    return row


@router.get("/warehouse/dashboard")
def warehouse_dashboard(actor: Warehouse) -> dict:
    with database() as db:
        return {"requests": org_rows(db, actor["org_id"], REQUEST_KIND),
                "inventory": org_rows(db, actor["org_id"], STOCK_KIND),
                "purchase_orders": org_rows(db, actor["org_id"], PURCHASE_ORDER_KIND),
                "suppliers": org_rows(db, actor["org_id"], SUPPLIER_KIND),
                "movements": org_rows(db, actor["org_id"], MOVEMENT_KIND),
                "illustrative": demo_enabled()}


@router.get("/warehouse/inventory")
def warehouse_inventory(actor: Warehouse) -> dict:
    with database() as db:
        return {"items": org_rows(db, actor["org_id"], STOCK_KIND), "illustrative": False}


@router.post("/warehouse/inventory", status_code=201)
def add_inventory(payload: StockInput, actor: Warehouse) -> dict:
    with database() as db:
        row = save_supply(db, actor, STOCK_KIND, {**payload.model_dump(), "batches": []})
        return {"id": row.id, **row.data}


@router.put("/warehouse/inventory/{item_id}")
def update_inventory(item_id: str, payload: StockInput, actor: Warehouse) -> dict:
    with database() as db:
        row = owned_supply(db, actor["org_id"], item_id, STOCK_KIND)
        row.data = {**payload.model_dump(), "batches": row.data.get("batches", [])}
        audit(db, actor["org_id"], actor["id"], "inventory.update", row.id)
        return {"id": row.id, **row.data}


@router.post("/warehouse/inventory/{item_id}/adjustments", status_code=201)
def adjust_inventory(item_id: str, payload: Adjustment, actor: Warehouse) -> dict:
    with database() as db:
        row = owned_supply(db, actor["org_id"], item_id, STOCK_KIND)
        delta = payload.quantity * (1 if payload.direction == "inbound" else -1 if payload.direction == "outbound" else 0)
        balance = row.data["stock"] + delta if payload.direction != "adjustment" else payload.quantity
        if balance < 0:
            raise HTTPException(409, "Stok tidak boleh menjadi negatif.")
        row.data = {**row.data, "stock": balance}
        movement = save_supply(db, actor, MOVEMENT_KIND, {"material_id": row.id, "direction": payload.direction, "quantity": payload.quantity, "balance": balance, "note": payload.note, "reference": payload.reference})
        audit(db, actor["org_id"], actor["id"], "inventory.adjust", row.id)
        return {"id": movement.id, **movement.data}


@router.get("/warehouse/requests")
def warehouse_requests(actor: Warehouse) -> dict:
    with database() as db:
        return {"items": org_rows(db, actor["org_id"], REQUEST_KIND), "illustrative": False}


@router.patch("/warehouse/requests/{request_id}/decision")
def request_decision(request_id: str, payload: Decision, actor: Warehouse) -> dict:
    with database() as db:
        row = owned_supply(db, actor["org_id"], request_id, REQUEST_KIND)
        if row.data["status"] != "submitted":
            raise HTTPException(409, "Permintaan sudah diproses.")
        row.data = {**row.data, "status": "approved" if payload.decision == "approve" else "rejected", "decision_reason": payload.reason}
        audit(db, actor["org_id"], actor["id"], "request." + payload.decision, row.id)
        return {"id": row.id, **row.data}


@router.post("/warehouse/requests/{request_id}/prepare")
def prepare_request(request_id: str, actor: Warehouse) -> dict:
    return transition_request(request_id, actor, "approved", "prepared", "request.prepare")


def transition_request(request_id: str, actor: Actor, old: str, new: str, action: str) -> dict:
    with database() as db:
        row = owned_supply(db, actor["org_id"], request_id, REQUEST_KIND)
        if row.data["status"] != old:
            raise HTTPException(409, "Status permintaan tidak sesuai untuk tindakan ini.")
        row.data = {**row.data, "status": new}
        audit(db, actor["org_id"], actor["id"], action, row.id)
        return {"id": row.id, **row.data}


@router.post("/warehouse/requests/{request_id}/ship")
def ship_request(request_id: str, payload: Shipment, actor: Warehouse) -> dict:
    with database() as db:
        row = owned_supply(db, actor["org_id"], request_id, REQUEST_KIND)
        if row.data["status"] != "prepared" or row.data["type"] != "distribution":
            raise HTTPException(409, "Hanya distribusi yang siap diproses dapat dikirim.")
        by_id = {i.material_id: i for i in payload.items if i.material_id}
        expected = {i["material_id"]: i for i in row.data["items"]}
        if set(by_id) != set(expected) or any(by_id[k].quantity != expected[k]["quantity"] for k in expected):
            raise HTTPException(422, "Jumlah kirim harus sesuai dengan item permintaan.")
        for material_id, item in by_id.items():
            stock = owned_supply(db, actor["org_id"], material_id, STOCK_KIND)
            if item.quantity > stock.data["stock"]:
                raise HTTPException(409, "Stok tidak mencukupi.")
            stock.data = {**stock.data, "stock": stock.data["stock"] - item.quantity}
            save_supply(db, actor, MOVEMENT_KIND, {"material_id": material_id, "direction": "outbound", "quantity": item.quantity, "note": payload.note or "Pengiriman permintaan", "reference": request_id})
        row.data = {**row.data, "status": "shipped"}
        audit(db, actor["org_id"], actor["id"], "request.ship", row.id)
        return {"id": row.id, **row.data}


@router.get("/warehouse/suppliers")
def list_suppliers(actor: Warehouse) -> dict:
    with database() as db:
        return {"items": org_rows(db, actor["org_id"], SUPPLIER_KIND)}


@router.post("/warehouse/suppliers", status_code=201)
def add_supplier(payload: SupplierInput, actor: Warehouse) -> dict:
    data = payload.model_dump(mode="json")
    materials = {normalized(value) for value in data["materials"]}
    data["documents_complete"] = bool(data["documents_complete"] or (data["coa_complete"] and data["sds_complete"]))
    data["coverage"] = sorted({normalized(value) for value in data["coverage"]} | materials)
    with database() as db:
        row = save_supply(db, actor, SUPPLIER_KIND, data)
        return {"id": row.id, **row.data}


@router.get("/warehouse/purchase-orders")
def purchase_orders(actor: Warehouse) -> dict:
    with database() as db:
        return {"items": org_rows(db, actor["org_id"], PURCHASE_ORDER_KIND)}


@router.post("/warehouse/purchase-orders", status_code=201)
def create_purchase_order(payload: PurchaseOrderInput, actor: Warehouse) -> dict:
    with database() as db:
        supplier = owned_supply(db, actor["org_id"], payload.supplier_id, SUPPLIER_KIND)
        if supplier.data.get("active") is False or not supplier.data.get("documents_complete"):
            raise HTTPException(409, "Pemasok harus aktif dan dokumen CoA serta SDS lengkap sebelum PO.")
        request_row = None
        if payload.request_id:
            request_row = owned_supply(db, actor["org_id"], payload.request_id, REQUEST_KIND)
            if request_row.data["status"] != "approved" or request_row.data["type"] != "procurement":
                raise HTTPException(409, "Pengadaan harus disetujui sebelum dibuatkan PO.")
        items = [item.model_dump(mode="json") | {"id": os.urandom(12).hex()} for item in payload.items]
        for item in items:
            coverage = supplier.data.get("coverage", [])
            if coverage and normalized(item["name"]) not in coverage:
                raise HTTPException(409, "Pemasok tidak mencakup bahan pada PO.")
            if request_row and not any(normalized(req["name"]) == normalized(item["name"]) and req["unit"] == item["unit"] and item["quantity"] <= req["quantity"] for req in request_row.data["items"]):
                raise HTTPException(422, "Item PO tidak sesuai dengan permintaan pengadaan.")
        request_details = ({"request_reference": request_row.data.get("reference", request_row.id), "request_purpose": request_row.data.get("purpose"), "request_needed_by": request_row.data.get("needed_by"), "request_destination": request_row.data.get("destination"), "request_note": request_row.data.get("note"), "request_items": request_row.data.get("items")} if request_row else {})
        data = payload.model_dump(mode="json", exclude={"items"}) | {"items": items, "status": "ordered", "supplier_name": supplier.data["name"]} | request_details
        po = save_supply(db, actor, PURCHASE_ORDER_KIND, data)
        if request_row:
            request_row.data = {**request_row.data, "status": "ordered", "purchase_order_id": po.id}
            audit(db, actor["org_id"], actor["id"], "request.ordered", request_row.id)
        return {"id": po.id, **po.data}


@router.post("/warehouse/receipts/{po_id}", status_code=201)
def receive_purchase_order(po_id: str, payload: ReceiptInput, actor: Warehouse) -> dict:
    with database() as db:
        po = owned_supply(db, actor["org_id"], po_id, PURCHASE_ORDER_KIND)
        if po.data.get("status") != "ordered":
            raise HTTPException(409, "Purchase order sudah diterima.")
        if not all(payload.checks.model_dump().values()):
            raise HTTPException(422, "Pemeriksaan kemasan, label, dan jumlah harus lolos.")
        item_ids = [item.purchase_item_id for item in payload.items]
        if len(item_ids) != len(set(item_ids)) or set(item_ids) != {item["id"] for item in po.data["items"]}:
            raise HTTPException(422, "Setiap item PO harus diperiksa tepat satu kali.")
        received_items = []
        for received in payload.items:
            po_item = next(x for x in po.data["items"] if x["id"] == received.purchase_item_id)
            if received.received_quantity != po_item["quantity"]:
                raise HTTPException(422, "Jumlah diterima harus sama dengan jumlah PO.")
            material_id = po_item.get("material_id")
            quarantined = not received.coa
            if material_id:
                stock = owned_supply(db, actor["org_id"], material_id, STOCK_KIND)
                batches = stock.data.get("batches", []) + [{"number": received.batch_number, "expiry": received.expiry.isoformat() if received.expiry else None, "coa": received.coa, "quarantined": quarantined, "quantity": received.received_quantity}]
                stock.data = {**stock.data, "batches": batches, "stock": stock.data["stock"] + (0 if quarantined else received.received_quantity)}
                save_supply(db, actor, MOVEMENT_KIND, {"material_id": material_id, "direction": "quarantine" if quarantined else "inbound", "quantity": received.received_quantity, "note": "Karantina CoA belum tersedia" if quarantined else "Penerimaan PO", "reference": po_id})
            received_items.append(received.model_dump(mode="json") | {"quarantined": quarantined})
        po.data = {**po.data, "status": "received"}
        row = save_supply(db, actor, RECEIPT_KIND, payload.model_dump(mode="json", exclude={"items"}) | {"items": received_items, "purchase_order_id": po_id})
        audit(db, actor["org_id"], actor["id"], "purchase_order.receive", po.id)
        return {"id": row.id, **row.data}
