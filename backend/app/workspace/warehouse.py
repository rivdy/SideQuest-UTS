"""Warehouse (Gudang) role: profile, stock records and the organization supply request queue.

Status changes follow a fixed workflow. Stock moves only on two events, both recorded in the
request history and the audit log: a distribution leaving the warehouse (shipped) lowers stock,
and a procurement arriving (received) raises it for registered materials.
"""

from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field, StringConstraints
from sqlalchemy import select

from .auth import StrictModel
from .db import Record, User, audit, database
from .supply import REQUEST_KIND, STOCK_KIND, RequestStatus, active_records

router = APIRouter(prefix="/api/warehouse", tags=["warehouse"])

PROFILE_KIND = "warehouse_profile"
WAREHOUSE_ROLES = {"admin", "warehouse"}


def text(lo: int, hi: int):
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=lo, max_length=hi)]


Amount = Annotated[float, Field(strict=True, allow_inf_nan=False, ge=0, le=1e9)]

# type -> current status -> allowed next statuses
TRANSITIONS: dict[str, dict[str, set[str]]] = {
    "distribution": {
        "submitted": {"approved", "rejected"},
        "approved": {"prepared", "rejected"},
        "prepared": {"shipped"},
        "shipped": {"received"},
    },
    "procurement": {
        "submitted": {"approved", "rejected"},
        "approved": {"ordered", "rejected"},
        "ordered": {"received"},
    },
}


class WarehouseProfile(StrictModel):
    name: text(2, 120)
    address: text(0, 300) = ""
    person_in_charge: text(0, 120) = ""
    contact: text(0, 120) = ""
    operating_hours: text(0, 120) = ""
    storage_notes: text(0, 1000) = ""


class BatchInput(StrictModel):
    number: text(1, 80)
    expiry: date | None = None
    coa: bool | None = None


class StockInput(StrictModel):
    code: text(1, 40)
    name: text(1, 200)
    cas: text(0, 40) = ""
    category: text(1, 80)
    location: text(1, 120)
    unit: text(1, 20)
    stock: Amount
    minimum: Amount
    batches: list[BatchInput] = Field(default_factory=list, max_length=20)


class StatusInput(StrictModel):
    status: RequestStatus
    note: text(0, 500) = ""


def actor_of(request: Request, roles: set[str]) -> dict:
    user = request.state.user
    if user["role"] not in roles:
        raise HTTPException(403, "Akses ini hanya untuk petugas gudang atau admin.")
    return user


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


@router.get("/profile")
def get_profile(request: Request) -> dict | None:
    org = request.state.user["org_id"]
    with database() as db:
        row = db.scalars(active_records(org, PROFILE_KIND).order_by(Record.created)).first()
        return {**row.data, "id": row.id} if row else None


@router.put("/profile")
def save_profile(payload: WarehouseProfile, request: Request) -> dict:
    actor = actor_of(request, WAREHOUSE_ROLES)
    data = payload.model_dump()
    with database() as db:
        row = db.scalars(
            active_records(actor["org_id"], PROFILE_KIND).order_by(Record.created)
        ).first()
        if row is None:
            row = Record(
                org_id=actor["org_id"], kind=PROFILE_KIND, data=data, created_by=actor["id"]
            )
            db.add(row)
            db.flush()
        else:
            row.data = data
        audit(db, actor["org_id"], actor["id"], "warehouse_profile.save", row.id)
        return {**data, "id": row.id}


def stock_out(row: Record) -> dict:
    return {**row.data, "id": row.id}


@router.get("/stock")
def list_stock(request: Request) -> list[dict]:
    actor = actor_of(request, WAREHOUSE_ROLES)
    with database() as db:
        rows = db.scalars(active_records(actor["org_id"], STOCK_KIND).order_by(Record.created))
        return [stock_out(row) for row in rows]


def unique_code(db, org: str, code: str, own_id: str | None) -> None:
    for row in db.scalars(active_records(org, STOCK_KIND)):
        if row.id != own_id and row.data.get("code", "").casefold() == code.casefold():
            raise HTTPException(409, "Kode bahan sudah dipakai di gudang ini.")


