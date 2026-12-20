"""TIM automatizacija: fetching a company year's books from its HTTP API (user, 2026-12-12 / 13).

The TIM automatizacija program (TiM ERP automation, a separate server) offers a public API under
`/api/v1` (its routes_kartice.py): `GET /firme` lists the companies the API key may read,
`GET /firme/{id}/kartice/sintetika|analitika?godina=YYYY` reads TiM ERP's "Popis salda analitike
(sintetika)" / "Analitička kartica" at the moment of the request (it waits for a free TiM ERP
session, at most 300 s). Every request sends the key as `Authorization: Bearer <key>`.

- **Settings** (Global Settings page, the whole system): the server's address (an IP address or a
  web address, with or without http:// and a port) and the API key, in `app_setting`. The key is
  never returned to the page, only whether one is set and its first characters.
- **Fetching** (PB-1 page, `TimReportGate`): the company is found among the TIM companies by its
  PIB (current value), and by its name only when the PIB is missing or shared; never guessed.
  The chosen parts (synthetic and / or analytic, the whole report for the year, no filters) are
  stored in `tim_report` as TIM returned them; a fetch again replaces them. What the report fills
  in on the PB-1 form is not defined yet (user): nothing of the form changes, values typed by hand
  stay as they are.
"""

import json
import re
import socket
import unicodedata
from datetime import datetime, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import delete, select

from app.auth import require_user
from app.db import session_scope
from app.logging_config import get_logger
from app.models import AppSetting, CompanyYear, Pb1KontoChoice, TimKontoAnalytic, TimReport

logger = get_logger(__name__)

settings_router = APIRouter(prefix="/api/settings/tim", tags=["settings"])
router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/tim-report", tags=["tim"])

URL_KEY, API_KEY_KEY = "tim_url", "tim_api_key"
API_BASE = "/api/v1"
QUICK_TIMEOUT = 20  # s: key check, company list
REPORT_TIMEOUT = 330  # s: TIM waits up to 300 s for a TiM ERP session, then reads
PARTS = {"synthetic": "sintetika", "analytic": "analitika"}  # our part -> TIM report id
PART_NAMES = {"synthetic": "Sintetika", "analytic": "Analitika"}
KEY_SCOPE = "kartice:citanje"
KEY_HINT_LENGTH = 14


class TimError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code


# --- settings ----------------------------------------------------------------------------------


def normalize_url(text: str) -> str:
    """The server address as stored: scheme, host and port, without a trailing / or /api/v1.
    "192.168.1.20:8765" -> "http://192.168.1.20:8765". Raises ValueError (Serbian message)."""
    value = (text or "").strip()
    if not value:
        return ""
    if not re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://", value):
        value = "http://" + value
    try:
        parts = urlsplit(value)
        parts.port  # noqa: B018  (raises ValueError for a wrong port)
    except ValueError:
        raise ValueError("Adresa nije ispravna (npr. 192.168.1.20:8765 ili https://tim.firma.rs).") from None
    if parts.scheme not in ("http", "https") or not parts.hostname or " " in value:
        raise ValueError("Adresa nije ispravna (npr. 192.168.1.20:8765 ili https://tim.firma.rs).")
    path = parts.path.rstrip("/")
    for suffix in (API_BASE, "/api"):
        if path.endswith(suffix):
            path = path[: -len(suffix)]
            break
    return f"{parts.scheme}://{parts.netloc}{path}"


def _settings(session) -> dict[str, str]:
    rows = session.scalars(select(AppSetting).where(AppSetting.key.in_((URL_KEY, API_KEY_KEY))))
    return {r.key: r.value for r in rows}


def _save_setting(session, key: str, value: str | None, user: str) -> None:
    row = session.get(AppSetting, key)
    if not value:
        if row is not None:
            session.delete(row)
        return
    now = datetime.now(timezone.utc)
    if row is None:
        session.add(AppSetting(key=key, value=value, updated_by=user, updated_at=now))
    else:
        row.value, row.updated_by, row.updated_at = value, user, now


def _connection() -> tuple[str, str]:
    """(address, API key); TimError when either is missing."""
    with session_scope() as session:
        found = _settings(session)
    url, key = found.get(URL_KEY, ""), found.get(API_KEY_KEY, "")
    if not url or not key:
        missing = "adresa servera" if not url else "API ključ"
        raise TimError(
            status.HTTP_409_CONFLICT,
            f"TIM automatizacija nije podešena ({missing}): podesite je u Globalnim podešavanjima.",
        )
    return url, key


class TimSettingsOut(BaseModel):
    url: str
    key_set: bool
    key_hint: str | None = None  # the key's first characters, e.g. "tim_live_AbCd…"
    environment: str | None = None  # live / sandbox, from the key's prefix
    updated_by: str | None = None
    updated_at: datetime | None = None


class TimSettingsUpdate(BaseModel):
    url: str | None = None  # None: unchanged; "" removes it
    api_key: str | None = None  # None: unchanged; "" removes it


class TimCheckOut(BaseModel):
    ok: bool
    message: str


def _settings_out() -> TimSettingsOut:
    with session_scope() as session:
        rows = {r.key: r for r in session.scalars(select(AppSetting).where(AppSetting.key.in_((URL_KEY, API_KEY_KEY))))}
        return _settings_of(rows)


def _settings_of(rows: dict[str, AppSetting]) -> TimSettingsOut:
    url, key = rows.get(URL_KEY), rows.get(API_KEY_KEY)
    latest = max((r for r in rows.values()), key=lambda r: r.updated_at, default=None)
    environment = None
    if key is not None:
        environment = "sandbox" if key.value.startswith("tim_test_") else "live" if key.value.startswith("tim_live_") else None
    return TimSettingsOut(
        url=url.value if url else "",
        key_set=key is not None,
        key_hint=(key.value[:KEY_HINT_LENGTH] + "…") if key is not None else None,
        environment=environment,
        updated_by=latest.updated_by if latest else None,
        updated_at=latest.updated_at if latest else None,
    )


@settings_router.get("", response_model_exclude_none=True)
def get_tim_settings(username: str = Depends(require_user)) -> TimSettingsOut:
    return _settings_out()


@settings_router.put("", response_model_exclude_none=True)
def put_tim_settings(update: TimSettingsUpdate, username: str = Depends(require_user)) -> TimSettingsOut:
    url = None
    if update.url is not None:
        try:
            url = normalize_url(update.url)
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    key = None
    if update.api_key is not None:
        key = update.api_key.strip()
        if key and (any(c.isspace() for c in key) or len(key) < 8):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "API ključ nije ispravan.")
    with session_scope() as session:
        if url is not None:
            _save_setting(session, URL_KEY, url, username)
        if key is not None:
            _save_setting(session, API_KEY_KEY, key, username)
    if url is not None:
        logger.info("TIM server address %s by '%s': %s", "set" if url else "removed", username, url or "-")
    if key is not None:
        logger.info("TIM API key %s by '%s'", "set" if key else "removed", username)  # never the key itself
    return _settings_out()


# --- the TIM API -------------------------------------------------------------------------------


