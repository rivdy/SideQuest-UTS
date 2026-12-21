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


class StatusEntry(BaseModel):
    status: RequestStatus
    at: str
    role: str
    by: str = ""
    note: str = ""


class SupplyRequest(RequestDetails):
    id: str
    type: RequestType
    status: RequestStatus
    items: list[RequestItem]
    created_at: datetime
    history: list[StatusEntry] = Field(default_factory=list)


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
            org_id=actor["org_id"],
            kind=kind,
            created_by=actor["id"],
            data={
                **payload.model_dump(mode="json", exclude={"items"}),
                "status": "submitted",
                "items": [item.model_dump(mode="json") for item in items],
            },
        )
        db.add(row)
        db.flush()
        audit(db, actor["org_id"], actor["id"], f"{kind}.create", row.id)
        return request_item(row)
