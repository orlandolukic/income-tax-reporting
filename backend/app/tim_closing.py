"""Submission step 2: closing classes 5 and 6 to class 7 in TiM ERP (user, 2026-12-14).

Done by TIM automatizacija (the sibling project tim-automation, public_api/routes_zatvaranje.py,
scope `nalozi:zatvaranje`), which drives TiM ERP's Finansije > Finansijski nalozi > Opcije >
"Zatvaranje klasa 5 i 6" > "Pravi nalog". Three requests:

1. overview: `GET /firme/{id}/zatvaranje-klasa-5-6?godina=` (the window's date and warnings, and
   the closing order ZAT_KL_56 when it exists; nothing is changed);
2. making the order: `POST /firme/{id}/zatvaranje-klasa-5-6` {datum?, potvrdi_upozorenja} (409
   when it exists already or when TiM ERP shows warnings that were not confirmed);
3. confirmation: `GET /firme/{id}/nalozi?dokument=ZAT_KL_56&godina=&maks_starost=0`, the order read
   back from the order list, so the page shows what TiM ERP really holds. The same read is the
   first request each time the step is opened: an existing order is shown without the warnings;
4. deleting the order: `DELETE /firme/{id}/zatvaranje-klasa-5-6?godina=` (only "u pripremi").

Nothing is stored here: TiM ERP holds the order, and the overview reads it back each time.
"""
import re
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select

from app.auth import require_user
from app.db import session_scope
from app.logging_config import get_logger
from app.models import TimReport
from app.tim import REPORT_TIMEOUT, TimError, TimOrder, _call, _company_year, _connection, match_company

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/tim-closing", tags=["tim"])

ORDER_DOCUMENT = "ZAT_KL_56"
RESULT_CLASS = "7"


class TimClosingWarning(BaseModel):
    opis: str
    broj_dokumenata: int | None = None
    dokumenti: list[str] | None = None


class TimClassSevenRow(BaseModel):
    """A konto of class 7 in the closing order: what went to it."""

    konto: str
    duguje: float
    potrazuje: float
    saldo: float  # Duguje - Potražuje


class TimClosingOut(BaseModel):
    tim_company: str | None = None  # the company's name in TIM
    datum: str | None = None  # the closing date TiM ERP proposes / used (ISO)
    upozorenja: list[TimClosingWarning] = []
    order: TimOrder | None = None  # the closing order ZAT_KL_56 when it exists
    can_make: bool = False
    class_seven: list[TimClassSevenRow] = []
    confirmed: bool | None = None  # after making it: the order was read back from the order list
    fetched_at: str | None = None


def _tim_company(year: int, row: int) -> tuple[str, str, str]:
    """TIM's address, key and the company's id in TIM (from the stored report, else by PIB / name)."""
    url, key = _connection()
    with session_scope() as session:
        cy = _company_year(session, year, row)
        name, pib = cy.name, cy.company.pib
        report = session.scalar(select(TimReport).where(TimReport.company_year_id == cy.id))
        tim_company_id = report.tim_company_id if report is not None else None
    if not tim_company_id:
        tim_company_id = str(match_company(_call(url, key, "/firme").get("podaci") or [], name, pib).get("id"))
    return url, key, tim_company_id


def class_seven(order: TimOrder | None) -> list[TimClassSevenRow]:
    """The order's items on class 7 konta, summed per konto."""
    sums: dict[str, list[float]] = {}
    for item in order.stavke if order else []:
        if item.konto.strip().startswith(RESULT_CLASS):
            pair = sums.setdefault(item.konto.strip(), [0.0, 0.0])
            pair[0] += item.duguje
            pair[1] += item.potrazuje
    return [
        TimClassSevenRow(konto=k, duguje=round(d, 2), potrazuje=round(p, 2), saldo=round(d - p, 2))
        for k, (d, p) in sorted(sums.items())
    ]


def _order(raw: dict | None) -> TimOrder | None:
    return TimOrder.model_validate(raw) if raw else None


def _find_order(url: str, key: str, company: str, year: int, document: str = ORDER_DOCUMENT) -> TimOrder | None:
    """The order whose "Broj dokumenta" is `document` (ZAT_KL_56), read from TiM ERP's order list now
    (no cache). Also used by step 3 for its order (app/year_closing.py)."""
    answer = _call(url, key, f"/firme/{company}/nalozi",
                   {"dokument": document, "godina": year, "maks_starost": 0}, timeout=REPORT_TIMEOUT)
    found = [TimOrder.model_validate(o) for o in answer.get("podaci") or []]
    return next((o for o in found if (o.dokument or "").strip().casefold() == document.casefold()), None)


def closing_overview(year: int, row: int) -> TimClosingOut:
    """Every time the step is opened (user, 2026-12-14): first whether an order with the document
    number ZAT_KL_56 exists (then only its data, no warnings); else TiM ERP's closing window
    (date, warnings) so the order can be made."""
    url, key, company = _tim_company(year, row)
    order = _find_order(url, key, company, year)
    if order is not None:
        logger.info("Closing of classes 5 / 6, row %d (%s): order %s exists", row, year, order.nalog)
        return TimClosingOut(order=order, datum=order.datum, class_seven=class_seven(order), confirmed=True)
    answer = _call(url, key, f"/firme/{company}/zatvaranje-klasa-5-6", {"godina": year}, timeout=REPORT_TIMEOUT)
    data = answer.get("podaci") or {}
    order = _order(data.get("nalog_zatvaranja"))
    logger.info("Closing of classes 5 / 6, row %d (%s): overview, %d warnings, order %s",
                row, year, len(data.get("upozorenja") or []), order.nalog if order else "none")
    return TimClosingOut(
        tim_company=(answer.get("firma") or {}).get("naziv"), datum=data.get("datum"),
        upozorenja=[] if order else [TimClosingWarning.model_validate(w) for w in data.get("upozorenja") or []],
        order=order, can_make=bool(data.get("moze_se_napraviti")), class_seven=class_seven(order),
        fetched_at=answer.get("preuzeto"),
    )


