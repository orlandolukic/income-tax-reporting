"""Predzaključne radnje: Osnovna sredstva (user, 2026-12-19), the fixed assets register of TiM ERP
(Registri > "Osnovna sredstva"), read through TIM automatizacija and stored (`tim_fixed_assets`):
the page reads TiM ERP again only when the stored copy is not from today, or on the user's request.

TIM contract (tim-automation `public_api/routes_sredstva.py`, scope `sredstva:citanje`):
`GET /firme/{id}/osnovna-sredstva?godina=&pomak=&limit=` -> envelope with `podaci` =
{osnovna_sredstva: [asset...], zbirovi: {nabavna_vrednost, ispravka_vrednosti, trenutna_vrednost}}
and `ukupno`, `pomak`, `potpuno`, `sledeci_pomak` (TiM ERP opens asset by asset for the details; what
isn't read within its time budget comes with the next request, `pomak` = `sledeci_pomak`). An asset:
sifra, naziv, kolicina, nabavna_vrednost, ispravka_vrednosti, trenutna_vrednost, dates, procenat_
amortizacije, grupa_poreske_amortizacije, konta, grupa, stavke_obracuna, ... (passed on as TIM gives it).
"""
import re
from datetime import date, datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from app.assets_pdf import build_assets_pdf
from app.auth import require_user
from app.db import session_scope
from app.gpdg import _pdf_response
from app.logging_config import get_logger
from sqlalchemy import select

from app.models import CompanyYear, TimAmortization, TimFixedAssets, TimKontoAnalytic, TimReport
from app.tim import REPORT_TIMEOUT, TimError, _call, _company_year, card_entries, entry_amount
from app.task_auto import sync_tasks
from app.tim_closing import _tim_company

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/tim-assets", tags=["tim"])


class AssetsOut(BaseModel):
    stored: bool
    assets: list[dict] = []  # as TIM returned them, plus `poreski_procenat` (`_tax_rate`)
    totals: dict = {}  # sums of the whole register
    total: int = 0  # number of assets in the register
    complete: bool = False  # every asset is stored
    next_offset: int | None = None  # where the next page starts (a read under way or cut off)
    fetched_by: str | None = None
    fetched_at: datetime | None = None


def _tax_rate(asset: dict) -> float | None:
    """The tax depreciation rate, written in the asset's tax group: "Grupa 1 (2.5%)" -> 2.5."""
    found = re.search(r"(\d+(?:[.,]\d+)?)\s*%", str(asset.get("grupa_poreske_amortizacije") or ""))
    return float(found.group(1).replace(",", ".")) if found else None


def _out(found: TimFixedAssets | None) -> AssetsOut:
    if found is None:
        return AssetsOut(stored=False)
    d = found.data
    return AssetsOut(stored=True, assets=[{**a, "poreski_procenat": _tax_rate(a)} for a in d.get("assets") or []],
                     totals=d.get("totals") or {},
                     total=int(d.get("total") or 0), complete=bool(d.get("complete")),
                     next_offset=d.get("next_offset"), fetched_by=found.fetched_by, fetched_at=found.fetched_at)


def stored_assets(year: int, row: int) -> AssetsOut:
    with session_scope() as session:
        return _out(session.get(TimFixedAssets, _company_year(session, year, row).id))


def fetch_assets(year: int, row: int, offset: int, user: str) -> AssetsOut:
    """One page of the register from TIM, stored: offset 0 starts a new read (replaces the stored
    one), a later offset adds to it. The frontend asks page after page until `complete`."""
    url, key, company = _tim_company(year, row)
    answer = _call(url, key, f"/firme/{company}/osnovna-sredstva", {"godina": year, "pomak": offset},
                   timeout=REPORT_TIMEOUT)
    data = answer.get("podaci") or {}
    page = data.get("osnovna_sredstva") or []
    complete = bool(answer.get("potpuno", True))
    next_offset = None if complete else answer.get("sledeci_pomak")
    with session_scope() as session:
        cy = _company_year(session, year, row)
        found = session.get(TimFixedAssets, cy.id)
        before = (found.data.get("assets") or []) if found is not None and offset > 0 else []
        stored = {"assets": before[:offset] + page, "totals": data.get("zbirovi") or {},
                  "total": int(answer.get("ukupno") or len(before) + len(page)),
                  "complete": complete, "next_offset": next_offset}
        now = datetime.now(timezone.utc)
        if found is None:
            found = TimFixedAssets(company_year_id=cy.id, data=stored, fetched_by=user, fetched_at=now)
            session.add(found)
        else:
            found.data = stored
            if offset == 0:
                found.fetched_by, found.fetched_at = user, now
        session.flush()
        out = _out(found)
        sync_tasks(session, cy, user)
    logger.info("Fixed assets of row %d (%s) read by '%s': %d from %d of %d%s", row, year, user, len(page), offset,
                out.total, "" if complete else " (more to come)")
    return out