@router.post("/stock", status_code=201)
def create_stock(payload: StockInput, request: Request) -> dict:
    actor = actor_of(request, WAREHOUSE_ROLES)
    data = payload.model_dump(mode="json")
    with database() as db:
        unique_code(db, actor["org_id"], payload.code, None)
        row = Record(org_id=actor["org_id"], kind=STOCK_KIND, data=data, created_by=actor["id"])
        db.add(row)
        db.flush()
        audit(db, actor["org_id"], actor["id"], "supply_stock.create", row.id)
        return stock_out(row)


@router.put("/stock/{stock_id}")
def update_stock(stock_id: str, payload: StockInput, request: Request) -> dict:
    actor = actor_of(request, WAREHOUSE_ROLES)
    with database() as db:
        row = db.scalars(
            active_records(actor["org_id"], STOCK_KIND).where(Record.id == stock_id)
        ).first()
        if row is None:
            raise HTTPException(404, "Bahan tidak ditemukan di gudang organisasi ini.")
        unique_code(db, actor["org_id"], payload.code, row.id)
        row.data = payload.model_dump(mode="json")
        audit(db, actor["org_id"], actor["id"], "supply_stock.update", row.id)
        return stock_out(row)


def request_out(row: Record, names: dict[str, str]) -> dict:
    return {
        **row.data,
        "id": row.id,
        "history": row.data.get("history", []),
        "requester": names.get(row.created_by, "Anggota organisasi"),
        "created_at": datetime.fromtimestamp(row.created, UTC).isoformat(),
    }


@router.get("/requests")
def queue(request: Request) -> list[dict]:
    actor = actor_of(request, WAREHOUSE_ROLES)
    with database() as db:
        rows = list(
            db.scalars(
                active_records(actor["org_id"], REQUEST_KIND).order_by(Record.created.desc())
            )
        )
        names = dict(
            db.execute(select(User.id, User.name).where(User.org_id == actor["org_id"])).all()
        )
        return [request_out(row, names) for row in rows]


@router.post("/requests/{request_id}/status")
def change_status(request_id: str, payload: StatusInput, request: Request) -> dict:
    actor = request.state.user
    with database() as db:
        row = db.scalars(
            active_records(actor["org_id"], REQUEST_KIND).where(Record.id == request_id)
        ).first()
        if row is None:
            raise HTTPException(404, "Permintaan tidak ditemukan dalam organisasi ini.")
        data = dict(row.data)
        current, kind = data.get("status"), data.get("type")
        if payload.status not in TRANSITIONS.get(kind, {}).get(current, set()):
            raise HTTPException(409, "Status tidak dapat diubah dari tahap saat ini.")
        requester_receives = (
            actor["role"] == "formulator"
            and row.created_by == actor["id"]
            and kind == "distribution"
            and payload.status == "received"
        )
        if actor["role"] not in WAREHOUSE_ROLES and not requester_receives:
            raise HTTPException(403, "Akses ini hanya untuk petugas gudang atau admin.")
        if payload.status == "rejected" and not payload.note:
            raise HTTPException(422, "Alasan penolakan wajib diisi.")

        moves = []
        if (kind, payload.status) in {("distribution", "shipped"), ("procurement", "received")}:
            sign = -1 if kind == "distribution" else 1
            for item in data.get("items", []):
                if not item.get("material_id"):
                    continue
                stock = db.scalars(
                    active_records(actor["org_id"], STOCK_KIND).where(
                        Record.id == item["material_id"]
                    )
                ).first()
                if stock is None:
                    raise HTTPException(409, "Bahan " + item["name"] + " tidak lagi ada di gudang.")
                updated = round(float(stock.data["stock"]) + sign * float(item["quantity"]), 6)
                if updated < 0:
                    raise HTTPException(
                        409, "Stok " + item["name"] + " tidak mencukupi untuk dikirim."
                    )
                moves.append((stock, updated))
        for stock, updated in moves:
            stock.data = {**stock.data, "stock": updated}
            audit(db, actor["org_id"], actor["id"], "supply_stock.move", stock.id)

        entry = {
            "status": payload.status,
            "at": now_iso(),
            "role": actor["role"],
            "by": actor["name"],
            "note": payload.note,
        }
        row.data = {**data, "status": payload.status, "history": [*data.get("history", []), entry]}
        audit(db, actor["org_id"], actor["id"], "supply_request." + payload.status, row.id)
        requester = db.get(User, row.created_by)
        return request_out(row, {row.created_by: requester.name} if requester else {})
