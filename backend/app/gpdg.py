"""Submission step 2 of PPDG-1S companies: "GPDG", Godišnji porez na dohodak građana (user,
2026-12-15): the entrepreneur's income of the PPDG-1S report combined with their other income as a
natural person (Zakon o porezu na dohodak građana, čl. 87-89a).

The calculation (W = average annual wage per employee in Serbia in that year):
1. each kind of income (čl. 87 st. 2) less the tax, and where the law says so the contributions,
   paid on it (st. 3); foreign income less the tax paid abroad (st. 7), residents only (st. 1);
2. under 40 years of age on 31.12.: the sum of points 1-3 and 6b is further reduced by 3 W, at most
   by that sum (st. 4, 5);
3. plus refunded social contributions (st. 6) = the income (dohodak);
4. less the non-taxable 3 W (st. 1, 8) = income for taxation, never negative;
5. less the personal deductions: 40 % W for the taxpayer, 15 % W per dependent family member, in
   total at most 50 % of the income for taxation (čl. 88) = the base;
6. tax: 10 % up to 6 W, 15 % over it (čl. 89);
7. less the credit for investments in alternative investment funds: 50 % of the investment, at
   most 50 % of the tax (čl. 89a).

The income from self-employment (point 2, čl. 33 st. 2) is never typed in: it is the tax base and
the tax of the PPDG-1S report (line 61 and Porez 10 %; the final report once made, else the
preliminary one), read again every time. Everything else is typed in and stored per company year
(`pb1_gpdg`); the average wage is official and the same for every company, so it is kept once per
year (`reporting_year.average_annual_wage`), fetched from the statistical office
(app/average_wage.py) or typed in; a submitted report keeps the wage it was submitted with.
"""

import re
from datetime import datetime
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.auth import require_user
from app.db import session_scope
from app.average_wage import AverageWageError, fetch_average_wage
from app.gpdg_pdf import build_gpdg_pdf
from app.logging_config import get_logger
from app.models import CompanyYear, Pb1Gpdg, Pb1ReportState, ReportingYear
from app.pb1 import Pb1EditError, report_tax, submission_overview
from app.tax_total_pdf import build_tax_total_pdf

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/pb1-submission/gpdg", tags=["pb1"])

BUSINESS = "samostalna"
FOREIGN = "inostranstvo"
# key, point of čl. 87 st. 2, label, contributions are deducted too (st. 3), in the reduction for
# taxpayers under 40 (st. 4).
LINES: tuple[tuple[str, str, str, bool, bool], ...] = (
    ("zarade", "1", "Zarade", True, True),
    ("licna_zarada", "1", "Lična zarada preduzetnika", True, True),
    (BUSINESS, "2", "Prihod od samostalne delatnosti (PPDG-1S)", False, True),
    ("pausal", "2", "Samostalna delatnost – paušalno oporezivanje (član 41)", True, True),
    ("autorska", "3", "Autorska i srodna prava i prava industrijske svojine", True, True),
    ("nepokretnosti", "4", "Prihodi od nepokretnosti", False, False),
    ("pokretne", "5", "Davanje u zakup pokretnih stvari", False, False),
    ("sportisti", "6", "Prihodi sportista i sportskih stručnjaka", True, False),
    ("ugostiteljske", "6a", "Pružanje ugostiteljskih usluga", False, False),
    ("pomorci", "6b", "Prihodi pomoraca", True, True),
    ("drugi", "7", "Drugi prihodi (član 85)", True, False),
    (FOREIGN, "8", "Prihodi ostvareni i oporezovani u drugoj državi", False, False),
)
BUSINESS_LABEL_TYPED = "Prihod od samostalne delatnosti (oporeziva dobit)"
NON_TAXABLE_WAGES = 3
UNDER_40_WAGES = 3
TAXPAYER_DEDUCTION, DEPENDENT_DEDUCTION, DEDUCTION_LIMIT = 0.40, 0.15, 0.50
BRACKET_WAGES, LOWER_RATE, UPPER_RATE = 6, 0.10, 0.15
CREDIT_SHARE = 0.50
MAX_AMOUNT = 1e13


class GpdgAmounts(BaseModel):
    amount: float = Field(0, ge=0, le=MAX_AMOUNT, allow_inf_nan=False)
    tax: float = Field(0, ge=0, le=MAX_AMOUNT, allow_inf_nan=False)
    contributions: float = Field(0, ge=0, le=MAX_AMOUNT, allow_inf_nan=False)


