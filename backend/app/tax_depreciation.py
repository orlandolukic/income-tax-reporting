"""Predzaključne radnje › Osnovna sredstva › Poreska amortizacija and Zaključak (user, 2026-12-20): the
tax depreciation of a company year from TiM ERP (Finansije > "Obračuni poreske amortizacije"), read
through TIM automatizacija and stored (`tim_tax_depreciation`, replaced by a new read), the total
recognized for tax (OA-1 + OA + POA), its comparison with the book depreciation, and the three forms as
PDF files (app/tax_forms_pdf.py).

TIM API 1.7.0 (tim-automation `public_api/routes_poreska.py`, scope `amortizacija:poreska`):
- `GET /firme/{id}/poreska-amortizacija?godina=` -> `podaci.obracuni` (normally one, [] = none):
  {godina, amortizacija_grupe_1, amortizacija_grupa_2_do_5, amortizacija_novo, ukupno,
  zbir_stavki_slaze, stavke: {grupa_1: [{naziv, amortizacija, ispravka_vrednosti,
  neotpisana_vrednost}], grupe_2_do_5: [{grupa, amortizacija, neotpisana_vrednost}], novo: [{naziv,
  nabavna_vrednost_na_kraju, broj_dana, procenat, poreska_amortizacija, knjigovodstvena_amortizacija,
  priznato, priznato_akumulirano, neotpisana_vrednost}]}};
- `POST` the same (no body): makes the year's calculation; one that has items is returned unchanged, so
  a wrong one can be made again only after it is deleted in TiM ERP.

The forms OA and OA-1 have columns TiM ERP's page doesn't show. They follow from the ones it does:
- OA-1: purchase = correction + net at the end; the correction at the start = at the end - depreciation;
  months = depreciation / (purchase x 2,5 % / 12), left empty when that is no whole number;
- OA: the balance depreciated = net at the end + depreciation; the opening balance = the group's net at
  the end of the year before (read from TiM ERP too, empty when unknown); the difference of the two =
  acquired or disposed."""

from datetime import date, datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from app.auth import require_user
from app.db import session_scope
from app.gpdg import _pdf_response
from app.logging_config import get_logger
from app.models import TimAmortization, TimFixedAssets, TimTaxDepreciation
from app.task_auto import book_state, sync_tasks
from app.tax_forms_pdf import build_tax_form_pdf
from app.tim import REPORT_TIMEOUT, TimError, _call, _company_year
from app.tim_amortization import _output as book_output
from app.tim_assets import program_values
from app.tim_closing import _tim_company

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/tax-depreciation", tags=["tax depreciation"])

TIM_PATH = "/firme/{company}/poreska-amortizacija"
GROUP_ONE_RATE = 2.5
GROUP_RATES = {"II": 10.0, "III": 15.0, "IV": 20.0, "V": 30.0}
GROUP_NUMBERS = {"2": "II", "3": "III", "4": "IV", "5": "V"}
# The line of the Poreski bilans: depreciation in the financial statements (the next one: for tax).
BOOK_LINE = {"pdp": 20, "ppdg": 21}


class GroupOneAsset(BaseModel):
    """Group I, real estate (form OA-1): one line per asset, straight-line."""
    name: str
    purchase: float
    correction_start: float
    net_start: float
    months: int | None  # None: can't be told from the amounts
    rate: float
    depreciation: float
    correction_end: float
    net_end: float
    code: str | None = None  # the asset in the register (Pregled sredstava), linked by name; see _link
    candidates: list[str] = []  # without a code: the register's assets the name fits (several, or none)


class TaxGroup(BaseModel):
    """Groups II to V (form OA): one line per group, depreciated on the group's balance."""
    group: Literal["II", "III", "IV", "V"]
    opening: float | None  # None: the year before isn't known (then acquired and disposed neither)
    acquired: float | None
    disposed: float | None
    net: float
    rate: float
    depreciation: float
    net_end: float


class NewAsset(BaseModel):
    """Assets acquired from 1 January 2019 (form POA), "Amortizacija (novo)"."""
    name: str
    purchase: float
    days: int
    rate: float
    tax: float
    book: float
    recognized: float  # the smaller of the two
    not_recognized: float  # of the book depreciation; above 0 where it is larger than the tax one
    recognized_total: float
    net_end: float
    code: str | None = None  # as GroupOneAsset
    candidates: list[str] = []