class ReconRow(BaseModel):
    konto: str
    name: str  # from its analytic card ("" while it is not fetched)
    kind: str  # "nabavna" (debit balance = purchase value) or "ispravka" (credit balance = depreciation)
    assets: int  # assets with this konto
    program: float  # sum in the fixed assets program
    card: float | None  # the konto's balance from its analytic card (None: card not fetched)
    difference: float | None  # card - program
    card_fetched_at: datetime | None


class Excluded(BaseModel):
    datum: str | None
    vrsta: str | None
    nabavna: float
    ispravka: float


class ProgramItem(BaseModel):
    """One item of the asset's calculations in the program ("stavke obračuna")."""
    datum: str | None
    vrsta: str | None
    nabavna: float
    ispravka: float
    status: str | None  # the matching calculation's status in TiM ERP (None: not a calculation of the year)
    counted: bool
    reason: str | None = None  # why it is left out: "unbooked" or "after" (`_left_out`)


class OtherKonto(BaseModel):
    konto: str
    saldo: float  # Duguje - Potražuje of the asset's entries there


class Problem(BaseModel):
    """Why an asset does not agree with the books, per value (user, 2026-12-20)."""
    kind: str  # "nabavna" or "ispravka"
    reason: str  # "no_konto" (the asset names no konto), "no_entries" (none on that konto), "difference"
    konto: str | None
    program: float
    books: float | None  # None: no konto / no entries
    difference: float | None  # books - program (None: no konto to compare with)
    elsewhere: list[OtherKonto] = []  # the asset's entries on fixed asset konta it does not name


class AssetBooks(BaseModel):
    """One asset's balances on its konta, from the analytic cards' entries of that asset's analytic
    ("osnovno sredstvo" <sifra>); None = the card is not fetched or has no entries of the asset.
    The program's values without the items of calculations that are not booked (`program_*`,
    `excluded`)."""
    nabavna: float | None = None
    ispravka: float | None = None
    program_nabavna: float | None = None
    program_ispravka: float | None = None
    program_sadasnja: float | None = None
    excluded: list[Excluded] = []
    items: list[ProgramItem] = []
    status: str = "unknown"  # "ok", "off" (see `problems`) or "unknown" (a konto's card is not fetched)
    problems: list[Problem] = []


class ReconOut(BaseModel):
    rows: list[ReconRow]
    by_asset: dict[str, AssetBooks] = {}  # asset code -> its balances in the books
    amortization_until: date  # depreciation after it is left out, in the program and in the books
    until_min: date
    until_max: date
    without_konto: int  # assets that name no konto (their value is in no row)
    complete: bool  # the register is complete (otherwise the program sums are partial)


KINDS = (("nabavna", "nabavna_vrednost"), ("ispravka", "ispravka_vrednosti"))


def _statuses(amortization: TimAmortization | None) -> dict[tuple[str, str], str]:
    """(date, kind) -> status of the year's calculations."""
    if amortization is None:
        return {}
    return {(str(c.get("datum") or "")[:10], str(c.get("vrsta") or "").strip().casefold()): str(c.get("status") or "")
            for c in (amortization.data or {}).get("obracuni") or []}


def _unbooked(amortization: TimAmortization | None) -> set[tuple[str, str]]:
    """(date, kind) of the year's calculations that are not booked (status not "knjiženo")."""
    if amortization is None:
        return set()
    return {(str(c.get("datum") or "")[:10], str(c.get("vrsta") or "").strip().casefold())
            for c in (amortization.data or {}).get("obracuni") or []
            if not str(c.get("status") or "").strip().casefold().startswith("knji")}