class GpdgData(BaseModel):
    """What the user types in (stored as it is in pb1_gpdg.data)."""

    lines: dict[str, GpdgAmounts] = {}
    resident: bool = True
    under_40: bool = False
    dependents: int = Field(0, ge=0, le=30)
    contribution_refund: float = Field(0, ge=0, le=MAX_AMOUNT, allow_inf_nan=False)
    fund_investment: float = Field(0, ge=0, le=MAX_AMOUNT, allow_inf_nan=False)


class GpdgIn(GpdgData):
    # Sent only when it was changed here: it is shared by every company of the year.
    average_wage: float | None = Field(None, gt=0, le=MAX_AMOUNT, allow_inf_nan=False)


class GpdgLineOut(GpdgAmounts):
    key: str
    point: str  # of čl. 87 st. 2
    label: str
    has_contributions: bool
    computed: bool = False  # from the PPDG-1S report, read-only
    net: float = 0.0
    error: str | None = None  # tax and contributions above the amount


class GpdgResult(BaseModel):
    income_net: float  # the sum of the lines
    under_40_reduction: float
    income: float  # dohodak (čl. 87 st. 2-7)
    non_taxable: float
    taxable_income: float  # dohodak za oporezivanje
    deductions: float
    deductions_limited: bool  # cut to 50 % of the income for taxation
    base: float
    bracket: float  # 6 W
    tax_lower: float
    tax_upper: float
    tax: float
    credit: float
    due: float


class GpdgOut(BaseModel):
    average_wage: float | None
    average_wage_year: int | None  # the year of the official data; None: typed in by hand / not set
    data: GpdgData
    lines: list[GpdgLineOut]
    income_net: float
    result: GpdgResult | None  # None while the average wage is not entered
    report: Literal["preliminary", "final"]  # the PPDG-1S report the business income is taken from
    done: bool
    locked: bool  # the report is submitted: nothing can be changed


def _round(value: float) -> float:
    return round(value, 2) + 0.0


def calculate_lines(data: GpdgData, business_base: float | None, business_tax: float | None) -> list[GpdgLineOut]:
    """The lines with their net amounts. The business income comes from the PPDG-1S report
    (`business_base`, `business_tax`), or, with None (the standalone calculator,
    app/gpdg_calculator.py), is typed in like the others."""
    from_report = business_base is not None
    lines = []
    for key, point, label, has_contributions, _ in LINES:
        if key == FOREIGN and not data.resident:
            continue  # non-residents: only the income made in Serbia (čl. 87 st. 1)
        entered = data.lines.get(key, GpdgAmounts())
        if key == BUSINESS:
            if from_report:
                entered = GpdgAmounts(amount=business_base, tax=business_tax or 0.0)
            else:
                label = BUSINESS_LABEL_TYPED
        contributions = entered.contributions if has_contributions else 0.0
        net = _round(entered.amount - entered.tax - contributions)
        lines.append(GpdgLineOut(
            key=key, point=point, label=label, has_contributions=has_contributions, computed=from_report and key == BUSINESS,
            amount=entered.amount, tax=entered.tax, contributions=contributions, net=max(net, 0.0),
            error="Porez i doprinosi su veći od iznosa prihoda." if net < 0 else None,
        ))
    return lines


def calculate(data: GpdgData, lines: list[GpdgLineOut], wage: float) -> GpdgResult:
    """The yearly tax (čl. 87-89a) from the lines' net amounts; see the module's description."""
    young = {key for key, _, _, _, counts in LINES if counts}
    income_net = _round(sum(line.net for line in lines))
    reduction = _round(min(UNDER_40_WAGES * wage, sum(line.net for line in lines if line.key in young))) if data.under_40 else 0.0
    income = _round(income_net - reduction + data.contribution_refund)
    non_taxable = _round(NON_TAXABLE_WAGES * wage)
    taxable = _round(max(income - non_taxable, 0.0))
    allowed = _round((TAXPAYER_DEDUCTION + DEPENDENT_DEDUCTION * data.dependents) * wage)
    limit = _round(DEDUCTION_LIMIT * taxable)
    deductions = min(allowed, limit)
    base = _round(taxable - deductions)
    bracket = _round(BRACKET_WAGES * wage)
    lower = _round(min(base, bracket) * LOWER_RATE)
    upper = _round(max(base - bracket, 0.0) * UPPER_RATE)
    tax = _round(lower + upper)
    credit = _round(min(CREDIT_SHARE * data.fund_investment, CREDIT_SHARE * tax))
    return GpdgResult(
        income_net=income_net, under_40_reduction=reduction, income=income, non_taxable=non_taxable,
        taxable_income=taxable, deductions=deductions, deductions_limited=taxable > 0 and allowed > limit,
        base=base, bracket=bracket, tax_lower=lower, tax_upper=upper, tax=tax, credit=credit, due=_round(tax - credit),
    )