class Totals(BaseModel):
    oa1: float
    oa: float
    poa_assets: float  # line 1 of POA
    poa: float  # line 3: with the difference
    total: float  # recognized for tax: OA-1 + OA + POA


class BookFacts(BaseModel):
    """The stored book depreciation calculations (app/tim_amortization.py)."""
    stored: bool
    total: float = 0.0
    until: str | None = None  # ISO: depreciated up to this day
    unbooked: int = 0


class ComparisonRow(BaseModel):
    key: Literal["old", "new", "total"]  # groups I to V | acquired from 2019 | both
    book: float
    tax: float  # as TiM ERP calculated it
    recognized: float
    difference: float  # book - recognized: above 0 raises the tax base


class Outdated(BaseModel):
    """An asset whose book depreciation changed after the tax calculation was made."""
    name: str
    code: str | None = None
    used: float  # in the tax calculation
    book: float  # in the book calculations now


class TaxDepreciationOut(BaseModel):
    stored: bool  # read from TiM ERP at least once
    made: bool = False  # the year has a calculation
    warnings: list[str] = []
    fetched_by: str | None = None
    fetched_at: datetime | None = None
    seat: str | None = None  # Sedište and Opština of the forms' heading: not known
    municipality: str | None = None
    group_one: list[GroupOneAsset] = []
    groups: list[TaxGroup] = []
    new_assets: list[NewAsset] = []
    net_difference: float = 0.0  # line 2 of POA (čl. 3. st. 7. of the rulebook): TIM gives none
    sums: dict[str, dict[str, float | None]] = {}  # per table, the sum of every amount column
    totals: Totals | None = None
    book: BookFacts
    comparison: list[ComparisonRow] = []  # with both calculations there
    outdated: list[Outdated] = []
    book_line: int
    note: str | None = None  # what making the calculation did
    has_register: bool = False  # the fixed assets register is stored, so the assets could be linked to it


def _sums(rows: list, columns: str) -> dict[str, float | None]:
    out = {}
    for column in columns.split():
        values = [getattr(r, column) for r in rows]
        out[column] = None if None in values else round(sum(values), 2)
    return out


def _months(purchase: float, depreciation: float) -> int | None:
    month = purchase * GROUP_ONE_RATE / 1200
    months = round(depreciation / month) if month > 0 else 0
    return months if 0 <= months <= 12 and abs(month * months - depreciation) < 1 else None


def _group_one(item: dict) -> GroupOneAsset:
    depreciation, correction, net = (float(item.get(k) or 0.0) for k in
                                     ("amortizacija", "ispravka_vrednosti", "neotpisana_vrednost"))
    purchase = round(correction + net, 2)
    return GroupOneAsset(
        name=str(item.get("naziv") or ""), purchase=purchase, correction_start=round(correction - depreciation, 2),
        net_start=round(net + depreciation, 2), months=_months(purchase, depreciation), rate=GROUP_ONE_RATE,
        depreciation=depreciation, correction_end=correction, net_end=net)


def _groups(items: list[dict], previous: dict[str, float] | None) -> list[TaxGroup]:
    found = {GROUP_NUMBERS.get(str(i.get("grupa"))): i for i in items}
    out = []
    for group, rate in GROUP_RATES.items():
        item = found.get(group) or {}
        depreciation, net_end = (float(item.get(k) or 0.0) for k in ("amortizacija", "neotpisana_vrednost"))
        net = round(net_end + depreciation, 2)
        # Nothing in the group and nothing known of the year before: an empty group, not an unknown one.
        opening = previous.get(group, 0.0) if previous is not None else None if net else 0.0
        change = None if opening is None else round(net - opening, 2)
        out.append(TaxGroup(
            group=group, opening=opening, acquired=None if change is None else max(change, 0.0),
            disposed=None if change is None else max(0.0 - change, 0.0), net=net, rate=rate, depreciation=depreciation,
            net_end=net_end))
    return out


def _new_asset(item: dict) -> NewAsset:
    def value(key: str) -> float:
        return float(item.get(key) or 0.0)

    book, recognized = value("knjigovodstvena_amortizacija"), value("priznato")
    return NewAsset(
        name=str(item.get("naziv") or ""), purchase=value("nabavna_vrednost_na_kraju"), days=int(value("broj_dana")),
        rate=value("procenat"), tax=value("poreska_amortizacija"), book=book, recognized=recognized,
        not_recognized=max(round(book - recognized, 2), 0.0), recognized_total=value("priznato_akumulirano"),
        net_end=value("neotpisana_vrednost"))