def _is_amortization(kind: object) -> bool:
    return str(kind or "").strip().casefold() == "amortizacija"


def _until_range(year: int) -> tuple[date, date]:
    """The dates that can be set: the year's books start with one opening balance (depreciation of
    the years before can't be told apart in it) and end with the year."""
    return date(year - 1, 12, 31), date(year, 12, 31)


def _until(found: TimFixedAssets | None, year: int) -> date:
    """Until when depreciation is counted (user, 2026-12-20): the date set, else today (TiM ERP
    writes depreciation years ahead), within the year."""
    if found is not None and found.amortization_until is not None:
        return found.amortization_until
    first, last = _until_range(year)
    return max(first, min(date.today(), last))


def _left_out(item: dict, unbooked: set[tuple[str, str]], until: date) -> str | None:
    """Why an item of the program is not counted: "after" (depreciation after the date), "unbooked"
    (its calculation is not booked, user, 2026-12-19; matched by date and kind), None = counted."""
    day, kind = str(item.get("datum") or "")[:10], str(item.get("vrsta") or "").strip().casefold()
    if _is_amortization(kind) and day > until.isoformat():
        return "after"
    return "unbooked" if (day, kind) in unbooked else None


def program_values(asset: dict, unbooked: set[tuple[str, str]], until: date) -> tuple[float, float, list[Excluded]]:
    """The asset's purchase value and depreciation in the program: the sum of its counted items. Not
    TiM ERP's own totals less the items left out: those hold only the items up to the day they were
    read, so a later item would be subtracted without ever having been in them."""
    items = asset.get("stavke_obracuna") or []
    if not items:
        return (round(float(asset.get("nabavna_vrednost") or 0.0), 2),
                round(float(asset.get("ispravka_vrednosti") or 0.0), 2), [])
    nabavna = ispravka = 0.0
    excluded = []
    for item in items:
        n, i = float(item.get("nabavna_vrednost") or 0.0), float(item.get("ispravka_vrednosti") or 0.0)
        reason = _left_out(item, unbooked, until)
        if reason is None:
            nabavna += n
            ispravka += i
        elif reason == "unbooked":
            excluded.append(Excluded(datum=item.get("datum"), vrsta=item.get("vrsta"), nabavna=n, ispravka=i))
    return round(nabavna, 2), round(ispravka, 2), excluded


def _other_items(assets: list[dict]) -> set[tuple[str, str]]:
    """(asset code, date) of the program's items that are not depreciation (write-off, correction...)."""
    return {(str(a.get("sifra") or "").strip(), str(i.get("datum") or "")[:10])
            for a in assets for i in a.get("stavke_obracuna") or [] if not _is_amortization(i.get("vrsta"))}


def _booked_after(code: str | None, values: dict, until: date, other: set[tuple[str, str]]) -> bool:
    """Is a book entry depreciation after the date? Calculations are booked by orders "OS..."; the
    same orders book write-offs and corrections, which stay counted (`other`)."""
    day = str(values.get("Datum") or "")[:10]
    return (day > until.isoformat() and str(values.get("Nalog") or "").strip().upper().startswith("OS")
            and (code or "", day) not in other)


def _entries_by_asset(data: dict) -> list[tuple[str | None, dict]]:
    """A card's entries with the asset they belong to: TIM groups the entries under the konto by
    analytic; an entry belongs to its nearest group of kind "osnovno sredstvo" (by its code)."""
    groups = {g.get("id"): g for g in data.get("grupe") or []}

    def asset_of(group_id):
        group = groups.get(group_id)
        while group is not None:
            if (group.get("vrsta") or "").strip().lower() == "osnovno sredstvo":
                return str(group.get("sifra") or "").strip() or None
            group = groups.get(group.get("nadgrupa"))
        return None

    return [(asset_of(raw.get("grupa")), values)
            for raw, (_, values) in zip(data.get("redovi") or [], card_entries(data))]


def _saldo_by_asset(data: dict, until: date, other: set[tuple[str, str]]) -> dict[str, float]:
    """A card's Saldo per asset code, without depreciation booked after the date."""
    out: dict[str, float] = {}
    for code, values in _entries_by_asset(data):
        if code and not _booked_after(code, values, until, other):
            out[code] = out.get(code, 0.0) + entry_amount(values, "Saldo")
    return out