def _company_year(session, year: int, row: int) -> CompanyYear:
    cy = session.scalar(select(CompanyYear).where(CompanyYear.year == year, CompanyYear.source_row == row))
    if cy is None:
        raise Pb1EditError(status.HTTP_404_NOT_FOUND, f"U godini {year} nema firme u redu {row}.")
    if cy.form_type != "ppdg":
        raise Pb1EditError(status.HTTP_409_CONFLICT, "Godišnji porez na dohodak građana postoji samo za PPDG-1S firme.")
    return cy


def _out(session, cy: CompanyYear, user: str) -> GpdgOut:
    stored = session.get(Pb1Gpdg, cy.id)
    state = session.get(Pb1ReportState, cy.id)
    reporting_year = session.get(ReportingYear, cy.year)
    wage, wage_year = reporting_year.average_annual_wage, reporting_year.average_wage_source_year
    locked = state is not None and state.submitted_at is not None
    if locked and stored is not None and "submitted_wage" in stored.data:
        wage, wage_year = stored.data["submitted_wage"], stored.data.get("submitted_wage_year")
    data = GpdgData.model_validate(stored.data if stored else {})
    report, base, tax = report_tax(cy.year, cy.source_row, user)
    lines = calculate_lines(data, base, tax)
    return GpdgOut(
        average_wage=wage, average_wage_year=wage_year, data=data, lines=lines, income_net=_round(sum(line.net for line in lines)),
        result=calculate(data, lines, wage) if wage else None, report=report,
        done=stored is not None and stored.done_at is not None,
        locked=locked,
    )


def gpdg(year: int, row: int, user: str) -> GpdgOut:
    with session_scope() as session:
        return _out(session, _company_year(session, year, row), user)