def _name(text: object) -> str:
    return " ".join(str(text or "").split()).casefold()


# TiM ERP's tax depreciation tables cut an asset's name at this many characters.
NAME_CUT = 60


def _fits(tax_name: str, register_name: str) -> bool:
    return register_name == tax_name or (len(tax_name) >= NAME_CUT - 5 and register_name.startswith(tax_name))


def _link(assets: list[GroupOneAsset | NewAsset], register: list[dict], year: int) -> None:
    """Gives every asset of the tax calculation its code in the fixed assets register (user, 2026-12-20).
    TiM ERP's tax tables show only the name (cut at NAME_CUT characters), so the name links them: an
    asset whose name fits one register asset gets its code; several are narrowed by the purchase value at
    the end of the year and by the codes already given. Never guessed: what stays open keeps its
    candidates and no code."""
    end = date(year, 12, 31)
    known = [(str(a.get("sifra") or "").strip(), _name(a.get("naziv")), program_values(a, set(), end)[0])
             for a in register if str(a.get("sifra") or "").strip()]
    options: list[list[str]] = []
    for asset in assets:
        found = [(code, purchase) for code, name, purchase in known if _fits(_name(asset.name), name)]
        same_value = [code for code, purchase in found if abs(purchase - asset.purchase) < 0.01]
        options.append(same_value if len(found) > 1 and same_value else [code for code, _ in found])
    taken: set[str] = set()
    changed = True
    while changed:  # a code given to one asset is no longer a candidate of the others
        changed = False
        for asset, codes in zip(assets, options):
            left = [c for c in codes if c not in taken or c == asset.code]
            if asset.code is None and len(left) == 1:
                asset.code = left[0]
                taken.add(left[0])
                changed = True
    for asset, codes in zip(assets, options):
        if asset.code is None:
            asset.candidates = [c for c in codes if c not in taken]


def _outdated(new_assets: list[NewAsset], book: dict | None) -> list[Outdated]:
    """The assets whose book depreciation isn't the one the tax calculation was made from: by the code
    linked to the register (_link), else by name (a name cut by TiM ERP then never matches)."""
    if not (book or {}).get("obracuni"):
        return []
    now: dict[tuple[str, str], float] = {}
    for calc in book["obracuni"]:
        if str(calc.get("vrsta") or "").strip().casefold() == "amortizacija":
            for item in calc.get("stavke") or []:
                amount = float(item.get("ispravka_vrednosti") or 0)
                for key in (("code", str(item.get("sifra") or "").strip()), ("name", _name(item.get("naziv")))):
                    now[key] = now.get(key, 0.0) + amount
    used: dict[tuple[str, str], list] = {}
    for asset in new_assets:
        key = ("code", asset.code) if asset.code else ("name", _name(asset.name))
        entry = used.setdefault(key, [asset.name, asset.code, 0.0])
        entry[2] += asset.book
    return [Outdated(name=name, code=code, used=round(total, 2), book=round(now.get(key, 0.0), 2))
            for key, (name, code, total) in used.items() if abs(total - now.get(key, 0.0)) >= 0.01]