def _check(books: AssetBooks, code: str, konta: dict, per_card: dict[str, dict[str, float]],
           asset_konta: set[str]) -> None:
    """Sets the asset's `status` and `problems`: both values of the program against its konta. A konto
    without entries of the asset counts as 0; a konto whose card is not fetched is not judged.
    `asset_konta`: every konto the register names for its values (an expense konto is not one)."""
    named = {str(konta.get(field) or "").strip() for _, field in KINDS}
    elsewhere = [OtherKonto(konto=konto, saldo=round(saldos[code], 2)) for konto, saldos in sorted(per_card.items())
                 if konto in asset_konta and konto not in named and code in saldos]
    unknown = False
    for kind, field in KINDS:
        konto = str(konta.get(field) or "").strip()
        program = getattr(books, f"program_{kind}") or 0.0
        value = getattr(books, kind)
        if not konto:
            books.problems.append(Problem(kind=kind, reason="no_konto", konto=None, program=program, books=None,
                                          difference=None, elsewhere=elsewhere))
        elif konto not in per_card:
            unknown = True
        elif abs((value or 0.0) - program) >= 0.005:
            books.problems.append(Problem(
                kind=kind, reason="no_entries" if value is None else "difference", konto=konto, program=program,
                books=value, difference=round((value or 0.0) - program, 2), elsewhere=elsewhere))
    books.status = "off" if books.problems else "unknown" if unknown else "ok"


def _konto_name(data: dict, konto: str) -> str:
    return next((str(g.get("naziv") or "") for g in data.get("grupe") or []
                 if (g.get("vrsta") or "") == "konto" and str(g.get("sifra") or "") == konto), "")


class BookEntry(BaseModel):
    nalog: str | None
    dokument: str | None
    datum: str | None
    duguje: float
    potrazuje: float
    counted: bool = True  # False = depreciation after the date, not in the sums


class BookKonto(BaseModel):
    konto: str
    name: str
    entries: list[BookEntry]
    duguje: float
    potrazuje: float
    saldo: float  # Duguje - Potražuje
    fetched_at: datetime


class AssetBooksOut(BaseModel):
    sifra: str
    konta: list[BookKonto]  # every fetched konto that has entries of the asset


def asset_books(year: int, row: int, sifra: str) -> AssetBooksOut:
    """One asset's current state in the financial books (user, 2026-12-19): its entries on every
    konto whose analytic card is stored (the asset's analytic), per konto with its sums."""
    sifra = sifra.strip()
    with session_scope() as session:
        cy = _company_year(session, year, row)
        found = session.get(TimFixedAssets, cy.id)
        until = _until(found, year)
        other = _other_items((found.data.get("assets") or []) if found is not None else [])
        out = []
        for card in session.scalars(select(TimKontoAnalytic).where(TimKontoAnalytic.company_year_id == cy.id)
                                    .order_by(TimKontoAnalytic.konto)):
            data = card.data or {}
            mine = [values for code, values in _entries_by_asset(data) if code == sifra]
            if not mine:
                continue

            def num(v):
                return float(v) if isinstance(v, (int, float)) else 0.0

            entries = [BookEntry(nalog=str(v.get("Nalog") or "") or None, dokument=str(v.get("Dokument") or "") or None,
                                 datum=str(v.get("Datum") or "") or None, duguje=num(v.get("Duguje")),
                                 potrazuje=num(v.get("Potražuje")),
                                 counted=not _booked_after(sifra, v, until, other)) for v in mine]
            debit = round(sum(e.duguje for e in entries if e.counted), 2)
            credit = round(sum(e.potrazuje for e in entries if e.counted), 2)
            out.append(BookKonto(konto=card.konto, name=_konto_name(data, card.konto), entries=entries, duguje=debit,
                                 potrazuje=credit, saldo=round(debit - credit, 2), fetched_at=card.fetched_at))
        return AssetBooksOut(sifra=sifra, konta=out)


