"""GPDG kalkulator (user, 2026-12-22): the yearly personal income tax (Godišnji porez na dohodak
građana, čl. 87-89a) outside the PPDG-1S submission steps, for any person and any year, for regular
use. The same calculation as the submission step "GPDG" (app/gpdg.py: `calculate_lines`,
`calculate`), except that the income from self-employment is typed in like every other income.

Nothing is stored: the page sends what is typed and gets the calculation back. The average annual
wage is the one kept for that reporting year when there is one (the same the companies use), else
the official one read from the statistical office (app/average_wage.py); it can be typed in too.
"""

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.auth import require_user
from app.average_wage import AverageWageError, fetch_average_wage
from app.db import session_scope
from app.gpdg import LINES, MAX_AMOUNT, GpdgData, GpdgLineOut, GpdgResult, _pdf_response, _round, calculate, calculate_lines
from app.gpdg_pdf import build_gpdg_pdf
from app.logging_config import get_logger
from app.models import ReportingYear

logger = get_logger(__name__)

router = APIRouter(prefix="/api/gpdg-calculator", tags=["gpdg"])

MIN_YEAR, MAX_YEAR = 2000, 2100
NAME_LENGTH = 200


class CalculatorIn(GpdgData):
    year: int = Field(ge=MIN_YEAR, le=MAX_YEAR)
    average_wage: float | None = Field(None, gt=0, le=MAX_AMOUNT, allow_inf_nan=False)
    average_wage_year: int | None = None  # the year of the official data (for the PDF); None: typed in
    name: str = Field("", max_length=NAME_LENGTH)  # the person (PDF title only)


class CalculatorOut(BaseModel):
    average_wage: float | None
    average_wage_year: int | None
    data: GpdgData
    lines: list[GpdgLineOut]
    income_net: float
    result: GpdgResult | None  # None while the average wage is not entered


class AverageWageOut(BaseModel):
    average_wage: float
    average_wage_year: int | None  # None: typed in by hand on the year's companies


def _check_lines(body: CalculatorIn) -> None:
    known = {key for key, *_ in LINES}
    unknown = set(body.lines) - known
    if unknown:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Nepoznata vrsta prihoda: {', '.join(sorted(unknown))}.")


def calculate_any(body: CalculatorIn) -> CalculatorOut:
    _check_lines(body)
    data = GpdgData.model_validate(body.model_dump(include=set(GpdgData.model_fields)))
    lines = calculate_lines(data, None, None)
    return CalculatorOut(
        average_wage=body.average_wage, average_wage_year=body.average_wage_year, data=data, lines=lines,
        income_net=_round(sum(line.net for line in lines)),
        result=calculate(data, lines, body.average_wage) if body.average_wage else None,
    )


def average_wage(year: int, refresh: bool) -> AverageWageOut:
    """The wage kept for the reporting year (unless `refresh` or it is the previous year's), else the
    official one. Nothing is written: the companies' wage changes only on their GPDG step."""
    if not refresh:
        with session_scope() as session:
            kept = session.scalar(select(ReportingYear).where(ReportingYear.year == year))
            if kept is not None and kept.average_annual_wage is not None and kept.average_wage_source_year in (None, year):
                return AverageWageOut(average_wage=kept.average_annual_wage, average_wage_year=kept.average_wage_source_year)
    try:
        wage = fetch_average_wage(year)
    except AverageWageError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from None
    return AverageWageOut(average_wage=wage.annual, average_wage_year=wage.year)


@router.post("")
def post_calculate(body: CalculatorIn, username: str = Depends(require_user)) -> CalculatorOut:
    return calculate_any(body)


@router.get("/average-wage")
def get_average_wage(year: int, refresh: bool = False, username: str = Depends(require_user)) -> AverageWageOut:
    if not MIN_YEAR <= year <= MAX_YEAR:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Neispravna godina.")
    return average_wage(year, refresh)


@router.post("/pdf")
def post_pdf(body: CalculatorIn, username: str = Depends(require_user)) -> Response:
    """The calculation as a PDF (the look of the GPDG step's PDF)."""
    out = calculate_any(body)
    if out.result is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Unesite prosečnu godišnju zaradu po zaposlenom.")
    name = body.name.strip() or "GPDG kalkulator"
    try:
        pdf = build_gpdg_pdf(out, name, None, body.year, show_pib=False,
                             source_note="Svi prihodi, i prihod od samostalne delatnosti, uneti su ručno (GPDG kalkulator).")
    except Exception:
        logger.exception("Failed to build the GPDG calculator PDF (%s)", body.year)
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "PDF nije mogao da se napravi.") from None
    logger.info("GPDG calculator PDF (%s) by '%s': %d bytes", body.year, username, len(pdf))
    return _pdf_response(pdf, f"GPDG {body.year} {name}")