def _call(url: str, key: str, path: str, query: dict | None = None, timeout: float = QUICK_TIMEOUT,
          method: str = "GET", body: dict | None = None) -> dict:
    """`method` `path` of the TIM API (GET, or POST / DELETE with a JSON `body`); its JSON answer.
    Raises TimError with a Serbian message (TIM's own message; a 409 stays 409)."""
    address = url + API_BASE + path + ("?" + urlencode(query) if query else "")
    headers = {"Authorization": f"Bearer {key}", "Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    request = Request(address, data=data, headers=headers, method=method)
    logger.debug("TIM API %s %s", method, address)
    try:
        with urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        message = None
        try:
            message = json.loads(exc.read().decode("utf-8")).get("greska", {}).get("poruka")
        except (ValueError, AttributeError):
            pass
        logger.warning("TIM API %s answered %s: %s", path, exc.code, message)
        if exc.code in (401, 403):
            code = status.HTTP_502_BAD_GATEWAY
            message = f"TIM automatizacija je odbila API ključ: {message or exc.reason}"
        elif exc.code == 404:
            code = status.HTTP_404_NOT_FOUND
        elif exc.code == 409:
            code = status.HTTP_409_CONFLICT
        elif exc.code in (400, 422) and message:  # TIM refused the request's values: its message says why
            code = status.HTTP_422_UNPROCESSABLE_CONTENT
        elif exc.code == 429:
            code = status.HTTP_503_SERVICE_UNAVAILABLE
        elif exc.code in (503, 504):
            code = exc.code
        else:
            code = status.HTTP_502_BAD_GATEWAY
        raise TimError(code, message or f"TIM automatizacija je vratila grešku {exc.code}.") from None
    except (socket.timeout, TimeoutError):
        logger.warning("TIM API %s: no answer within %s s", path, timeout)
        raise TimError(status.HTTP_504_GATEWAY_TIMEOUT, "TIM automatizacija nije odgovorila na vreme.") from None
    except URLError as exc:
        logger.warning("TIM API %s not reachable at %s: %s", path, url, exc.reason)
        raise TimError(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            f"Server TIM automatizacije nije dostupan ({url}). Proverite adresu u Globalnim podešavanjima.",
        ) from None
    except (ValueError, OSError) as exc:
        logger.warning("TIM API %s: unreadable answer: %s", path, exc)
        raise TimError(status.HTTP_502_BAD_GATEWAY, "TIM automatizacija je vratila neispravan odgovor.") from None


@settings_router.post("/check")
def check_tim(username: str = Depends(require_user)) -> TimCheckOut:
    """Checks the address and key: TIM's GET /ja (who owns the key, its scopes)."""
    try:
        url, key = _connection()
        data = _call(url, key, "/ja").get("podaci") or {}
    except TimError as exc:
        return TimCheckOut(ok=False, message=str(exc))
    scopes = (data.get("kljuc") or {}).get("opsezi") or []
    owner = (data.get("vlasnik") or {}).get("ime") or (data.get("vlasnik") or {}).get("korisnicko_ime") or "?"
    name = (data.get("kljuc") or {}).get("naziv") or "?"
    if KEY_SCOPE not in scopes:
        return TimCheckOut(ok=False, message=f"Veza radi, ali ključ „{name}“ nema dozvolu za sintetiku i analitiku ({KEY_SCOPE}).")
    logger.info("TIM connection checked by '%s': key '%s' of %s", username, name, owner)
    return TimCheckOut(ok=True, message=f"Veza radi. Ključ „{name}“, vlasnik {owner}.")


# --- fetching a company's report ---------------------------------------------------------------


def _plain(text: str | None) -> str:
    """For comparing names: only letters and digits, upper case, without diacritics (đ = dj), so
    "Alfa d.o.o." equals "ALFA DOO"; the names must still be the same."""
    t = (text or "").upper().replace("Đ", "DJ")
    t = "".join(c for c in unicodedata.normalize("NFKD", t) if not unicodedata.combining(c))
    return re.sub(r"[^A-Z0-9]+", "", t)


def _digits(text: str | None) -> str:
    return re.sub(r"\D", "", str(text or ""))


def match_company(companies: list[dict], name: str, pib: str | None) -> dict:
    """The TIM company of ours: the one with the same PIB; by name only among several with that
    PIB or when we have no PIB. Exactly one must match (never guessed). Raises TimError."""
    wanted_pib = _digits(pib)
    if wanted_pib:
        same = [c for c in companies if _digits(c.get("pib")) == wanted_pib]
        if len(same) == 1:
            return same[0]
        if not same:
            raise TimError(status.HTTP_404_NOT_FOUND,
                           f"Firma sa PIB-om {wanted_pib} nije među firmama koje TIM automatizacija daje ovom ključu.")
        candidates, why = same, f"više firmi ima PIB {wanted_pib}"
    else:
        candidates, why = companies, "firma nema PIB"
    by_name = [c for c in candidates if _plain(c.get("naziv")) == _plain(name)]
    if len(by_name) == 1:
        return by_name[0]
    raise TimError(status.HTTP_409_CONFLICT if by_name else status.HTTP_404_NOT_FOUND,
                   f"Firma „{name}“ nije jednoznačno pronađena u TIM automatizaciji ({why}).")


class TimReportParts(BaseModel):
    synthetic: bool = True
    analytic: bool = False


class TimPartOut(BaseModel):
    part: str
    rows: int
    fetched_at: datetime
    fetched_by: str


class TimFilledOut(BaseModel):
    """Klasa 5 / Klasa 6 written into one PB-1 report (preliminary / final), or why not."""

    report: str
    klasa5: float
    klasa6: float
    filled: bool
    reason: str | None = None
    fields: int = 0  # Ostvareni iznosi fields filled from their konta


class TimReportOut(BaseModel):
    fetched: bool
    parts: TimReportParts
    tim_company: str | None = None
    fetched_parts: list[TimPartOut] = []
    filled: list[TimFilledOut] = []  # after a fetch with the synthetic report
    # The konta whose analytic card is stored (user, 2026-12-13); a new fetch fetches them again.
    analytic_konta: list[str] = []
    analytic_refetched: list[str] = []  # after a fetch: the cards fetched again
    analytic_failed: list[str] = []  # after a fetch: the cards that could not be fetched again


def _company_year(session, year: int, row: int) -> CompanyYear:
    cy = session.scalar(select(CompanyYear).where(CompanyYear.year == year, CompanyYear.source_row == row))
    if cy is None:
        raise TimError(status.HTTP_404_NOT_FOUND, f"U godini {year} nema firme u redu {row}.")
    return cy


def _report_out(session, cy: CompanyYear) -> TimReportOut:
    rows = session.scalars(select(TimReport).where(TimReport.company_year_id == cy.id)).all()
    have = {r.part for r in rows}
    return TimReportOut(
        fetched=bool(rows),
        parts=TimReportParts(synthetic="synthetic" in have, analytic="analytic" in have) if rows else TimReportParts(),
        tim_company=rows[0].tim_company_name if rows else None,
        fetched_parts=[TimPartOut(part=r.part, rows=r.row_count, fetched_at=r.fetched_at, fetched_by=r.fetched_by)
                       for r in sorted(rows, key=lambda r: r.part, reverse=True)],
        analytic_konta=sorted(session.scalars(
            select(TimKontoAnalytic.konto).where(TimKontoAnalytic.company_year_id == cy.id)
        ).all()),
    )


def tim_report_state(year: int, row: int) -> TimReportOut:
    with session_scope() as session:
        return _report_out(session, _company_year(session, year, row))


def fetch_tim_report(year: int, row: int, parts: TimReportParts, user: str) -> TimReportOut:
    """Fetches the chosen parts of the company year's report from TIM and stores them (replacing
    the earlier ones). Nothing is stored unless every chosen part was read. Raises TimError."""
    chosen = [p for p in PARTS if getattr(parts, p)]
    if not chosen:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Izaberite bar jedan izveštaj.")
    url, key = _connection()
    with session_scope() as session:
        cy = _company_year(session, year, row)
        name, pib, cy_id = cy.name, cy.company.pib, cy.id
    company = match_company(_call(url, key, "/firme").get("podaci") or [], name, pib)
    logger.info("TIM report of '%s' (row %d, %s) requested by '%s': %s; TIM company %s",
                name, row, year, user, ", ".join(chosen), company.get("id"))
    fetched = {}
    for part in chosen:
        try:
            fetched[part] = _call(url, key, f"/firme/{company['id']}/kartice/{PARTS[part]}", {"godina": year},
                                  timeout=REPORT_TIMEOUT).get("podaci") or {}
        except TimError as exc:
            raise TimError(exc.status_code, f"{PART_NAMES[part]}: {exc}") from None
    now = datetime.now(timezone.utc)
    with session_scope() as session:
        session.execute(delete(TimReport).where(TimReport.company_year_id == cy_id, TimReport.part.in_(chosen)))
        for part, data in fetched.items():
            session.add(TimReport(
                company_year_id=cy_id, part=part, tim_company_id=str(company.get("id")),
                tim_company_name=str(company.get("naziv") or ""), row_count=int(data.get("redova") or len(data.get("redovi") or [])),
                data=data, fetched_by=user, fetched_at=now,
            ))
        session.flush()
        out = _report_out(session, session.get(CompanyYear, cy_id))
    logger.info("TIM report of '%s' (row %d, %s) stored: %s", name, row, year,
                ", ".join(f"{p.part} {p.rows} rows" for p in out.fetched_parts))
    if "synthetic" in fetched:
        columns, accounts, _ = synthetic_accounts(fetched["synthetic"])
        out.filled = fill_classes(year, row, class_totals(accounts), user, field_values(year, row, columns, accounts, user))
    # The konta whose analytic card was fetched before are fetched again (user, 2026-12-13).
    for konto in out.analytic_konta:
        try:
            _fetch_konto(url, key, str(company.get("id")), cy_id, year, konto, user)
            out.analytic_refetched.append(konto)
        except TimError as exc:
            logger.warning("Analytic card of konto %s (row %d, %s) not fetched again: %s", konto, row, year, exc)
            out.analytic_failed.append(konto)
    return out


# Klasa 5 / Klasa 6 on Poreski bilans (the head fields, PDP and PPDG-1S alike).
CLASS_CELLS = (("C", "klasa5"), ("D", "klasa6"))
CLASS_ROW, CLASS_TAB = 3, "poreski-bilans"


# Lines filled from the synthetic report too (user, 2026-12-13), in Ostvareni iznosi (D): line 4
# Dobici od prodaje imovine = Potražuje of the konta 670x and 672x, line 5 Gubici od prodaje
# imovine = Duguje of the konta 570x and 572x (user, 2026-12-13; PPDG-1S: its lines 3 and 4).
SALE_LINES = ((("670", "672"), "Potražuje", "gains"), (("570", "572"), "Duguje", "losses"))
FIELD_COLUMN = "D"  # Ostvareni iznosi (PDP and PPDG-1S)
SALE_LINE_NUMBERS = {"pdp": {"gains": 4, "losses": 5}, "ppdg": {"gains": 3, "losses": 4}}
PDP_LINE_ROWS = {4: 11, 5: 12}  # Excel rows of PDP lines 4 and 5 (app/pb1_official.py)


def _sale_cells(year: int, row: int) -> dict[str, int]:
    """The rows of the gains / losses lines on the company's Poreski bilans (by its form type)."""
    from app.pb1_ppdg import LINE_ROWS  # noqa: PLC0415

    with session_scope() as session:
        form_type = _company_year(session, year, row).form_type
    numbers = SALE_LINE_NUMBERS["ppdg" if form_type == "ppdg" else "pdp"]
    rows = LINE_ROWS if form_type == "ppdg" else PDP_LINE_ROWS
    return {key: rows[number] for key, number in numbers.items()}


def fill_classes(year: int, row: int, classes: "TimClasses", user: str,
                 fields: dict[int, float] | None = None) -> list[TimFilledOut]:
    """Writes Klasa 5 and Klasa 6 of the synthetic report into the PB-1 head fields (user,
    2026-12-13: populated automatically), in every report of the company year that can be edited:
    the preliminary one until it is done, the final one once created and while not locked. Through
    save_pb1_cell, like a value typed in (a new fetch writes them again)."""
    from app.pb1 import Pb1EditError, save_pb1_cell  # noqa: PLC0415
    from app.pb1_store import FINAL, PRELIMINARY  # noqa: PLC0415

    out = []
    fields = fields or {}
    for report in (PRELIMINARY, FINAL):
        try:
            for column, field in CLASS_CELLS:
                save_pb1_cell(year, row, CLASS_TAB, CLASS_ROW, column, getattr(classes, field), user, report=report,
                              automatic=True)
            # The Ostvareni iznosi fields with konta (field_values), also lines 4 / 5.
            for cell_row, value in fields.items():
                save_pb1_cell(year, row, CLASS_TAB, cell_row, FIELD_COLUMN, value, user, report=report,
                              automatic=True)
        except Pb1EditError as exc:
            out.append(TimFilledOut(report=report, klasa5=classes.klasa5, klasa6=classes.klasa6, filled=False,
                                    reason=str(exc)))
            logger.info("Klasa 5 / 6 of row %d (%s) not written into the %s report: %s", row, year, report, exc)
            continue
        out.append(TimFilledOut(report=report, klasa5=classes.klasa5, klasa6=classes.klasa6, filled=True,
                                fields=len(fields)))
        logger.info("Klasa 5 / 6 and %d Ostvareni iznosi fields of row %d (%s) written into the %s report by '%s':"
                    " %.2f / %.2f (TIM synthetic report)", len(fields), row, year, report, user, classes.klasa5, classes.klasa6)
    return out


@router.get("")
def get_tim_report(year: int, row: int, username: str = Depends(require_user)) -> TimReportOut:
    try:
        return tim_report_state(year, row)
    except TimError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.post("")
def post_tim_report(year: int, row: int, parts: TimReportParts, username: str = Depends(require_user)) -> TimReportOut:
    try:
        return fetch_tim_report(year, row, parts, username)
    except TimError as exc:
        logger.warning("TIM report of row %d (%s) by '%s' not fetched: %s", row, year, username, exc)
        raise HTTPException(exc.status_code, str(exc)) from None


# --- the synthetic report as accounts (preview and the konto picker) ----------------------------


class TimAnalytic(BaseModel):
    code: str
    name: str
    values: dict[str, float | None]


class TimAccount(BaseModel):
    konto: str
    name: str
    sums: dict[str, float | None]  # per amount column: the konto's sum (TIM's footer, else the rows')
    rows: list[TimAnalytic]


class TimAccountsOut(BaseModel):
    tim_company: str
    fetched_at: datetime
    fetched_by: str
    columns: list[str]  # the amount columns, in TIM's order (e.g. Duguje PS, Potražuje PS, Duguje, Potražuje, Saldo)
    accounts: list[TimAccount]
    totals: dict[str, float | None]
    # The report's total balance (user, 2026-12-13): TIM's total Saldo, else total Duguje -
    # Potražuje; None when the report has no totals. Not 0,00: the books don't balance.
    balance: float | None = None
    classes: "TimClasses | None" = None
    # Specification per Aktiva, Kapital, Pasiva, Rashodi, Prihodi (user, 2026-12-13; step 1 page).
    groups: list["TimGroupTotal"] = []
    # Konta whose balance looks wrong (user, 2026-12-13; step 2 page "Provera salda").
    findings: list["TimBalanceFinding"] = []
    # The konta whose analytic card is stored (user, 2026-12-13): konto -> when it was fetched.
    analytic: dict[str, datetime] = {}


class TimGroupTotal(BaseModel):
    key: str
    label: str
    classes: list[str]  # konto classes (first digit)
    konta: int  # how many konta
    sums: dict[str, float]  # per amount column


# The groups of the chart of accounts (user, 2026-12-13): Aktiva classes 0-2, Kapital 3, Pasiva 4
# (Kapital apart, so Pasiva is class 4 only), Rashodi 5, Prihodi 6.
ACCOUNT_GROUPS = (
    ("aktiva", "Aktiva", ("0", "1", "2")),
    ("kapital", "Kapital", ("3",)),
    ("pasiva", "Pasiva", ("4",)),
    ("rashodi", "Rashodi", ("5",)),
    ("prihodi", "Prihodi", ("6",)),
)


def group_totals(accounts: list[TimAccount], columns: list[str]) -> list[TimGroupTotal]:
    out = []
    for key, label, classes in ACCOUNT_GROUPS:
        mine = [a for a in accounts if a.konto.strip()[:1] in classes]
        sums = {c: round(sum(a.sums.get(c) or 0.0 for a in mine), 2) + 0.0 for c in columns}
        out.append(TimGroupTotal(key=key, label=label, classes=list(classes), konta=len(mine), sums=sums))
    return out


class TimBalanceFinding(BaseModel):
    konto: str
    name: str
    saldo: float  # TIM's Saldo (opening balance included): positive = debit, negative = credit
    rule: str
    message: str
    amount: float  # what can be added to the expenses (simulation)


def _saldo(account: TimAccount) -> float | None:
    """The konto's balance: TIM's Saldo (opening balance included; positive = debit), else
    Duguje PS + Duguje - Potražuje PS - Potražuje."""
    if account.sums.get("Saldo") is not None:
        return account.sums["Saldo"]
    parts = [account.sums.get(c) for c in ("Duguje PS", "Duguje", "Potražuje PS", "Potražuje")]
    if all(p is None for p in parts):
        return None
    d_ps, d, p_ps, p = (x or 0.0 for x in parts)
    return d_ps + d - p_ps - p


def balance_findings(accounts: list[TimAccount]) -> list[TimBalanceFinding]:
    """The balance check (user, 2026-12-13): a konto of class 4 (liabilities) with a debit balance
    means that some expenses are probably missing; its balance can be added to the expenses."""
    out = []
    for account in accounts:
        saldo = _saldo(account)
        if saldo is None:
            continue
        saldo = round(saldo, 2) + 0.0
        if account.konto.strip().startswith("4") and saldo > 0:
            out.append(TimBalanceFinding(
                konto=account.konto, name=account.name, saldo=saldo, rule="pasiva-dugovni",
                message="Obaveza sa dugovnim saldom: verovatno nedostaju rashodi.", amount=saldo,
            ))
    return out


class TimClasses(BaseModel):
    """Klasa 5 and Klasa 6 from the synthetic report (user, 2026-12-13): the sums over all konta
    5000-5999 and 6000-6999. Their turnover is used, not their Saldo, so a year already closed to
    class 7 (Saldo 0) gives the same figures as an open one: Klasa 5 = Duguje of class 5
    (expenses), Klasa 6 = Potražuje of class 6 (revenue). result = Klasa 6 - Klasa 5."""

    klasa5: float
    klasa6: float
    result: float
    konta5: int
    konta6: int


def _number(value) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def synthetic_accounts(data: dict) -> tuple[list[str], list[TimAccount], dict[str, float | None]]:
    """The stored synthetic report (TIM's shape: kolone, grupe, redovi, ukupno) as a konto list:
    every konto group with its sums and its analytic rows. The konto groups are the groups of
    kind "konto" (else the top-level ones); a row belongs to the konto group above it."""
    columns = [c["naziv"] for c in data.get("kolone") or [] if c.get("tip") == "iznos"]
    texts = [c["naziv"] for c in data.get("kolone") or [] if c.get("tip") != "iznos"]
    code_column, name_column = (texts + [None, None])[:2]
    groups = {g["id"]: g for g in data.get("grupe") or []}
    konto_ids = [g["id"] for g in groups.values() if (g.get("vrsta") or "").lower() == "konto"] or \
        [g["id"] for g in groups.values() if g.get("nadgrupa") is None]
    konto_set = set(konto_ids)

    def konto_of(group_id):
        seen = set()
        while group_id is not None and group_id not in konto_set and group_id not in seen:
            seen.add(group_id)
            group_id = groups.get(group_id, {}).get("nadgrupa")
        return group_id if group_id in konto_set else None

    rows_of: dict = {g: [] for g in konto_ids}
    for r in data.get("redovi") or []:
        k = konto_of(r.get("grupa"))
        if k is None:
            continue
        values = r.get("vrednosti") or {}
        if not str(values.get(code_column) or "").strip() and not str(values.get(name_column) or "").strip():
            continue  # a konto without analytics: its only row has no code or name (the sums are the konto's)
        rows_of[k].append(TimAnalytic(
            code=str(values.get(code_column) or "") if code_column else "",
            name=str(values.get(name_column) or "") if name_column else "",
            values={c: _number(values.get(c)) for c in columns},
        ))
    if not columns:  # no typed columns: the footers' keys
        columns = list(dict.fromkeys(k for g in konto_ids for k in (groups[g].get("zbir") or {})))
    accounts = []
    for g in konto_ids:
        group, rows = groups[g], rows_of[g]
        footer = group.get("zbir") or {}
        sums = {}
        for c in columns:
            if _number(footer.get(c)) is not None:
                sums[c] = _number(footer.get(c))
            else:
                found = [r.values.get(c) for r in rows if r.values.get(c) is not None]
                sums[c] = round(sum(found), 2) if found else None
        accounts.append(TimAccount(konto=str(group.get("sifra") or ""), name=str(group.get("naziv") or group.get("natpis") or ""),
                                   sums=sums, rows=rows))
    totals = {k: _number(v) for k, v in (data.get("ukupno") or {}).items()}
    return columns, accounts, totals


CLASS_COLUMNS = {"5": "Duguje", "6": "Potražuje"}


def class_totals(accounts: list[TimAccount]) -> TimClasses:
    """Klasa 5 / Klasa 6 of the report (see TimClasses); a konto counts by its first digit."""
    out, counts = {}, {}
    for klasa, column in CLASS_COLUMNS.items():
        mine = [a for a in accounts if a.konto.strip().startswith(klasa)]
        out[klasa] = round(sum(a.sums.get(column) or 0.0 for a in mine), 2) + 0.0
        counts[klasa] = len(mine)
    return TimClasses(klasa5=out["5"], klasa6=out["6"], result=round(out["6"] - out["5"], 2) + 0.0,
                      konta5=counts["5"], konta6=counts["6"])


def total_balance(totals: dict[str, float | None]) -> float | None:
    """The total balance of the report, rounded to 0,01: Saldo, else Duguje - Potražuje."""
    if totals.get("Saldo") is not None:
        return round(totals["Saldo"], 2) + 0.0  # + 0.0: no -0.0
    if totals.get("Duguje") is not None and totals.get("Potražuje") is not None:
        return round(totals["Duguje"] - totals["Potražuje"], 2) + 0.0
    return None


@router.get("/synthetic")
def get_synthetic_accounts(year: int, row: int, username: str = Depends(require_user)) -> TimAccountsOut:
    with session_scope() as session:
        try:
            cy = _company_year(session, year, row)
        except TimError as exc:
            raise HTTPException(exc.status_code, str(exc)) from None
        report = session.get(TimReport, (cy.id, "synthetic"))
        if report is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Sintetika još nije preuzeta iz TIM automatizacije.")
        columns, accounts, totals = synthetic_accounts(report.data)
        balance = total_balance(totals)
        if balance:
            logger.warning("TIM synthetic report of row %d (%s) doesn't balance: total balance %.2f", row, year, balance)
        logger.info("TIM synthetic accounts of row %d (%s) for '%s': %d konta", row, year, username, len(accounts))
        return TimAccountsOut(tim_company=report.tim_company_name, fetched_at=report.fetched_at,
                              fetched_by=report.fetched_by, columns=columns, accounts=accounts, totals=totals,
                              balance=balance, classes=class_totals(accounts),
                              groups=group_totals(accounts, columns), findings=balance_findings(accounts),
                              analytic=dict(session.execute(
                                  select(TimKontoAnalytic.konto, TimKontoAnalytic.fetched_at)
                                  .where(TimKontoAnalytic.company_year_id == cy.id)
                              ).all()))


# --- Konta chosen for a PB-1 field ("Izbor iz konta") ------------------------------------------
# User (2026-12-13): a field of Ostvareni iznosi opens the synthetic report with a checkbox per
# konto; the field has default konta (the konto numbers written in its Konto column, and 670x, 672x / 570x, 572x
# for the lines of gains / losses from the sale of assets), the user can check or uncheck others,
# and that choice is kept per company (pb1_konto_choice) until reset to the defaults.


# "auto" (user, 2026-12-13): every expense konto (class 5) counts its Duguje, every revenue konto
# (class 6) its Potražuje, any other konto its Saldo.
AUTO_COLUMN = "auto"


class KontoChoiceIn(BaseModel):
    konta: list[str]
    amount_column: str
    absolute: bool = False  # write the sum without its sign
    entries: dict[str, list[str]] = {}  # konto -> the analytic entries picked (only some of them)


class KontoChoiceOut(BaseModel):
    konta: list[str]  # the konta checked (the defaults when nothing is stored)
    amount_column: str  # the TIM amount column summed
    # The sum is written without its sign (user, 2026-12-13: e.g. -500.000,00 as 500.000,00, the
    # form's formula already subtracts the line).
    absolute: bool = False
    # Konta of which only some analytic entries are summed (user, 2026-12-14): konto -> entry ids.
    entries: dict[str, list[str]] = {}
    default: bool  # nothing stored: the defaults
    default_konta: list[str]
    default_column: str
    prefixes: list[str]  # the konto numbers the defaults come from
    # The tab the popup opens on: "rashodi" in III Uskladjivanje rashoda, "prihodi" in IV
    # Uskladjivanje prihoda (user, 2026-12-13), else "svi".
    default_group: str = "svi"
    updated_by: str | None = None
    updated_at: datetime | None = None


def _field_defaults(year: int, row: int, cell_row: int, columns: list[str],
                    accounts: list[TimAccount], user: str) -> tuple[list[str], str, list[str], str]:
    """The field's default konta, amount column, the konto numbers they come from and its tab."""
    from app.pb1 import build_pb1_table, load_pb1_form  # noqa: PLC0415

    table = build_pb1_table(load_pb1_form(year, row, CLASS_TAB, user, report="preliminary"))
    return _line_defaults(table, cell_row, _sale_cells(year, row), columns, accounts)


def _line_defaults(table, cell_row: int, sale_rows: dict[str, int], columns: list[str],
                   accounts: list[TimAccount]) -> tuple[list[str], str, list[str], str]:
    """_field_defaults for one line of an already built Poreski bilans table."""
    line = next((r for r in table.rows if r.row == cell_row), None)
    # The section the line is in: expenses or revenue (only one of the two named).
    heading = ""
    for r in table.rows:
        if r.row >= cell_row:
            break
        if r.shaded and r.cells.get("B") is not None:
            heading = _plain(str(r.cells["B"].value or ""))
    group = "svi"
    if ("RASHOD" in heading) != ("PRIHOD" in heading):
        group = "rashodi" if "RASHOD" in heading else "prihodi"
    konto_text = str((line.cells.get("G").value if line and line.cells.get("G") else None) or "")
    prefixes = re.findall(r"\d+", konto_text)
    column = None
    for sale_prefixes, sale_column, key in SALE_LINES:
        if sale_rows[key] == cell_row:
            prefixes, column = [*sale_prefixes, *[p for p in prefixes if p not in sale_prefixes]], sale_column
    if column is None:
        # A credit balance written in the Konto column: Potražuje; otherwise expenses by Duguje,
        # revenue by Potražuje, the rest by Saldo (AUTO_COLUMN; user, 2026-12-13).
        column = "Potražuje" if "POTRA" in _plain(konto_text) else AUTO_COLUMN
    if column != AUTO_COLUMN and column not in columns:
        column = AUTO_COLUMN
    konta = [a.konto for a in accounts if any(a.konto.strip().startswith(p) for p in prefixes)]
    return konta, column, prefixes, group


def column_for(konto: str, amount_column: str) -> str:
    """The amount column a konto counts (AUTO_COLUMN: class 5 Duguje, class 6 Potražuje, others Saldo)."""
    if amount_column != AUTO_COLUMN:
        return amount_column
    k = konto.strip()
    return "Duguje" if k.startswith("5") else "Potražuje" if k.startswith("6") else "Saldo"


def konto_sum(accounts: list[TimAccount], konta: list[str], amount_column: str,
              entries: dict[str, list[str]] | None = None,
              cards: dict[str, list[tuple[str, dict]]] | None = None) -> float:
    """The sum of the konta in the amount column, plus the analytic entries picked of the konta in
    `entries` (from their stored cards, `cards`; a konto whose card isn't stored adds nothing),
    rounded to 0,01; as the picker shows it."""
    wanted = set(konta)
    total = 0.0
    for a in accounts:
        if a.konto in wanted:
            total += a.sums.get(column_for(a.konto, amount_column)) or 0.0
    for konto, ids in (entries or {}).items():
        picked = set(ids)
        column = column_for(konto, amount_column)
        total += sum(entry_amount(values, column) for eid, values in (cards or {}).get(konto, []) if eid in picked)
    return round(total, 2) + 0.0


def field_values(year: int, row: int, columns: list[str], accounts: list[TimAccount], user: str) -> dict[int, float]:
    """The Ostvareni iznosi fields filled from the synthetic report (user, 2026-12-13: populated by
    default once the report is there): every field of the column that can be typed into (not a
    formula) and has konta, the company's kept choice or else its default konta; its value = their
    sum as in "Izbor iz konta". A field without konta is left alone. Row -> value."""
    from app.pb1 import build_pb1_table, load_pb1_form  # noqa: PLC0415

    table = build_pb1_table(load_pb1_form(year, row, CLASS_TAB, user, report="preliminary"))
    sale_rows = _sale_cells(year, row)
    with session_scope() as session:
        cy = _company_year(session, year, row)
        stored = {
            c.row: (list(c.konta), c.amount_column, c.absolute, dict(c.entries or {}))
            for c in session.scalars(select(Pb1KontoChoice).where(
                Pb1KontoChoice.company_id == cy.company_id, Pb1KontoChoice.tab == CLASS_TAB,
                Pb1KontoChoice.col == FIELD_COLUMN,
            ))
        }
        cards = stored_cards(session, cy.id) if any(v[3] for v in stored.values()) else {}
    # The depreciation lines come from Predzaključne radnje once they have a value there (user, 2026-12-20).
    from app.pb1_depreciation import wanted_values  # noqa: PLC0415

    depreciation = wanted_values(year, row)
    out: dict[int, float] = {}
    for line in table.rows:
        cell = line.cells.get(FIELD_COLUMN)
        if cell is None or not cell.amount or cell.formula or line.row in depreciation:
            continue
        absolute, entries = False, {}
        if line.row in stored:
            konta, column, absolute, entries = stored[line.row]
        else:
            konta, column, prefixes, _ = _line_defaults(table, line.row, sale_rows, columns, accounts)
            if not prefixes:
                continue
        total = konto_sum(accounts, konta, column, entries, cards)
        out[line.row] = abs(total) if absolute else total
    return out


def _choice_context(session, year: int, row: int):
    cy = _company_year(session, year, row)
    report = session.get(TimReport, (cy.id, "synthetic"))
    if report is None:
        raise TimError(status.HTTP_404_NOT_FOUND, "Sintetika još nije preuzeta iz TIM automatizacije.")
    columns, accounts, _ = synthetic_accounts(report.data)
    return cy, columns, accounts


def konto_choice(year: int, row: int, tab: str, cell_row: int, column: str, user: str) -> KontoChoiceOut:
    with session_scope() as session:
        cy, columns, accounts = _choice_context(session, year, row)
        stored = session.get(Pb1KontoChoice, (cy.company_id, tab, cell_row, column))
        stored_out = (
            (list(stored.konta), stored.amount_column, stored.absolute, dict(stored.entries or {}),
             stored.updated_by, stored.updated_at)
            if stored else None
        )
    konta, amount_column, prefixes, group = _field_defaults(year, row, cell_row, columns, accounts, user)
    out = KontoChoiceOut(konta=konta, amount_column=amount_column, default=True, default_konta=konta,
                         default_column=amount_column, prefixes=prefixes, default_group=group)
    if stored_out:
        out.konta, out.amount_column, out.absolute, out.entries, out.updated_by, out.updated_at = stored_out
        out.default = False
    return out


def _check_choice(tab: str, column: str) -> None:
    if tab != CLASS_TAB or not re.fullmatch(r"[A-Z]{1,2}", column):
        raise TimError(422, "Konta se biraju samo za polja Poreskog bilansa.")


@router.get("/konto-choice/{tab}/{cell_row}/{column}")
def get_konto_choice(year: int, row: int, tab: str, cell_row: int, column: str,
                     username: str = Depends(require_user)) -> KontoChoiceOut:
    try:
        _check_choice(tab, column)
        return konto_choice(year, row, tab, cell_row, column, username)
    except TimError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.put("/konto-choice/{tab}/{cell_row}/{column}")
def put_konto_choice(year: int, row: int, tab: str, cell_row: int, column: str, choice: KontoChoiceIn,
                     username: str = Depends(require_user)) -> KontoChoiceOut:
    try:
        _check_choice(tab, column)
        with session_scope() as session:
            cy, columns, _ = _choice_context(session, year, row)
            if choice.amount_column != AUTO_COLUMN and choice.amount_column not in columns:
                raise TimError(422, f"Kolona „{choice.amount_column}” nije kolona iznosa sintetike.")
            # A konto with picked entries is summed by them only, never also as a whole.
            entries = {k.strip(): list(dict.fromkeys(ids)) for k, ids in choice.entries.items() if k.strip() and ids}
            konta = list(dict.fromkeys(k.strip() for k in choice.konta if k.strip() and k.strip() not in entries))
            stored = session.get(Pb1KontoChoice, (cy.company_id, tab, cell_row, column))
            if stored is None:
                stored = Pb1KontoChoice(company_id=cy.company_id, tab=tab, row=cell_row, col=column)
                session.add(stored)
            stored.konta, stored.amount_column, stored.absolute = konta, choice.amount_column, choice.absolute
            stored.entries = entries
            stored.updated_by, stored.updated_at = username, datetime.now(timezone.utc)
        logger.info("Konto choice of %s%d (row %d, %s) by '%s': %d konta, entries of %d konta, %s",
                    column, cell_row, row, year, username, len(konta), len(entries), choice.amount_column)
        return konto_choice(year, row, tab, cell_row, column, username)
    except TimError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.delete("/konto-choice/{tab}/{cell_row}/{column}")
def delete_konto_choice(year: int, row: int, tab: str, cell_row: int, column: str,
                        username: str = Depends(require_user)) -> KontoChoiceOut:
    """Back to the field's defaults."""
    try:
        _check_choice(tab, column)
        with session_scope() as session:
            cy = _company_year(session, year, row)
            session.execute(delete(Pb1KontoChoice).where(
                Pb1KontoChoice.company_id == cy.company_id, Pb1KontoChoice.tab == tab,
                Pb1KontoChoice.row == cell_row, Pb1KontoChoice.col == column,
            ))
        logger.info("Konto choice of %s%d (row %d, %s) reset to the defaults by '%s'", column, cell_row, row, year, username)
        return konto_choice(year, row, tab, cell_row, column, username)
    except TimError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


# --- filling what is still empty (user, 2026-12-13) ----------------------------------------------


class TimFillMissingOut(BaseModel):
    written: int = 0  # how many fields were written (all reports)
    reports: list[str] = []  # the reports that got something


def fill_missing(year: int, row: int, user: str) -> TimFillMissingOut:
    """Fills from the stored synthetic report every field it fills on a fetch (Klasa 5 / 6 and the
    Ostvareni iznosi fields with konta) that is still empty, in each report that can be edited
    (user, 2026-12-13: values were missing for reports fetched before the automatic fill, or after
    a type change). Run when the form is opened. A field that holds a value (typed, also 0) is never
    touched; a konto sum of 0 writes nothing. The two depreciation lines (app/pb1_depreciation.py) are
    the exception: not typed into, so written whenever they differ from Predzaključne radnje. Also
    while Predzaključne radnje are open (the form is read-only for people then)."""
    from app.pb1 import Pb1EditError, build_pb1_table, load_pb1_form, save_pb1_cell  # noqa: PLC0415
    from app.pb1_store import FINAL, PRELIMINARY  # noqa: PLC0415

    with session_scope() as session:
        cy = _company_year(session, year, row)
        stored = session.get(TimReport, (cy.id, "synthetic"))
        if stored is None:
            return TimFillMissingOut()
        columns, accounts, _ = synthetic_accounts(stored.data)
    classes = class_totals(accounts)
    wanted: dict[tuple[int, str], float] = {
        (CLASS_ROW, column): getattr(classes, field) for column, field in CLASS_CELLS
    }
    for cell_row, value in field_values(year, row, columns, accounts, user).items():
        wanted[(cell_row, FIELD_COLUMN)] = value
    from app.pb1_depreciation import wanted_values  # noqa: PLC0415

    # The two depreciation lines (user, 2026-12-20): not typed into, so brought up to date whenever they differ.
    current_values = {(cell_row, FIELD_COLUMN): value for cell_row, value in wanted_values(year, row).items()}
    wanted.update(current_values)
    out = TimFillMissingOut()
    for report in (PRELIMINARY, FINAL):
        try:
            form = load_pb1_form(year, row, CLASS_TAB, user, report=report)
        except Pb1EditError:
            continue
        if form.report != report or form.report_locked:
            continue  # the final report doesn't exist yet / a report marked as done
        table = build_pb1_table(form)
        current = {
            (line.row, column): cell
            for line in [*table.rows, *(table.head or [])]
            for column, cell in line.cells.items()
        }
        written = 0
        for (cell_row, column), value in wanted.items():
            cell = current.get((cell_row, column))
            # `editable` is False while Predzaključne radnje are open (read-only for people): the kind decides then.
            if (cell_row, column) in current_values:
                if cell is None or cell.formula or (isinstance(cell.value, (int, float))
                                                    and round(cell.value - value, 2) == 0):
                    continue
            elif cell is None or not (cell.editable or form.locked) or cell.formula or cell.value is not None \
                    or not round(value or 0.0, 2):
                continue
            try:
                save_pb1_cell(year, row, CLASS_TAB, cell_row, column, value, user, report=report, automatic=True)
            except Pb1EditError as exc:
                logger.info("Empty field %s%d of row %d (%s, %s) not filled: %s", column, cell_row, row, year, report, exc)
                continue
            written += 1
        if written:
            out.written += written
            out.reports.append(report)
            logger.info("%d empty fields of row %d (%s) filled from the TIM synthetic report into the %s report by '%s'",
                        written, row, year, report, user)
    return out


@router.post("/fill-missing")
def post_fill_missing(year: int, row: int, username: str = Depends(require_user)) -> TimFillMissingOut:
    try:
        return fill_missing(year, row, username)
    except TimError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


# --- the analytic card of one konto (user, 2026-12-13) --------------------------------------------


class TimAnalyticColumn(BaseModel):
    name: str
    kind: str  # "iznos" / "datum" / "tekst" (TIM's types)


class TimAnalyticGroup(BaseModel):
    """An analytic of the konto (komitent, magacin, tekući račun …) as TIM groups the entries."""
    key: str  # the rows' ANALYTIC_KEY value
    kind: str  # TIM's "vrsta": komitent, magacin, tekuci racun; "" = without analytic
    code: str
    name: str
    count: int


ANALYTIC_KEY = "_analitika"  # in every row: the key of its analytic (user, 2026-12-14)
ENTRY_KEY = "_id"  # in every row: the entry's id (entry_id), for picking single entries
OPENING_ORDER = re.compile(r"PS\d", re.IGNORECASE)  # the opening order: its amounts are the PS columns


def card_entries(data: dict) -> list[tuple[str, dict]]:
    """The entries of a stored analytic card as (id, values). The id is made of the entry's own
    values (Nalog, Dokument, Datum, Duguje, Potražuje; "#2" … for a repeat), so it stays the same
    when the card is fetched again (user, 2026-12-14: entries picked in "Izbor iz konta")."""
    seen: dict[str, int] = {}
    out = []
    for r in data.get("redovi") or []:
        values = r.get("vrednosti") or {}
        base = "|".join(str(values.get(n) if values.get(n) is not None else "") for n in
                        ("Nalog", "Dokument", "Datum", "Duguje", "Potražuje"))
        seen[base] = seen.get(base, 0) + 1
        out.append((base if seen[base] == 1 else f"{base}#{seen[base]}", values))
    return out


def entry_amount(values: dict, column: str) -> float:
    """What an entry adds to a column of the synthetic report: the opening order's (Nalog PS…)
    Duguje / Potražuje to Duguje PS / Potražuje PS, the others' to Duguje / Potražuje; Saldo =
    Duguje - Potražuje (checked 2026-12-14: the entries of every stored card add up to the
    synthetic sums of their konto)."""
    debit = values.get("Duguje")
    credit = values.get("Potražuje")
    debit = float(debit) if isinstance(debit, (int, float)) else 0.0
    credit = float(credit) if isinstance(credit, (int, float)) else 0.0
    opening = bool(OPENING_ORDER.match(str(values.get("Nalog") or "").strip()))
    if column == "Saldo":
        return debit - credit
    return {
        "Duguje": 0.0 if opening else debit,
        "Potražuje": 0.0 if opening else credit,
        "Duguje PS": debit if opening else 0.0,
        "Potražuje PS": credit if opening else 0.0,
    }.get(column, 0.0)


def stored_cards(session, cy_id: int) -> dict[str, list[tuple[str, dict]]]:
    """The company year's stored analytic cards: konto -> entries."""
    return {c.konto: card_entries(c.data or {})
            for c in session.scalars(select(TimKontoAnalytic).where(TimKontoAnalytic.company_year_id == cy_id))}


class TimKontoAnalyticOut(BaseModel):
    konto: str
    fetched_at: datetime
    fetched_by: str
    columns: list[TimAnalyticColumn]
    rows: list[dict[str, float | str | None]]  # every entry: column name -> value (+ ANALYTIC_KEY)
    totals: dict[str, float | None]
    analytics: list[TimAnalyticGroup] = []  # in TIM's order; empty when the konto has none


def _check_konto(konto: str) -> str:
    konto = konto.strip()
    if not konto.isdigit() or len(konto) > 20:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Konto mora da sadrži samo cifre.")
    return konto


def _fetch_konto(url: str, key: str, tim_company_id: str, cy_id: int, year: int, konto: str, user: str) -> None:
    """Fetches the konto's analytic card from TIM (konto = <konto>) and stores it (replacing it)."""
    data = _call(url, key, f"/firme/{tim_company_id}/kartice/analitika", {"godina": year, "konto": konto},
                 timeout=REPORT_TIMEOUT).get("podaci") or {}
    with session_scope() as session:
        stored = session.get(TimKontoAnalytic, (cy_id, konto)) or TimKontoAnalytic(company_year_id=cy_id, konto=konto)
        stored.data = data
        stored.row_count = int(data.get("redova") or len(data.get("redovi") or []))
        stored.fetched_by = user
        stored.fetched_at = datetime.now(timezone.utc)
        session.add(stored)
        from app.task_auto import sync_tasks  # here: task_auto reads the cards through app.tim_assets

        sync_tasks(session, session.get(CompanyYear, cy_id), user)
    logger.info("Analytic card of konto %s (company year %d, %s) fetched by '%s': %d entries",
                konto, cy_id, year, user, int(data.get("redova") or len(data.get("redovi") or [])))


def _analytic_out(stored: TimKontoAnalytic) -> TimKontoAnalyticOut:
    data = stored.data or {}
    columns = [TimAnalyticColumn(name=str(c.get("naziv") or ""), kind=str(c.get("tip") or "tekst"))
               for c in data.get("kolone") or [] if c.get("vidljiva", True)]
    names = [c.name for c in columns]
    # The analytic of an entry (komitent, magacin …): its nearest group under the konto, as TIM
    # groups them; the page groups the entries by it and lets the user pick one (user, 2026-12-14).
    groups = {g.get("id"): g for g in data.get("grupe") or []}

    def analytic_of(group_id):
        group = groups.get(group_id)
        while group is not None:
            if (group.get("vrsta") or "") != "konto":
                return group
            group = groups.get(group.get("nadgrupa"))
        return None

    rows, counts, order = [], {}, []
    ids = [eid for eid, _ in card_entries(data)]
    for index, r in enumerate(data.get("redovi") or []):
        group = analytic_of(r.get("grupa"))
        key = str(group.get("id")) if group is not None else None
        if key is not None and key not in counts:
            counts[key] = 0
            order.append(group)
        if key is not None:
            counts[key] += 1
        rows.append({ANALYTIC_KEY: key, ENTRY_KEY: ids[index],
                     **{n: (r.get("vrednosti") or {}).get(n) for n in names}})
    analytics = [
        TimAnalyticGroup(key=str(g.get("id")), kind=str(g.get("vrsta") or ""), code=str(g.get("sifra") or ""),
                         name=str(g.get("naziv") or ""), count=counts[str(g.get("id"))])
        for g in order
    ]
    if not any(a.kind for a in analytics):
        analytics = []  # entries without analytic only: nothing to group by
    totals = {k: _number(v) for k, v in (data.get("ukupno") or {}).items()}
    return TimKontoAnalyticOut(konto=stored.konto, fetched_at=stored.fetched_at, fetched_by=stored.fetched_by,
                               columns=columns, rows=rows, totals=totals, analytics=analytics)


def konto_analytic(year: int, row: int, konto: str) -> TimKontoAnalyticOut:
    konto = _check_konto(konto)
    with session_scope() as session:
        cy = _company_year(session, year, row)
        stored = session.get(TimKontoAnalytic, (cy.id, konto))
        if stored is None:
            raise TimError(status.HTTP_404_NOT_FOUND, f"Analitika konta {konto} još nije preuzeta.")
        return _analytic_out(stored)


def fetch_konto_analytic(year: int, row: int, konto: str, user: str) -> TimKontoAnalyticOut:
    """Fetches the konto's analytic card from TIM (a request of its own) and stores it."""
    konto = _check_konto(konto)
    url, key = _connection()
    with session_scope() as session:
        cy = _company_year(session, year, row)
        cy_id, name, pib = cy.id, cy.name, cy.company.pib
        report = session.scalar(select(TimReport).where(TimReport.company_year_id == cy.id))
        tim_company_id = report.tim_company_id if report is not None else None
    if not tim_company_id:
        tim_company_id = str(match_company(_call(url, key, "/firme").get("podaci") or [], name, pib).get("id"))
    _fetch_konto(url, key, tim_company_id, cy_id, year, konto, user)
    return konto_analytic(year, row, konto)


@router.get("/analytic/{konto}")
def get_konto_analytic(year: int, row: int, konto: str, username: str = Depends(require_user)) -> TimKontoAnalyticOut:
    try:
        return konto_analytic(year, row, konto)
    except TimError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.post("/analytic/{konto}")
def post_konto_analytic(year: int, row: int, konto: str, username: str = Depends(require_user)) -> TimKontoAnalyticOut:
    try:
        return fetch_konto_analytic(year, row, konto, username)
    except TimError as exc:
        logger.warning("Analytic card of konto %s (row %d, %s) by '%s' not fetched: %s", konto, row, year, username, exc)
        raise HTTPException(exc.status_code, str(exc)) from None


# --- a financial order (nalog), shown when the mouse is over it in the analytic card -------------
# TIM's GET /firme/{id}/nalozi?nalog=<number>&godina=<year> (scope nalozi:citanje; routes_nalozi.py)
# reads the order from TiM ERP at the moment of the request; `maks_starost` lets TIM answer from
# its own cache of the same question (up to an hour). Nothing is stored here (user, 2026-12-14).

NALOG_MAX_AGE = 3600  # s: TIM's limit
NALOG_PATTERN = re.compile(r"[A-Za-zČĆŽŠĐčćžšđ]*\s*\d+")


class TimOrderItem(BaseModel):
    konto: str
    analitika: str | None = None
    analiticka_sifra: str | None = None
    duguje: float = 0.0
    potrazuje: float = 0.0


class TimOrder(BaseModel):
    nalog: str
    vrsta: str | None = None
    podvrsta: str | None = None
    datum: str | None = None
    dokument: str | None = None
    opis: str | None = None
    status: str | None = None
    duguje: float = 0.0
    potrazuje: float = 0.0
    saldo: float = 0.0
    veze: list[str] = []
    kreirao: str | None = None
    izmenio: str | None = None
    stavke: list[TimOrderItem] = []


class TimOrdersOut(BaseModel):
    nalog: str
    orders: list[TimOrder]
    fetched_at: str | None = None


def fetch_order(year: int, row: int, nalog: str) -> TimOrdersOut:
    nalog = nalog.strip()
    if not NALOG_PATTERN.fullmatch(nalog):
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Broj naloga: slova vrste i broj, npr. PIED00069.")
    url, key = _connection()
    with session_scope() as session:
        cy = _company_year(session, year, row)
        name, pib = cy.name, cy.company.pib
        report = session.scalar(select(TimReport).where(TimReport.company_year_id == cy.id))
        tim_company_id = report.tim_company_id if report is not None else None
    if not tim_company_id:
        tim_company_id = str(match_company(_call(url, key, "/firme").get("podaci") or [], name, pib).get("id"))
    answer = _call(url, key, f"/firme/{tim_company_id}/nalozi",
                   {"nalog": nalog, "godina": year, "maks_starost": NALOG_MAX_AGE}, timeout=REPORT_TIMEOUT)
    orders = [TimOrder.model_validate(o) for o in answer.get("podaci") or []]
    logger.debug("Order %s of row %d, %s: %d found (cached by TIM: %s)", nalog, row, year, len(orders), answer.get("iz_kesa"))
    return TimOrdersOut(nalog=nalog, orders=orders, fetched_at=answer.get("preuzeto"))


@router.get("/nalog/{nalog}")
def get_order(year: int, row: int, nalog: str, username: str = Depends(require_user)) -> TimOrdersOut:
    try:
        return fetch_order(year, row, nalog)
    except TimError as exc:
        logger.warning("Order %s (row %d, %s) for '%s' not read: %s", nalog, row, year, username, exc)
        raise HTTPException(exc.status_code, str(exc)) from None