def reconciliation(year: int, row: int) -> ReconOut:
    """Osnovna sredstva against the books (user, 2026-12-19): for each konto the assets name for their
    purchase value and their depreciation, the program's sum against the konto's balance from its
    analytic card (stored, `tim_konto_analytic`; Saldo = Duguje - Potražuje of every entry, the
    depreciation konto's credit balance taken as positive)."""
    with session_scope() as session:
        return reconcile(session, _company_year(session, year, row))


def reconcile(session, cy: CompanyYear) -> ReconOut:
    """`reconciliation` inside a session (also the automatic task `assets_books`, app/task_auto.py)."""
    year = cy.year
    found = session.get(TimFixedAssets, cy.id)
    data = found.data if found is not None else {}
    until = _until(found, year)
    other = _other_items(data.get("assets") or [])
    cards = {c.konto: c for c in session.scalars(select(TimKontoAnalytic).where(
        TimKontoAnalytic.company_year_id == cy.id))}
    sums: dict[tuple[str, str], list] = {}
    without = 0
    per_card = {konto: _saldo_by_asset(card.data or {}, until, other) for konto, card in cards.items()}
    amortization = session.get(TimAmortization, cy.id)
    unbooked = _unbooked(amortization)
    statuses = _statuses(amortization)
    by_asset: dict[str, AssetBooks] = {}
    asset_konta = {str((asset.get("konta") or {}).get(field) or "").strip()
                   for asset in data.get("assets") or [] for _, field in KINDS} - {""}
    program: dict[int, tuple[float, float]] = {}  # id(asset) -> its program values (booked only)
    for asset in data.get("assets") or []:
        konta = asset.get("konta") or {}
        code = str(asset.get("sifra") or "").strip()
        nab, isp, excluded = program_values(asset, unbooked, until)
        program[id(asset)] = (nab, isp)
        items = []
        for item in asset.get("stavke_obracuna") or []:
            key = (str(item.get("datum") or "")[:10], str(item.get("vrsta") or "").strip().casefold())
            reason = _left_out(item, unbooked, until)
            items.append(ProgramItem(datum=item.get("datum"), vrsta=item.get("vrsta"),
                                     nabavna=float(item.get("nabavna_vrednost") or 0.0),
                                     ispravka=float(item.get("ispravka_vrednosti") or 0.0),
                                     status=statuses.get(key) or None, counted=reason is None, reason=reason))
        books = AssetBooks(program_nabavna=nab, program_ispravka=isp, program_sadasnja=round(nab - isp, 2),
                           excluded=excluded, items=items)
        for kind, field in KINDS:
            konto = str(konta.get(field) or "").strip()
            if code and konto in per_card and code in per_card[konto]:
                saldo = per_card[konto][code]
                setattr(books, kind, round(saldo if kind == "nabavna" else -saldo, 2))
        if code:
            _check(books, code, konta, per_card, asset_konta)
            by_asset[code] = books
    for asset in data.get("assets") or []:
        konta = asset.get("konta") or {}
        if not any(konta.get(field) for _, field in KINDS):
            without += 1
        for kind, field in KINDS:
            konto = str(konta.get(field) or "").strip()
            if konto:
                entry = sums.setdefault((konto, kind), [0, 0.0])
                entry[0] += 1
                entry[1] += program[id(asset)][0 if kind == "nabavna" else 1]
    rows = []
    for (konto, kind), (count, program) in sorted(sums.items()):
        card = cards.get(konto)
        balance = None
        if card is not None:
            saldo = sum(entry_amount(values, "Saldo") for code, values in _entries_by_asset(card.data or {})
                        if not _booked_after(code, values, until, other))
            balance = round(saldo if kind == "nabavna" else -saldo, 2)
        program = round(program, 2)
        rows.append(ReconRow(konto=konto, name=_konto_name(card.data or {}, konto) if card is not None else "",
                             kind=kind, assets=count, program=program, card=balance,
                             difference=None if balance is None else round(balance - program, 2),
                             card_fetched_at=card.fetched_at if card is not None else None))
    first, last = _until_range(year)
    return ReconOut(rows=rows, by_asset=by_asset, amortization_until=until, until_min=first, until_max=last,
                    without_konto=without, complete=bool(data.get("complete")))


class MissingEntry(BaseModel):
    nalog: str | None
    datum: str | None
    duguje: float
    potrazuje: float


