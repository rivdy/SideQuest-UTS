"""Organization-owned laboratory worksheets; separate from ML experiments.

One worksheet feeds two printable layouts that follow the partner's paper forms:
the trial worksheet (Lembar Kerja Trial) and the stress-test report (Kertas Kerja I-V).
Every value is entered by people; nothing here is computed or inferred.
"""

from typing import Literal

from fastapi import APIRouter, Request
from pydantic import Field, model_validator

from .api import owned, records, save_record
from .auth import StrictModel, require_editor
from .db import audit, database

router = APIRouter(prefix="/api/workspace/lab-reports", tags=["lab-reports"])

Day = Literal["0", "7", "14"]
Check = Literal["Belum diverifikasi", "Sesuai", "Tidak sesuai"]


def text(limit: int):
    return Field(default="", max_length=limit)


class Observation(StrictModel):
    condition: str = Field(min_length=1, max_length=80)
    group: str = text(60)
    parameter: str = Field(min_length=1, max_length=80)
    criterion: str = text(160)
    day0: str = text(240)
    day7: str = text(240)
    day14: str = text(240)
    assessment: Literal["Belum dinilai", "Memenuhi", "Tidak memenuhi", "Perlu tinjauan"] = (
        "Belum dinilai"
    )

    @model_validator(mode="after")
    def evidence(self):
        if self.assessment != "Belum dinilai" and (
            not self.criterion
            or not any(v for v in (self.day0, self.day7, self.day14))
        ):
            raise ValueError("Penilaian memerlukan kriteria dan hasil pengamatan.")
        return self


class Material(StrictModel):
    code: str = text(40)
    name: str = Field(min_length=1, max_length=120)
    active_pct: str = text(20)
    density: str = text(20)
    active_in_product: str = text(20)
    weight_pct: str = text(20)
    amount: str = text(40)
    batch_no: str = text(60)
    supplier: str = text(120)


class Equipment(StrictModel):
    category: Literal["Pembuatan", "Penyimpanan", "Pengujian"]
    name: str = Field(min_length=1, max_length=120)
    function: str = text(160)
    spec: str = text(240)
    calibration: str = text(40)


class Step(StrictModel):
    instruction: str = Field(min_length=1, max_length=400)
    note: str = text(160)


class TrialResult(StrictModel):
    parameter: str = Field(min_length=1, max_length=80)
    criterion: str = text(160)
    result: str = text(160)


class DocumentCheck(StrictModel):
    kind: Literal["Produksi", "Analisa"]
    name: str = Field(min_length=1, max_length=160)
    number: str = text(60)
    verification: Check = "Belum diverifikasi"


class ScheduleDay(StrictModel):
    day: Day
    date: str = text(40)
    temperature: str = text(20)
    rh: str = text(20)
    verification: Check = "Belum diverifikasi"


class ProcessCheck(StrictModel):
    condition: str = Field(min_length=1, max_length=80)
    day: Day
    activity: str = Field(min_length=1, max_length=240)
    verification: Check = "Belum diverifikasi"


class LabReport(StrictModel):
    product: str = Field(min_length=2, max_length=160)
    batch: str = Field(min_length=1, max_length=80)
    document_no: str = text(80)
    revision: str = text(20)
    effective_date: str = text(40)
    test_date: str = text(40)
    trial_type: str = text(60)
    lkt_no: str = text(60)
    protocol: str = Field(min_length=2, max_length=160)
    source: str = Field(min_length=3, max_length=240)
    origin: Literal["Pengujian internal", "Transkripsi laporan sumber", "Data contoh ilustratif"]
    analyst: str = Field(min_length=2, max_length=120)
    recorder: str = text(120)
    reviewer: str = text(120)
    background: str = text(3000)
    objectives: str = text(2000)
    batch_size: str = text(40)
    criteria_reference: str = text(120)
    conclusion: str = text(4000)
    notes: str = text(6000)
    materials: list[Material] = Field(default_factory=list, max_length=30)
    equipment: list[Equipment] = Field(default_factory=list, max_length=12)
    procedure: list[Step] = Field(default_factory=list, max_length=30)
    trial_results: list[TrialResult] = Field(default_factory=list, max_length=20)
    documents: list[DocumentCheck] = Field(default_factory=list, max_length=20)
    schedule: list[ScheduleDay] = Field(default_factory=list, max_length=3)
    process: list[ProcessCheck] = Field(default_factory=list, max_length=120)
    observations: list[Observation] = Field(min_length=1, max_length=40)

    @model_validator(mode="after")
    def unique_days(self):
        days = [d.day for d in self.schedule]
        if len(days) != len(set(days)):
            raise ValueError("Setiap hari pengujian hanya boleh dicatat sekali.")
        return self


@router.get("")
def listing(request: Request):
    return records(request.state.user["org_id"], "lab_report")


@router.post("", status_code=201)
def create(payload: LabReport, request: Request):
    return save_record(require_editor(request), "lab_report", payload.model_dump())


@router.put("/{report_id}")
def update(report_id: str, payload: LabReport, request: Request):
    actor = require_editor(request)
    with database() as db:
        row = owned(db, actor["org_id"], report_id, "lab_report")
        row.data = payload.model_dump()
        audit(db, actor["org_id"], actor["id"], "update_lab_report", row.id)
    return {"id": report_id, **payload.model_dump()}
