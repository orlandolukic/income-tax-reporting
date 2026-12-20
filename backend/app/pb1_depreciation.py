"""Depreciation on the Poreski bilans (user, 2026-12-20): the two depreciation lines of the form are
filled from Predzaključne radnje and a click on them shows where the amounts come from.

- PDP line 20 / PPDG-1S line 21 "Ukupan iznos amortizacije obračunat u finansijskim izveštajima" =
  the book depreciation of the year (the stored calculations of Knjigovodstvena amortizacija,
  app/tim_amortization.py: the sum of the "Amortizacija" calculations, as its tab and the Zaključak
  amortizacije show it);
- PDP line 21 / PPDG-1S line 22 "Ukupan iznos amortizacije koji se priznaje za poreske svrhe" = the
  tax depreciation recognized (OA-1 + OA + POA of Poreska amortizacija, app/tax_depreciation.py).

Both go into Ostvareni iznosi (D), through save_pb1_cell like a value typed in (automatic), into each
report that can be edited (the preliminary one until it is done, the final one once made and not
locked). Written again after every read or change of the depreciation and, when empty, when the form
is opened (`fill_missing` in app/tim.py). A line whose source has nothing (never read, no calculation)
is left alone. On the page these two fields are not typed into: a click opens the overview."""

from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.auth import require_user
from app.db import session_scope
from app.logging_config import get_logger
from app.models import CompanyYear, TimAmortization, TimTaxDepreciation
from app.tim import _company_year

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/pb1-depreciation", tags=["pb1 depreciation"])

TAB, COLUMN = "poreski-bilans", "D"
# The line numbers on the company's form: (book, tax).
LINES = {"pdp": (20, 21), "ppdg": (21, 22)}
PDP_ROWS = {20: 28, 21: 29}  # Excel rows of PDP lines 20 and 21 (app/pb1_official.py)


def line_rows(form_type: str) -> tuple[int, int]:
    """The form rows of the book and the tax depreciation line (Excel rows, as the form's keys)."""
    from app.pb1_ppdg import LINE_ROWS  # noqa: PLC0415

    book, tax = LINES["ppdg" if form_type == "ppdg" else "pdp"]
    rows = LINE_ROWS if form_type == "ppdg" else PDP_ROWS
    return rows[book], rows[tax]


class BookCalc(BaseModel):
    datum: str | None
    vrsta: str
    status: str | None
    nalog: str | None
    amount: float  # Ispravka vrednosti of the calculation


class BookPart(BaseModel):
    row: int
    line: int
    stored: bool  # read from TiM ERP at least once
    value: float | None  # written into the form; None: nothing to write
    calculations: list[BookCalc] = []
    fetched_by: str | None = None
    fetched_at: str | None = None


class TaxPart(BaseModel):
    row: int
    line: int
    stored: bool
    made: bool = False  # the year has a tax depreciation calculation
    value: float | None
    oa1: float = 0.0
    oa: float = 0.0
    poa: float = 0.0
    tax_total: float = 0.0  # the tax depreciation as TiM ERP calculated it (assets from 2019: before the cap)
    fetched_by: str | None = None
    fetched_at: datetime | None = None


class DepreciationOverviewOut(BaseModel):
    form_type: str
    book: BookPart
    tax: TaxPart
    difference: float | None  # book - recognized: above 0 raises the tax base
    warnings: list[str] = []  # of the tax depreciation (several calculations, outdated assets …)


def _overview(session, cy: CompanyYear) -> DepreciationOverviewOut:
    from app.tax_depreciation import _result  # noqa: PLC0415
    from app.tim_amortization import _output  # noqa: PLC0415

    book_row, tax_row = line_rows(cy.form_type)
    book_line, tax_line = LINES["ppdg" if cy.form_type == "ppdg" else "pdp"]
    stored_book = session.get(TimAmortization, cy.id)
    book_out = _output(cy.year, stored_book.data if stored_book else None,
                       stored_book.fetched_by if stored_book else None,
                       stored_book.fetched_at if stored_book else None)
    calcs = [BookCalc(datum=c.datum, vrsta=c.vrsta, status=c.status, nalog=c.finansijski_nalog,
                      amount=c.ispravka_vrednosti) for c in book_out.calculations]
    has_depreciation = any(c.vrsta.strip().casefold() == "amortizacija" for c in book_out.calculations)
    book = BookPart(row=book_row, line=book_line, stored=stored_book is not None,
                    value=round(book_out.depreciation_total, 2) if has_depreciation else None,
                    calculations=calcs, fetched_by=book_out.fetched_by, fetched_at=book_out.fetched_at)
    stored_tax = session.get(TimTaxDepreciation, cy.id)
    result = _result(cy.year, cy.form_type, stored_tax.data if stored_tax else None,
                     stored_book.data if stored_book else None)
    totals = result.totals
    tax = TaxPart(row=tax_row, line=tax_line, stored=stored_tax is not None, made=result.made,
                  value=totals.total if result.made and totals else None,
                  oa1=totals.oa1 if totals else 0.0, oa=totals.oa if totals else 0.0,
                  poa=totals.poa if totals else 0.0,
                  tax_total=round((totals.oa1 + totals.oa if totals else 0.0) +
                                  (result.sums.get("new_assets", {}).get("tax") or 0.0), 2),
                  fetched_by=stored_tax.fetched_by if stored_tax else None,
                  fetched_at=stored_tax.fetched_at if stored_tax else None)
    difference = round(book.value - tax.value, 2) if book.value is not None and tax.value is not None else None
    return DepreciationOverviewOut(form_type=cy.form_type, book=book, tax=tax, difference=difference,
                                   warnings=result.warnings)


def depreciation_overview(year: int, row: int) -> DepreciationOverviewOut:
    with session_scope() as session:
        return _overview(session, _company_year(session, year, row))


def wanted_values(year: int, row: int) -> dict[int, float]:
    """Form row -> the value its depreciation line gets (only the lines whose source has one)."""
    out = depreciation_overview(year, row)
    return {part.row: part.value for part in (out.book, out.tax) if part.value is not None}


def fill_depreciation(year: int, row: int, user: str) -> int:
    """Writes the two depreciation lines into each report that can be edited; how many reports got them.
    Never fails the action it follows: a problem is logged."""
    from app.pb1 import Pb1EditError, load_pb1_form, save_pb1_cell  # noqa: PLC0415
    from app.pb1_store import FINAL, PRELIMINARY  # noqa: PLC0415

    try:
        values = wanted_values(year, row)
    except Exception:  # noqa: BLE001
        logger.exception("Depreciation of row %d (%s) not read for the form", row, year)
        return 0
    if not values:
        return 0
    filled = 0
    for report in (PRELIMINARY, FINAL):
        try:
            form = load_pb1_form(year, row, TAB, user, report=report)
            # Also while Predzaključne radnje are open (the form is read-only for people then).
            if form.report != report or form.report_locked:
                continue  # the final report doesn't exist yet / a report marked as done
            for cell_row, value in values.items():
                save_pb1_cell(year, row, TAB, cell_row, COLUMN, value, user, report=report, automatic=True)
        except Pb1EditError as exc:
            logger.info("Depreciation of row %d (%s) not written into the %s report: %s", row, year, report, exc)
            continue
        filled += 1
        logger.info("Depreciation of row %d (%s) written into the %s report by '%s': %s", row, year, report, user,
                    ", ".join(f"D{r} = {v:.2f}" for r, v in sorted(values.items())))
    return filled


@router.get("")
def get_depreciation_overview(year: int, row: int, username: str = Depends(require_user)) -> DepreciationOverviewOut:
    return depreciation_overview(year, row)