class MissingKonto(BaseModel):
    konto: str
    name: str
    duguje: float  # with the opening balance
    potrazuje: float
    saldo: float
    entries: list[MissingEntry]  # from the konto's analytic card; empty while it is not fetched


class MissingOut(BaseModel):
    checked: bool  # the assets register and the konta's amounts are stored
    konta: list[MissingKonto] = []


def _entries_without_code(data: dict) -> list[MissingEntry]:
    """A card's entries under no analytic at all (not those under another kind of analytic)."""
    groups = {g.get("id"): g for g in data.get("grupe") or []}

    def coded(group_id) -> bool:
        group = groups.get(group_id)
        while group is not None:
            if (group.get("vrsta") or "").strip().lower() != "konto" and str(group.get("sifra") or "").strip():
                return True
            group = groups.get(group.get("nadgrupa"))
        return False

    out = []
    for raw, (_, values) in zip(data.get("redovi") or [], card_entries(data)):
        debit, credit = (float(v) if isinstance(v, (int, float)) else 0.0
                         for v in (values.get("Duguje"), values.get("Potražuje")))
        if (debit or credit) and not coded(raw.get("grupa")):
            out.append(MissingEntry(nalog=str(values.get("Nalog") or "") or None, duguje=debit, potrazuje=credit,
                                    datum=str(values.get("Datum") or "") or None))
    return out


def _report_without_code(data: dict) -> dict[str, tuple[str, float, float]]:
    """The synthetic report's amounts in rows without a code: konto -> (name, Duguje, Potražuje)."""
    texts = [c["naziv"] for c in data.get("kolone") or [] if c.get("tip") != "iznos"]
    groups = {g.get("id"): g for g in data.get("grupe") or []}
    out: dict[str, tuple[str, float, float]] = {}
    for raw in data.get("redovi") or []:
        values = raw.get("vrednosti") or {}
        if texts and str(values.get(texts[0]) or "").strip():
            continue
        group = groups.get(raw.get("grupa"))
        while group is not None and (group.get("vrsta") or "").strip().lower() != "konto":
            group = groups.get(group.get("nadgrupa"))
        if group is None:
            continue
        debit, credit = (sum(float(values[c]) for c in (name, name + " PS") if isinstance(values.get(c), (int, float)))
                         for name in ("Duguje", "Potražuje"))
        if debit or credit:
            konto = str(group.get("sifra") or "").strip()
            _, d, c = out.get(konto, ("", 0.0, 0.0))
            out[konto] = (str(group.get("naziv") or ""), round(d + debit, 2), round(c + credit, 2))
    return out


def missing_analytics(year: int, row: int) -> MissingOut:
    """Amounts on the assets' konta (Nabavna / Ispravka vrednosti of TiM ERP's list of fixed assets)
    without an analytic code (user, 2026-12-20: an alarm, they belong to no asset). From the synthetic
    report; while none is fetched, from the konta's analytic cards, which also name the orders."""
    with session_scope() as session:
        cy = _company_year(session, year, row)
        register = session.get(TimFixedAssets, cy.id)
        report = session.get(TimReport, (cy.id, "synthetic"))
        konta = sorted({str((a.get("konta") or {}).get(field) or "").strip()
                        for a in (register.data.get("assets") or [] if register is not None else []) for _, field in KINDS} - {""})
        cards = {c.konto: c.data or {} for c in session.scalars(select(TimKontoAnalytic).where(
            TimKontoAnalytic.company_year_id == cy.id, TimKontoAnalytic.konto.in_(konta)))}
        found = _report_without_code(report.data or {}) if report is not None else None
        out = []
        for konto in konta:
            entries = _entries_without_code(cards.get(konto) or {})
            if found is not None:
                if konto not in found:
                    continue
                name, debit, credit = found[konto]
            elif entries:
                name = _konto_name(cards[konto], konto)
                debit, credit = round(sum(e.duguje for e in entries), 2), round(sum(e.potrazuje for e in entries), 2)
            else:
                continue
            out.append(MissingKonto(konto=konto, name=name, duguje=debit, potrazuje=credit,
                                    saldo=round(debit - credit, 2), entries=entries))
    if out:
        logger.warning("Fixed assets of row %d (%s): amounts without an analytic code on konta %s",
                       row, year, ", ".join(k.konto for k in out))
    return MissingOut(checked=bool(konta) and (found is not None or bool(cards)), konta=out)


