"""A company year's details for its work steps (user, 2026-12-13): the pages before the PB-1 /
PPDG-1S form (1. fetching the report from TIM automatizacija with its specification, 2. the balance
check of the konta) and the form itself share a header with the company's name, PIB and type.

The company type (PDP / PPDG-1S, company_year.form_type) can be changed here, carefully (user):
only while the preliminary report is not marked as done (nothing finished is changed), with a
confirmation on the page, and recorded in change_log. Nothing stored is deleted: the values typed
on Poreski bilans of one type stay stored (their rows are different: PDP 1-88, PPDG-1S 105-188) and
come back if the type is changed back; Klasa 5 / 6, Uporedo and Preliminarni rezultat are the same
cells in both types.
"""

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select

from app.auth import require_user
from app.db import session_scope
from app.logging_config import get_logger
from app.models import ChangeLog, Company, CompanyYear, Pb1ReportState
from app.stages import stage_of

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}", tags=["company"])

TYPE_LABELS = {"pdp": "PDP", "ppdg": "PPDG-1S"}


class CompanyInfo(BaseModel):
    year: int
    row: int
    name: str
    pib: str | None = None
    form_type: Literal["pdp", "ppdg"]
    form_label: str  # PB-1 (PDP) / PPDG-1S
    # The type can be changed (and why not).
    can_change_type: bool
    change_type_reason: str | None = None
    preliminary_done: bool = False
    preclosing_done: bool = False  # stage 1 finished: the form can be edited


class FormTypeIn(BaseModel):
    form_type: Literal["pdp", "ppdg"]


def _company_year(session, year: int, row: int) -> CompanyYear:
    cy = session.scalar(select(CompanyYear).where(CompanyYear.year == year, CompanyYear.source_row == row))
    if cy is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"U godini {year} nema firme u redu {row}.")
    return cy


def _info(session, cy: CompanyYear) -> CompanyInfo:
    company = session.get(Company, cy.company_id)
    state = session.get(Pb1ReportState, cy.id)
    done = state is not None and state.preliminary_done_at is not None
    form_type = cy.form_type if cy.form_type in TYPE_LABELS else "pdp"
    return CompanyInfo(
        year=cy.year, row=cy.source_row, name=company.name if company else "", pib=company.pib if company else None,
        form_type=form_type, form_label="PPDG-1S" if form_type == "ppdg" else "PB-1",
        can_change_type=not done, preliminary_done=done, preclosing_done=stage_of(state) != "pre",
        change_type_reason=(
            "Tip firme se može promeniti samo dok preliminarni izveštaj nije označen kao gotov." if done else None
        ),
    )


@router.get("/info")
def get_company_info(year: int, row: int, username: str = Depends(require_user)) -> CompanyInfo:
    with session_scope() as session:
        return _info(session, _company_year(session, year, row))


@router.put("/form-type")
def put_form_type(year: int, row: int, body: FormTypeIn, username: str = Depends(require_user)) -> CompanyInfo:
    with session_scope() as session:
        cy = _company_year(session, year, row)
        info = _info(session, cy)
        if body.form_type == info.form_type:
            return info
        if not info.can_change_type:
            raise HTTPException(status.HTTP_409_CONFLICT, info.change_type_reason)
        old = info.form_type
        cy.form_type = body.form_type
        session.add(ChangeLog(
            company_year_id=cy.id, year=cy.year, source_row=cy.source_row, col="TIP", field="form_type",
            old_text=TYPE_LABELS[old], new_text=TYPE_LABELS[body.form_type], changed_by=username,
            changed_at=datetime.now(timezone.utc),
        ))
        session.flush()
        logger.info("Company type of '%s' (row %d, %d) changed by '%s': %s -> %s",
                    info.name, row, year, username, TYPE_LABELS[old], TYPE_LABELS[body.form_type])
        return _info(session, cy)