def _result(year: int, form_type: str, data: dict | None, book_data: dict | None,
            register: list[dict] | None = None) -> TaxDepreciationOut:
    until, unbooked = book_state(book_data)
    book = BookFacts(stored=book_data is not None, until=until, unbooked=unbooked,
                     total=book_output(year, book_data).depreciation_total)
    out = TaxDepreciationOut(stored=data is not None, book=book, book_line=BOOK_LINE.get(form_type, 20))
    calcs = (data or {}).get("obracuni") or []
    if not calcs:
        return out
    if len(calcs) > 1:
        out.warnings.append(f"U TiM ERP-u postoji {len(calcs)} obračuna poreske amortizacije za {year}. Prikazan je prvi; "
                            "ostavite jedan.")
    calc = calcs[0]
    if calc.get("zbir_stavki_slaze") is False:
        out.warnings.append("Stavke obračuna ne daju njegov ukupan iznos (možda nisu sve pročitane). Osvežite iz TiM ERP-a.")
    items = calc.get("stavke") or {}
    out.made = True
    out.group_one = [_group_one(i) for i in items.get("grupa_1") or []]
    out.groups = _groups(items.get("grupe_2_do_5") or [], data.get("prethodna"))
    out.new_assets = [_new_asset(i) for i in items.get("novo") or []]
    if register is not None:
        out.has_register = True
        _link([*out.group_one, *out.new_assets], register, year)
    if any(g.opening is None for g in out.groups):
        why = f": {data['prethodna_greska'].rstrip('.')}." if data.get("prethodna_greska") else "."
        out.warnings.append(f"Početni saldo grupa nije poznat, jer obračun za {year - 1}. nije pročitan{why}"
                            " Na obrascu OA te kolone ostaju prazne.")
    out.sums = {
        "group_one": _sums(out.group_one, "purchase correction_start net_start depreciation correction_end net_end"),
        "groups": _sums(out.groups, "opening acquired disposed net depreciation net_end"),
        "new_assets": _sums(out.new_assets, "purchase tax book recognized not_recognized recognized_total net_end"),
    }
    oa1, oa = out.sums["group_one"]["depreciation"], out.sums["groups"]["depreciation"]
    new = out.sums["new_assets"]
    poa = round(new["recognized"] + out.net_difference, 2)
    out.totals = Totals(oa1=oa1, oa=oa, poa_assets=new["recognized"], poa=poa, total=round(oa1 + oa + poa, 2))
    out.outdated = _outdated(out.new_assets, book_data)
    if (book_data or {}).get("obracuni"):
        def row(key: str, booked: float, tax: float, recognized: float) -> ComparisonRow:
            return ComparisonRow(key=key, book=booked, tax=tax, recognized=recognized,
                                 difference=round(booked - recognized, 2))

        # What the book calculations hold beyond the assets from 2019 belongs to groups I to V.
        new_book = round(new["book"] + sum(o.book - o.used for o in out.outdated), 2)
        old_tax = round(oa1 + oa, 2)
        out.comparison = [row("old", round(book.total - new_book, 2), old_tax, old_tax),
                          row("new", new_book, new["tax"], poa),
                          row("total", book.total, round(old_tax + new["tax"], 2), out.totals.total)]
    return out


def _read(session, year: int, row: int) -> tuple[str, str | None, TaxDepreciationOut]:
    """The company's name, PIB and what was read last (no call to TIM), beside the stored book depreciation."""
    cy = _company_year(session, year, row)
    found, book = session.get(TimTaxDepreciation, cy.id), session.get(TimAmortization, cy.id)
    assets = session.get(TimFixedAssets, cy.id)
    register = (assets.data or {}).get("assets") if assets is not None else None
    out = _result(year, cy.form_type, found.data if found else None, book.data if book else None, register)
    if found is not None:
        out.fetched_by, out.fetched_at = found.fetched_by, found.fetched_at
    return cy.name, cy.company.pib, out


def tax_depreciation(year: int, row: int) -> TaxDepreciationOut:
    with session_scope() as session:
        return _read(session, year, row)[2]


def _get(url: str, key: str, company: str, year: int) -> list[dict]:
    answer = _call(url, key, TIM_PATH.format(company=company), {"godina": year}, timeout=REPORT_TIMEOUT)
    return (answer.get("podaci") or {}).get("obracuni") or []


def _has_groups(calcs: list[dict]) -> bool:
    return any(float(i.get(k) or 0.0) for c in calcs for i in (c.get("stavke") or {}).get("grupe_2_do_5") or []
               for k in ("amortizacija", "neotpisana_vrednost"))


def _store(year: int, row: int, user: str, calcs: list[dict], url: str, key: str, company: str) -> None:
    """Stores the calculations, with the groups' balances at the end of the year before (read only when a
    group holds something; when that read fails, the ones read earlier stay)."""
    data: dict = {"obracuni": calcs, "prethodna": None}
    if _has_groups(calcs):
        try:
            before = _get(url, key, company, year - 1)
            if before:
                data["prethodna"] = {GROUP_NUMBERS.get(str(i.get("grupa")), "?"): float(i.get("neotpisana_vrednost") or 0.0)
                                     for i in (before[0].get("stavke") or {}).get("grupe_2_do_5") or []}
            else:
                data["prethodna_greska"] = f"u TiM ERP-u nema obračuna za {year - 1}."
        except TimError as exc:
            logger.warning("Tax depreciation of row %d for %s (opening balances) not read: %s", row, year - 1, exc)
            data["prethodna_greska"] = str(exc)
    now = datetime.now(timezone.utc)
    with session_scope() as session:
        cy = _company_year(session, year, row)
        found = session.get(TimTaxDepreciation, cy.id)
        if found is None:
            session.add(TimTaxDepreciation(company_year_id=cy.id, data=data, fetched_by=user, fetched_at=now))
        else:
            if data.get("prethodna_greska") and found.data.get("prethodna") is not None:
                data = {"obracuni": calcs, "prethodna": found.data["prethodna"]}
            found.data, found.fetched_by, found.fetched_at = data, user, now
        sync_tasks(session, cy, user)