class TimClosingIn(BaseModel):
    datum: str | None = None  # YYYY-MM-DD in the year; None = TiM ERP's own (31.12.)
    potvrdi_upozorenja: bool = False


def make_closing(year: int, row: int, request: TimClosingIn, user: str) -> TimClosingOut:
    body: dict = {"potvrdi_upozorenja": request.potvrdi_upozorenja}
    if request.datum:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", request.datum):
            raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Datum zatvaranja: u obliku GGGG-MM-DD.")
        try:
            day = date.fromisoformat(request.datum)
        except ValueError:
            raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Takav datum ne postoji.") from None
        if day.year != year:
            raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Datum zatvaranja mora biti u {year}. godini.")
        body["datum"] = request.datum
    url, key, company = _tim_company(year, row)
    path = f"/firme/{company}/zatvaranje-klasa-5-6"
    answer = _call(url, key, path, {"godina": year}, timeout=REPORT_TIMEOUT, method="POST", body=body)
    data = answer.get("podaci") or {}
    made = _order(data.get("nalog"))
    logger.info("Closing of classes 5 / 6, row %d (%s) made by '%s': order %s, warnings confirmed %s",
                row, year, user, made.nalog if made else "?", data.get("upozorenja_potvrdjena"))
    # The confirmation: the order read back from TiM ERP's order list (no cached answer).
    confirmed = _find_order(url, key, company, year)
    if confirmed is None:
        logger.warning("Closing order of row %d (%s) not found in the order list after it was made", row, year)
    order = confirmed or made
    return TimClosingOut(
        tim_company=(answer.get("firma") or {}).get("naziv"), datum=data.get("datum"),
        order=order, can_make=False, class_seven=class_seven(order), confirmed=confirmed is not None,
        fetched_at=answer.get("napravljeno"),
    )


class TimClosingStatusOut(BaseModel):
    exists: bool  # an order with the document number ZAT_KL_56 is in TiM ERP: step 2 is done
    nalog: str | None = None


def closing_status(year: int, row: int) -> TimClosingStatusOut:
    """Only whether the closing order exists (the step list's checkmark; user, 2026-12-14)."""
    url, key, company = _tim_company(year, row)
    order = _find_order(url, key, company, year)
    return TimClosingStatusOut(exists=order is not None, nalog=order.nalog if order else None)


class TimClosingDeleteOut(BaseModel):
    deleted: list[str] = []  # TiM ERP's order names deleted (empty: there was none)


def delete_closing(year: int, row: int, user: str) -> TimClosingDeleteOut:
    """Deletes the order ZAT_KL_56 in TiM ERP (TIM `DELETE /firme/{id}/zatvaranje-klasa-5-6`; only an
    order "u pripremi": another status is 409 from TIM, passed on). Refused (409) while step 3's
    order ZAT_GOD exists."""
    from app.year_closing import ORDER_DOCUMENT as YEAR_DOCUMENT  # noqa: PLC0415

    url, key, company = _tim_company(year, row)
    # Not while step 3's order (closing the year from these class 7 amounts) exists (user, 2026-12-14).
    year_order = _find_order(url, key, company, year, YEAR_DOCUMENT)
    if year_order is not None:
        raise TimError(status.HTTP_409_CONFLICT,
                       f"Nalog {ORDER_DOCUMENT} ne može da se obriše dok postoji nalog {YEAR_DOCUMENT} "
                       f"({year_order.nalog}, korak „Zatvaranje tekuće godine“): najpre obrišite njega.")
    answer = _call(url, key, f"/firme/{company}/zatvaranje-klasa-5-6", {"godina": year},
                   timeout=REPORT_TIMEOUT, method="DELETE")
    deleted = [str(n) for n in (answer.get("podaci") or {}).get("obrisano") or []]
    logger.info("Closing order of row %d (%s) deleted by '%s': %s", row, year, user, deleted or "none found")
    return TimClosingDeleteOut(deleted=deleted)


@router.get("/status")
def get_closing_status(year: int, row: int, username: str = Depends(require_user)) -> TimClosingStatusOut:
    try:
        return closing_status(year, row)
    except TimError as exc:
        logger.warning("Closing status (row %d, %s) for '%s' not read: %s", row, year, username, exc)
        raise HTTPException(exc.status_code, str(exc)) from None


@router.get("")
def get_closing(year: int, row: int, username: str = Depends(require_user)) -> TimClosingOut:
    try:
        return closing_overview(year, row)
    except TimError as exc:
        logger.warning("Closing overview (row %d, %s) for '%s' failed: %s", row, year, username, exc)
        raise HTTPException(exc.status_code, str(exc)) from None


@router.post("")
def post_closing(year: int, row: int, request: TimClosingIn, username: str = Depends(require_user)) -> TimClosingOut:
    try:
        return make_closing(year, row, request, username)
    except TimError as exc:
        logger.warning("Closing of classes 5 / 6 (row %d, %s) by '%s' failed: %s", row, year, username, exc)
        raise HTTPException(exc.status_code, str(exc)) from None


@router.delete("")
def remove_closing(year: int, row: int, username: str = Depends(require_user)) -> TimClosingDeleteOut:
    try:
        return delete_closing(year, row, username)
    except TimError as exc:
        logger.warning("Deleting the closing order (row %d, %s) by '%s' failed: %s", row, year, username, exc)
        raise HTTPException(exc.status_code, str(exc)) from None
