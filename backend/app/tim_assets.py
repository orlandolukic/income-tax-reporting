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
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth import require_user
from app.db import session_scope
from app.logging_config import get_logger
from sqlalchemy import select

from app.models import TimAmortization, TimFixedAssets, TimKontoAnalytic
from app.tim import REPORT_TIMEOUT, TimError, _call, _company_year, card_entries, entry_amount
from app.tim_closing import _tim_company

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/tim-assets", tags=["tim"])


class AssetsOut(BaseModel):
    stored: bool
    assets: list[dict] = []  # as TIM returned them
    totals: dict = {}  # sums of the whole register
    total: int = 0  # number of assets in the register
    complete: bool = False  # every asset is stored
    next_offset: int | None = None  # where the next page starts (a read under way or cut off)
    fetched_by: str | None = None
    fetched_at: datetime | None = None


def _out(found: TimFixedAssets | None) -> AssetsOut:
    if found is None:
        return AssetsOut(stored=False)
    d = found.data
    return AssetsOut(stored=True, assets=d.get("assets") or [], totals=d.get("totals") or {},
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
    logger.info("Fixed assets of row %d (%s) read by '%s': %d from %d of %d%s", row, year, user, len(page), offset,
                out.total, "" if complete else " (more to come)")
    return out


class ReconRow(BaseModel):
    konto: str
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
    counted: bool  # False = left out (its calculation is not booked)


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


class ReconOut(BaseModel):
    rows: list[ReconRow]
    by_asset: dict[str, AssetBooks] = {}  # asset code -> its balances in the books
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


def program_values(asset: dict, unbooked: set[tuple[str, str]]) -> tuple[float, float, list[Excluded]]:
    """The asset's purchase value and depreciation in the program without the items of calculations
    that are not booked (user, 2026-12-19: unbooked depreciation entries are not taken into account);
    an item belongs to a calculation by its date and kind."""
    nabavna = float(asset.get("nabavna_vrednost") or 0.0)
    ispravka = float(asset.get("ispravka_vrednosti") or 0.0)
    excluded = []
    for item in asset.get("stavke_obracuna") or []:
        key = (str(item.get("datum") or "")[:10], str(item.get("vrsta") or "").strip().casefold())
        if key in unbooked:
            n, i = float(item.get("nabavna_vrednost") or 0.0), float(item.get("ispravka_vrednosti") or 0.0)
            nabavna -= n
            ispravka -= i
            excluded.append(Excluded(datum=item.get("datum"), vrsta=item.get("vrsta"), nabavna=n, ispravka=i))
    return round(nabavna, 2), round(ispravka, 2), excluded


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


def _saldo_by_asset(data: dict) -> dict[str, float]:
    """A card's Saldo per asset code."""
    out: dict[str, float] = {}
    for code, values in _entries_by_asset(data):
        if code:
            out[code] = out.get(code, 0.0) + entry_amount(values, "Saldo")
    return out


def _konto_name(data: dict, konto: str) -> str:
    return next((str(g.get("naziv") or "") for g in data.get("grupe") or []
                 if (g.get("vrsta") or "") == "konto" and str(g.get("sifra") or "") == konto), "")


class BookEntry(BaseModel):
    nalog: str | None
    dokument: str | None
    datum: str | None
    duguje: float
    potrazuje: float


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
                                 potrazuje=num(v.get("Potražuje"))) for v in mine]
            debit = round(sum(e.duguje for e in entries), 2)
            credit = round(sum(e.potrazuje for e in entries), 2)
            out.append(BookKonto(konto=card.konto, name=_konto_name(data, card.konto), entries=entries, duguje=debit,
                                 potrazuje=credit, saldo=round(debit - credit, 2), fetched_at=card.fetched_at))
        return AssetBooksOut(sifra=sifra, konta=out)


def reconciliation(year: int, row: int) -> ReconOut:
    """Osnovna sredstva against the books (user, 2026-12-19): for each konto the assets name for their
    purchase value and their depreciation, the program's sum against the konto's balance from its
    analytic card (stored, `tim_konto_analytic`; Saldo = Duguje - Potražuje of every entry, the
    depreciation konto's credit balance taken as positive)."""
    with session_scope() as session:
        cy = _company_year(session, year, row)
        found = session.get(TimFixedAssets, cy.id)
        data = found.data if found is not None else {}
        cards = {c.konto: c for c in session.scalars(select(TimKontoAnalytic).where(
            TimKontoAnalytic.company_year_id == cy.id))}
        sums: dict[tuple[str, str], list] = {}
        without = 0
        per_card = {konto: _saldo_by_asset(card.data or {}) for konto, card in cards.items()}
        amortization = session.get(TimAmortization, cy.id)
        unbooked = _unbooked(amortization)
        statuses = _statuses(amortization)
        by_asset: dict[str, AssetBooks] = {}
        program: dict[int, tuple[float, float]] = {}  # id(asset) -> its program values (booked only)
        for asset in data.get("assets") or []:
            konta = asset.get("konta") or {}
            code = str(asset.get("sifra") or "").strip()
            nab, isp, excluded = program_values(asset, unbooked)
            program[id(asset)] = (nab, isp)
            items = []
            for item in asset.get("stavke_obracuna") or []:
                key = (str(item.get("datum") or "")[:10], str(item.get("vrsta") or "").strip().casefold())
                items.append(ProgramItem(datum=item.get("datum"), vrsta=item.get("vrsta"),
                                         nabavna=float(item.get("nabavna_vrednost") or 0.0),
                                         ispravka=float(item.get("ispravka_vrednosti") or 0.0),
                                         status=statuses.get(key) or None, counted=key not in unbooked))
            books = AssetBooks(program_nabavna=nab, program_ispravka=isp, program_sadasnja=round(nab - isp, 2),
                               excluded=excluded, items=items)
            for kind, field in KINDS:
                konto = str(konta.get(field) or "").strip()
                if code and konto in per_card and code in per_card[konto]:
                    saldo = per_card[konto][code]
                    setattr(books, kind, round(saldo if kind == "nabavna" else -saldo, 2))
            if code:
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
                saldo = sum(entry_amount(values, "Saldo") for _, values in card_entries(card.data or {}))
                balance = round(saldo if kind == "nabavna" else -saldo, 2)
            program = round(program, 2)
            rows.append(ReconRow(konto=konto, kind=kind, assets=count, program=program, card=balance,
                                 difference=None if balance is None else round(balance - program, 2),
                                 card_fetched_at=card.fetched_at if card is not None else None))
        return ReconOut(rows=rows, by_asset=by_asset, without_konto=without, complete=bool(data.get("complete")))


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


@router.get("/asset/{sifra}")
def get_asset_books(year: int, row: int, sifra: str, username: str = Depends(require_user)) -> AssetBooksOut:
    return _http("Reading an asset's books", year, row, username, lambda: asset_books(year, row, sifra))