def read_tax_depreciation(year: int, row: int, user: str) -> TaxDepreciationOut:
    """The year's calculation read from TiM ERP now, stored and returned."""
    url, key, company = _tim_company(year, row)
    calcs = _get(url, key, company, year)
    _store(year, row, user, calcs, url, key, company)
    logger.info("Tax depreciation of row %d (%s) read by '%s': %d calculations", row, year, user, len(calcs))
    return tax_depreciation(year, row)


def make_tax_depreciation(year: int, row: int, user: str) -> TaxDepreciationOut:
    """Makes the year's calculation in TiM ERP (an existing one stays as it is) and stores what TIM read back."""
    url, key, company = _tim_company(year, row)
    data = _call(url, key, TIM_PATH.format(company=company), {"godina": year}, timeout=REPORT_TIMEOUT,
                 method="POST").get("podaci") or {}
    if not data.get("obracun"):
        raise TimError(502, "TIM automatizacija nije vratila obračun poreske amortizacije. Osvežite iz TiM ERP-a.")
    logger.info("Tax depreciation of row %d (%s) by '%s': made %s, continued %s, TiM ERP: %s", row, year, user,
                data.get("napravljen"), data.get("nastavljen"), data.get("poruke_tim_erp") or "-")
    _store(year, row, user, [data["obracun"]], url, key, company)
    out = tax_depreciation(year, row)
    out.note = ("Obračun poreske amortizacije je napravljen u TiM ERP-u." if data.get("napravljen") else
                "Obračun je već postojao u TiM ERP-u i nije menjan.")
    return out


def _filled(result, year: int, row: int, user: str):
    """The depreciation lines of the Poreski bilans follow the change (app/pb1_depreciation.py)."""
    from app.pb1_depreciation import fill_depreciation  # noqa: PLC0415

    fill_depreciation(year, row, user)
    return result


def _http(action: str, year: int, row: int, user: str, run):
    try:
        return run()
    except TimError as exc:
        logger.warning("%s (row %d, %s) by '%s' failed: %s", action, row, year, user, exc)
        raise HTTPException(exc.status_code, str(exc)) from None


@router.get("")
def get_tax_depreciation(year: int, row: int, username: str = Depends(require_user)) -> TaxDepreciationOut:
    return _http("Reading the stored tax depreciation", year, row, username, lambda: tax_depreciation(year, row))


@router.post("/refresh")
def post_refresh(year: int, row: int, username: str = Depends(require_user)) -> TaxDepreciationOut:
    return _http("Reading the tax depreciation from TIM", year, row, username,
                 lambda: _filled(read_tax_depreciation(year, row, username), year, row, username))


@router.post("")
def post_tax_depreciation(year: int, row: int, username: str = Depends(require_user)) -> TaxDepreciationOut:
    return _http("Making the tax depreciation", year, row, username, lambda: _filled(make_tax_depreciation(year, row, username), year, row, username))


@router.get("/pdf/{form}")
def get_tax_form_pdf(year: int, row: int, form: Literal["OA", "OA-1", "POA"],
                     username: str = Depends(require_user)) -> Response:
    """One of the three forms as a PDF file, shown in the browser (saved or printed from there)."""
    def read():
        with session_scope() as session:
            return _read(session, year, row)

    company, pib, data = _http("Reading the tax depreciation for a form", year, row, username, read)
    if not data.made:
        raise HTTPException(404, f"Nema obračuna poreske amortizacije za {year}. godinu.")
    try:
        pdf = build_tax_form_pdf(form, data, company, pib, year)
    except Exception:
        logger.exception("Failed to build the form %s for row %d (%s)", form, row, year)
        raise HTTPException(500, "PDF nije mogao da se napravi.") from None
    logger.info("Form %s for row %d (%s) by '%s': %d bytes", form, row, year, username, len(pdf))
    return _pdf_response(pdf, f"Obrazac {form} {year} {company}")