class UntilIn(BaseModel):
    until: date


def set_until(year: int, row: int, until: date, user: str) -> ReconOut:
    """Stores the date until which depreciation is counted; returns the comparison with it."""
    first, last = _until_range(year)
    if not first <= until <= last:
        raise HTTPException(422, f"Datum mora biti od {first:%d.%m.%Y}. do {last:%d.%m.%Y}.")
    with session_scope() as session:
        cy = _company_year(session, year, row)
        found = session.get(TimFixedAssets, cy.id)
        if found is None:
            raise HTTPException(404, "Osnovna sredstva još nisu preuzeta.")
        found.amortization_until = until
        sync_tasks(session, cy, user)
    logger.info("Depreciation of row %d (%s) counted until %s, set by '%s'", row, year, until, user)
    return reconciliation(year, row)


def _http(action: str, year: int, row: int, user: str, run):
    try:
        return run()
    except TimError as exc:
        logger.warning("%s (row %d, %s) by '%s' failed: %s", action, row, year, user, exc)
        raise HTTPException(exc.status_code, str(exc)) from None


@router.get("")
def get_assets(year: int, row: int, username: str = Depends(require_user)) -> AssetsOut:
    return _http("Reading the stored fixed assets", year, row, username, lambda: stored_assets(year, row))


@router.post("/fetch")
def post_fetch(year: int, row: int, offset: int = 0, username: str = Depends(require_user)) -> AssetsOut:
    return _http("Reading the fixed assets from TIM", year, row, username,
                 lambda: fetch_assets(year, row, max(offset, 0), username))


@router.get("/reconciliation")
def get_reconciliation(year: int, row: int, username: str = Depends(require_user)) -> ReconOut:
    return _http("Comparing the fixed assets with the books", year, row, username, lambda: reconciliation(year, row))


@router.get("/missing-analytics")
def get_missing_analytics(year: int, row: int, username: str = Depends(require_user)) -> MissingOut:
    return _http("Checking the asset konta for amounts without a code", year, row, username,
                 lambda: missing_analytics(year, row))


SortKey = Literal["sifra", "naziv", "stopa", "poreska_stopa", "nabavna", "ispravka", "sadasnja", "knjige_nabavna",
                  "knjige_ispravka", "knjige_sadasnja", "razlika", "veza"]


@router.get("/pdf")
def get_assets_pdf(year: int, row: int, sort: SortKey = "veza", dir: Literal["asc", "desc"] = "asc", q: str = "",
                   show: Literal["active", "written_off", "all"] = "active", group: bool = True,
                   username: str = Depends(require_user)) -> Response:
    """The table of the page as a PDF, in the order and with the search shown there (user, 2026-12-20)."""
    def read():
        with session_scope() as session:
            cy = _company_year(session, year, row)
            return cy.name, cy.company.pib, cy.form_type

    company, pib, form_type = _http("Reading the company for the fixed assets PDF", year, row, username, read)
    register = stored_assets(year, row)
    if not register.stored:
        raise HTTPException(404, "Osnovna sredstva još nisu preuzeta.")
    try:
        pdf = build_assets_pdf(register, reconciliation(year, row), company, pib, form_type, year, sort, dir == "desc",
                               q, show, group)
    except Exception:
        logger.exception("Failed to build the fixed assets PDF for row %d (%s)", row, year)
        raise HTTPException(500, "PDF nije mogao da se napravi.") from None
    logger.info("Fixed assets PDF for row %d (%s) by '%s': %d bytes", row, year, username, len(pdf))
    return _pdf_response(pdf, f"Pregled osnovnih sredstava {year} {company}")


@router.put("/amortization-until")
def put_until(year: int, row: int, body: UntilIn, username: str = Depends(require_user)) -> ReconOut:
    return _http("Setting the depreciation date", year, row, username, lambda: set_until(year, row, body.until, username))


@router.get("/asset/{sifra}")
def get_asset_books(year: int, row: int, sifra: str, username: str = Depends(require_user)) -> AssetBooksOut:
    return _http("Reading an asset's books", year, row, username, lambda: asset_books(year, row, sifra))