def save_gpdg(year: int, row: int, body: GpdgIn, user: str) -> GpdgOut:
    """Stores what was typed in and returns the new calculation. Raises Pb1EditError."""
    with session_scope() as session:
        cy = _company_year(session, year, row)
        _check_open(session, cy)
        known = {key for key, *_ in LINES} - {BUSINESS}
        unknown = set(body.lines) - known
        if unknown:
            raise Pb1EditError(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Nepoznata vrsta prihoda: {', '.join(sorted(unknown))}.")
        now = datetime.now().astimezone()
        data = body.model_dump(exclude={"average_wage"})
        stored = session.get(Pb1Gpdg, cy.id)
        if stored is None:
            session.add(Pb1Gpdg(company_year_id=cy.id, data=data, updated_by=user, updated_at=now))
        else:
            stored.data, stored.updated_by, stored.updated_at = data, user, now
        if "average_wage" in body.model_fields_set:
            reporting_year = session.get(ReportingYear, year)
            if reporting_year.average_annual_wage != body.average_wage:
                logger.info("Average annual wage of %d set to %s by '%s' (was %s)", year, body.average_wage, user,
                            reporting_year.average_annual_wage)
                reporting_year.average_annual_wage = body.average_wage
                reporting_year.average_wage_source_year = None  # typed in by hand
        session.flush()
        logger.info("GPDG of '%s' (row %d, %s) saved by '%s'", cy.name, row, year, user)
        return _out(session, cy, user)


def update_average_wage(year: int, row: int, auto: bool, user: str) -> GpdgOut:
    """Fetches the official average wage of the year (the previous year's while it is not published)
    for every company. `auto` (opening the step): only when none is set or the previous year's is
    used; a wage typed in by hand is replaced only on request. Raises Pb1EditError."""
    with session_scope() as session:
        cy = _company_year(session, year, row)
        _check_open(session, cy)
        reporting_year = session.get(ReportingYear, year)
        source = reporting_year.average_wage_source_year
        if auto and reporting_year.average_annual_wage is not None and source in (None, year):
            return _out(session, cy, user)
    try:
        wage = fetch_average_wage(year)  # outside the transaction: the site may be slow
    except AverageWageError as exc:
        raise Pb1EditError(status.HTTP_502_BAD_GATEWAY, str(exc)) from None
    with session_scope() as session:
        cy = _company_year(session, year, row)
        reporting_year = session.get(ReportingYear, year)
        if (reporting_year.average_annual_wage, reporting_year.average_wage_source_year) != (wage.annual, wage.year):
            logger.info("Average annual wage of %d set to %.2f (official, %d) by '%s' (was %s)", year, wage.annual,
                        wage.year, user, reporting_year.average_annual_wage)
            reporting_year.average_annual_wage, reporting_year.average_wage_source_year = wage.annual, wage.year
            session.flush()
        return _out(session, cy, user)


def finish_gpdg(year: int, row: int, user: str) -> GpdgOut:
    """The step finished ("Sledeći korak" from it): needs the average wage and valid lines."""
    with session_scope() as session:
        cy = _company_year(session, year, row)
        current = _out(session, cy, user)
        if current.done:
            return current
        if current.result is None:
            raise Pb1EditError(status.HTTP_409_CONFLICT, "Unesite prosečnu godišnju zaradu po zaposlenom.")
        wrong = next((line for line in current.lines if line.error), None)
        if wrong is not None:
            raise Pb1EditError(status.HTTP_409_CONFLICT, f"{wrong.label}: {wrong.error}")
        now = datetime.now().astimezone()
        stored = session.get(Pb1Gpdg, cy.id)
        if stored is None:
            stored = Pb1Gpdg(company_year_id=cy.id, data=current.data.model_dump(), updated_by=user, updated_at=now)
            session.add(stored)
        stored.done_by, stored.done_at = user, now
        logger.info("GPDG of '%s' (row %d, %s) finished by '%s': due %.2f", cy.name, row, year, user, current.result.due)
        return current.model_copy(update={"done": True})


class TaxItem(BaseModel):
    label: str
    base: float | None = None
    rate: float | None = None
    amount: float | None = None  # negative: a credit; None: a line that only leads to the base


class TaxGroup(BaseModel):
    key: Literal["ppdg", "gpdg"]
    title: str
    items: list[TaxItem]
    total: float


class TaxTotalOut(BaseModel):
    """The step "Ukupna obaveza za porez" (user, 2026-12-15): PPDG-1S and GPDG together."""

    groups: list[TaxGroup]
    total: float | None  # None while GPDG can't be calculated (no average wage)
    report: Literal["preliminary", "final"]
    wage_year: int | None  # the year of the official average wage (another year: provisional)
    other_income: float  # net income typed in besides the business income
    advance: float  # next year's monthly advance (not part of the total)


def tax_total(year: int, row: int, user: str) -> TaxTotalOut:
    current = gpdg(year, row, user)  # also refuses a PDP company
    overview = submission_overview(year, row, user)
    parts = {part.key: part for part in overview.advance_parts}
    business, capital = parts["business"], parts["capital"]
    _, _, tax = report_tax(year, row, user)
    rate = overview.tax_rate
    groups = [TaxGroup(key="ppdg", title="PPDG-1S", total=tax, items=[
        TaxItem(label=f"Porez na redovnu dobit (red. br. {business.line})", base=business.amount, rate=rate,
                amount=business.tax),
        # The rest of the report's tax, so the items always add up to it (rounding).
        TaxItem(label=f"Porez na kapitalni dobitak (red. br. {capital.line})", base=capital.amount, rate=rate,
                amount=_round(tax - business.tax)),
    ])]
    result = current.result
    if result is not None:
        items = [
            # From the income to the base, with the non-taxable amount (user, 2026-12-15).
            TaxItem(label="Dohodak", base=result.income),
            TaxItem(label="Neoporezivi iznos (tri prosečne godišnje zarade)", base=-result.non_taxable),
            TaxItem(label="Lični odbici", base=_round(-result.deductions)),
            TaxItem(label="Poreska osnovica", base=result.base),
            TaxItem(label="Osnovica do šest prosečnih godišnjih zarada", base=min(result.base, result.bracket),
                    rate=LOWER_RATE, amount=result.tax_lower),
            TaxItem(label="Osnovica preko šest prosečnih godišnjih zarada",
                    base=_round(max(result.base - result.bracket, 0.0)), rate=UPPER_RATE, amount=result.tax_upper),
        ]
        if result.credit:
            items.append(TaxItem(label="Poreski kredit za ulaganje u alternativni investicioni fond",
                                 amount=-result.credit))
        groups.append(TaxGroup(key="gpdg", title="GPDG", items=items, total=result.due))
    return TaxTotalOut(
        groups=groups, total=_round(tax + result.due) if result is not None else None, report=current.report,
        wage_year=current.average_wage_year, advance=business.advance,
        other_income=_round(sum(line.net for line in current.lines if not line.computed)),
    )


def finish_tax_total(year: int, row: int, user: str) -> TaxTotalOut:
    """The step finished ("Sledeći korak" from it); the GPDG step must be finished before it."""
    out = tax_total(year, row, user)
    with session_scope() as session:
        cy = _company_year(session, year, row)
        stored = session.get(Pb1Gpdg, cy.id)
        if stored is None or stored.done_at is None or out.total is None:
            raise Pb1EditError(status.HTTP_409_CONFLICT, "Najpre završite korak GPDG.")
        if stored.total_done_at is None:
            stored.total_done_by, stored.total_done_at = user, datetime.now().astimezone()
            logger.info("Total tax due of '%s' (row %d, %s) reviewed by '%s': %.2f", cy.name, row, year, user, out.total)
    return out


def _check_open(session, cy: CompanyYear) -> None:
    state = session.get(Pb1ReportState, cy.id)
    if state is not None and state.submitted_at is not None:
        raise Pb1EditError(status.HTTP_409_CONFLICT, "Izveštaj je predat i više se ne menja.")


@router.get("")
def get_gpdg(year: int, row: int, username: str = Depends(require_user)) -> GpdgOut:
    try:
        return gpdg(year, row, username)
    except Pb1EditError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.put("")
def put_gpdg(year: int, row: int, body: GpdgIn, username: str = Depends(require_user)) -> GpdgOut:
    try:
        return save_gpdg(year, row, body, username)
    except Pb1EditError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


class AverageWageIn(BaseModel):
    auto: bool = False


@router.post("/average-wage")
def post_average_wage(year: int, row: int, body: AverageWageIn, username: str = Depends(require_user)) -> GpdgOut:
    try:
        return update_average_wage(year, row, body.auto, username)
    except Pb1EditError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.post("/done")
def post_gpdg_done(year: int, row: int, username: str = Depends(require_user)) -> GpdgOut:
    try:
        return finish_gpdg(year, row, username)
    except Pb1EditError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.get("/pdf")
def get_gpdg_pdf(year: int, row: int, username: str = Depends(require_user)) -> Response:
    """The GPDG step as a PDF, shown in the browser (printed or saved from there)."""
    try:
        data = gpdg(year, row, username)
        if data.result is None:
            raise Pb1EditError(status.HTTP_409_CONFLICT, "Unesite prosečnu godišnju zaradu po zaposlenom.")
        overview = submission_overview(year, row, username)
    except Pb1EditError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None
    try:
        pdf = build_gpdg_pdf(data, overview.company, overview.pib, year)
    except Exception:
        logger.exception("Failed to build the GPDG PDF for row %d (%s)", row, year)
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "PDF nije mogao da se napravi.") from None
    logger.info("GPDG PDF for '%s' (row %d, %s) by '%s': %d bytes", overview.company, row, year, username, len(pdf))
    return _pdf_response(pdf, f"GPDG {year} {overview.company}")


