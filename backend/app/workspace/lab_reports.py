"""Organization-owned laboratory worksheets; separate from ML experiments."""

from typing import Literal

from fastapi import APIRouter, Request
from pydantic import Field, model_validator

from .api import owned, records, save_record
from .auth import StrictModel, require_editor
from .db import audit, database

router = APIRouter(prefix="/api/workspace/lab-reports", tags=["lab-reports"])


class Observation(StrictModel):
    condition: str = Field(min_length=1, max_length=80)
    parameter: str = Field(min_length=1, max_length=80)
    criterion: str = Field(default="", max_length=160)
    day0: str = Field(default="", max_length=240)
    day7: str = Field(default="", max_length=240)
    day14: str = Field(default="", max_length=240)
    assessment: Literal["Belum dinilai", "Memenuhi", "Tidak memenuhi", "Perlu tinjauan"] = (
        "Belum dinilai"
    )

    @model_validator(mode="after")
    def evidence(self):
        if self.assessment != "Belum dinilai" and (
            not self.criterion.strip()
            or not any(v.strip() for v in (self.day0, self.day7, self.day14))
        ):
            raise ValueError("Penilaian memerlukan kriteria dan hasil pengamatan.")
        return self


class LabReport(StrictModel):
    product: str = Field(min_length=2, max_length=160)
    batch: str = Field(min_length=1, max_length=80)
    document_no: str = Field(default="", max_length=80)
    test_date: str = Field(default="", max_length=40)
    protocol: str = Field(min_length=2, max_length=160)
    source: str = Field(min_length=3, max_length=240)
    origin: Literal["Pengujian internal", "Transkripsi laporan sumber", "Data contoh ilustratif"]
    analyst: str = Field(min_length=2, max_length=120)
    reviewer: str = Field(default="", max_length=120)
    conclusion: str = Field(default="", max_length=2000)
    notes: str = Field(default="", max_length=2000)
    observations: list[Observation] = Field(min_length=1, max_length=24)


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