def _pdf_response(pdf: bytes, name: str) -> Response:
    file_name = re.sub(r'[\\/:*?"<>|]+', " ", name).strip() + ".pdf"
    return Response(pdf, media_type="application/pdf",
                    headers={"Content-Disposition": f"inline; filename*=UTF-8''{quote(file_name)}"})


@router.get("/total")
def get_tax_total(year: int, row: int, username: str = Depends(require_user)) -> TaxTotalOut:
    try:
        return tax_total(year, row, username)
    except Pb1EditError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.get("/total/pdf")
def get_tax_total_pdf(year: int, row: int, username: str = Depends(require_user)) -> Response:
    """The specification as a PDF, shown in the browser (printed or saved from there)."""
    try:
        data = tax_total(year, row, username)
        if data.total is None:
            raise Pb1EditError(status.HTTP_409_CONFLICT, "Unesite prosečnu godišnju zaradu po zaposlenom.")
        overview = submission_overview(year, row, username)
    except Pb1EditError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None
    try:
        pdf = build_tax_total_pdf(data, overview.company, overview.pib, year)
    except Exception:
        logger.exception("Failed to build the tax total PDF for row %d (%s)", row, year)
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "PDF nije mogao da se napravi.") from None
    logger.info("Tax total PDF for '%s' (row %d, %s) by '%s': %d bytes", overview.company, row, year, username, len(pdf))
    return _pdf_response(pdf, f"Ukupna obaveza za porez {year} {overview.company}")


@router.post("/total/done")
def post_tax_total_done(year: int, row: int, username: str = Depends(require_user)) -> TaxTotalOut:
    try:
        return finish_tax_total(year, row, username)
    except Pb1EditError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None
