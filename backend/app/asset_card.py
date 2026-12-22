"""Predzaključne radnje, Pregled sredstava: one fixed asset in a chosen year (user, 2026-12-22). A click
on an asset's code or name opens a popup with, side by side, its card in the fixed assets register
(TiM ERP "Kartica osnovnog sredstva") and its state in the financial books, both read from TiM ERP for
the year the user picks (default the reporting year). Nothing is stored.

For the reporting year what is already stored is used (user, 2026-12-22): the register read for
Pregled sredstava (`tim_fixed_assets`) and the konta's analytic cards (`tim_konto_analytic`); TiM ERP
is asked only for a konto whose card is not stored, for another year, or on "Osveži" (`refresh`).

- Register: TIM `GET /firme/{id}/osnovna-sredstva?godina=<year>&sifra=<code>` (scope sredstva:citanje):
  the asset with its items (`stavke_obracuna`). The state on 31.12.<year> is the sum of the items up
  to that day; later items (TiM ERP writes depreciation years ahead) are returned with
  `counted = false`, shown faded.
- Books: TIM `GET /firme/{id}/kartice/analitika?godina=<year>&konto=<konto>&analitika=<code>` for each
  konto of the asset (purchase value, value adjustment): the year's entries with that analytic code
  (the opening order holds the years before).
"""
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import select

from app.auth import require_user
from app.db import session_scope
from app.logging_config import get_logger
from app.models import TimFixedAssets, TimKontoAnalytic
from app.tim import REPORT_TIMEOUT, TimError, _call, _company_year, card_entries
from app.tim_assets import BookEntry, _entries_by_asset, _http, _konto_name
from app.tim_closing import _tim_company

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/tim-assets/asset/{sifra}", tags=["tim"])

FIRST_YEAR = 2000


class CardItem(BaseModel):
    datum: str | None
    vrsta: str | None
    nabavna: float
    ispravka: float
    counted: bool  # False: after 31.12. of the chosen year, not in the state


class RegisterCard(BaseModel):
    sifra: str
    godina: int
    found: bool  # the register of that year has the asset
    asset: dict = {}  # as TIM gives it, without its items
    items: list[CardItem] = []
    nabavna: float = 0.0  # the state on 31.12.<godina>
    ispravka: float = 0.0
    sadasnja: float = 0.0
    from_totals: bool = False  # no items: the state is TiM ERP's own values of the asset
    stored: bool = False  # from the register stored for Pregled sredstava (not read now)
    fetched_at: datetime


class BooksKonto(BaseModel):
    konto: str
    kind: str  # "nabavna" / "ispravka" / "both"
    name: str
    entries: list[BookEntry]
    duguje: float
    potrazuje: float
    saldo: float  # Duguje - Potražuje
    stored: bool = False  # the konto's stored analytic card (not read now)
    fetched_at: datetime | None = None


class BooksCard(BaseModel):
    sifra: str
    godina: int
    konta: list[BooksKonto]
    fetched_at: datetime


def _num(value) -> float:
    return float(value) if isinstance(value, (int, float)) else 0.0


def _check_year(year: int, godina: int) -> None:
    if not FIRST_YEAR <= godina <= max(year, date.today().year):
        raise TimError(422, "Neispravna godina.")


def _stored_register(year: int, row: int) -> tuple[list[dict], datetime | None]:
    with session_scope() as session:
        found = session.get(TimFixedAssets, _company_year(session, year, row).id)
        if found is None:
            return [], None
        return found.data.get("assets") or [], found.fetched_at


def _same(asset: dict, sifra: str) -> bool:
    return str(asset.get("sifra") or "").strip().casefold() == sifra.casefold()


def register_card(year: int, row: int, sifra: str, godina: int, refresh: bool = False) -> RegisterCard:
    sifra = sifra.strip()
    _check_year(year, godina)
    found, stored_at = None, None
    if godina == year and not refresh:
        assets, stored_at = _stored_register(year, row)
        found = next((a for a in assets if _same(a, sifra)), None)
    if found is None:
        url, key, company = _tim_company(year, row)
        answer = _call(url, key, f"/firme/{company}/osnovna-sredstva", {"godina": godina, "sifra": sifra},
                       timeout=REPORT_TIMEOUT)
        found = next((a for a in (answer.get("podaci") or {}).get("osnovna_sredstva") or [] if _same(a, sifra)), None)
        stored_at = None
    now = stored_at or datetime.now(timezone.utc)
    if found is None:
        logger.info("Asset %s not in the register of %d (row %d, year %d)", sifra, godina, row, year)
        return RegisterCard(sifra=sifra, godina=godina, found=False, fetched_at=now)
    end = f"{godina}-12-31"
    items = [CardItem(datum=(str(i.get("datum") or "")[:10] or None), vrsta=i.get("vrsta"),
                      nabavna=_num(i.get("nabavna_vrednost")), ispravka=_num(i.get("ispravka_vrednosti")),
                      counted=str(i.get("datum") or "")[:10] <= end)
             for i in found.get("stavke_obracuna") or []]
    if items:
        nabavna = round(sum(i.nabavna for i in items if i.counted), 2)
        ispravka = round(sum(i.ispravka for i in items if i.counted), 2)
    else:
        nabavna, ispravka = round(_num(found.get("nabavna_vrednost")), 2), round(_num(found.get("ispravka_vrednosti")), 2)
    asset = {k: v for k, v in found.items() if k != "stavke_obracuna"}
    logger.info("Register card of asset %s (%d) for row %d (%d): %d items, %s", sifra, godina, row, year, len(items),
                "stored" if stored_at else "read from TIM")
    return RegisterCard(sifra=sifra, godina=godina, found=True, asset=asset, items=items, nabavna=nabavna,
                        ispravka=ispravka, sadasnja=round(nabavna - ispravka, 2), from_totals=not items,
                        stored=stored_at is not None, fetched_at=now)


def _asset_konta(year: int, row: int, sifra: str) -> dict[str, str]:
    """The asset's konta from the stored register: kind -> konto."""
    with session_scope() as session:
        found = session.get(TimFixedAssets, _company_year(session, year, row).id)
        assets = (found.data.get("assets") or []) if found is not None else []
    asset = next((a for a in assets if str(a.get("sifra") or "").strip() == sifra), None)
    konta = (asset or {}).get("konta") or {}
    return {kind: str(konta.get(field) or "").strip() for kind, field in
            (("nabavna", "nabavna_vrednost"), ("ispravka", "ispravka_vrednosti"))}


def _stored_cards(year: int, row: int, konta: list[str]) -> dict[str, tuple[dict, datetime]]:
    with session_scope() as session:
        cy = _company_year(session, year, row)
        return {c.konto: (c.data or {}, c.fetched_at) for c in session.scalars(
            select(TimKontoAnalytic).where(TimKontoAnalytic.company_year_id == cy.id, TimKontoAnalytic.konto.in_(konta)))}


def books_card(year: int, row: int, sifra: str, godina: int, nabavna: str | None, ispravka: str | None,
               refresh: bool = False) -> BooksCard:
    """`nabavna` / `ispravka`: the asset's konta (those of the register of the chosen year, sent by the
    page once it has them); not given: those of the stored register."""
    sifra = sifra.strip()
    _check_year(year, godina)
    stored = _asset_konta(year, row, sifra) if not (nabavna or ispravka) else {}
    konta = {"nabavna": (nabavna or stored.get("nabavna") or "").strip(),
             "ispravka": (ispravka or stored.get("ispravka") or "").strip()}
    for konto in konta.values():
        if konto and (not konto.isdigit() or len(konto) > 20):
            raise TimError(422, "Konto mora da sadrži samo cifre.")
    if not any(konta.values()):
        raise TimError(409, "Sredstvo nema konta u registru osnovnih sredstava.")
    wanted = list(dict.fromkeys(k for k in konta.values() if k))
    stored = _stored_cards(year, row, wanted) if godina == year and not refresh else {}
    tim = None
    out = []
    for konto in wanted:
        kinds = [kind for kind, k in konta.items() if k == konto]
        if konto in stored:
            data, fetched_at = stored[konto]  # the whole konto's card: the asset's entries are picked below
        else:
            tim = tim or _tim_company(year, row)
            url, key, company = tim
            data = _call(url, key, f"/firme/{company}/kartice/analitika", {"godina": godina, "konto": konto, "analitika": sifra},
                         timeout=REPORT_TIMEOUT).get("podaci") or {}
            fetched_at = datetime.now(timezone.utc)
        grouped = _entries_by_asset(data)
        # A stored card holds every asset of the konto; one read now only this analytic (grouped by
        # asset when TIM says so).
        if konto in stored or any(code for code, _ in grouped):
            mine = [v for code, v in grouped if code == sifra]
        else:
            mine = [v for _, v in card_entries(data)]
        entries = [BookEntry(nalog=str(v.get("Nalog") or "") or None, dokument=str(v.get("Dokument") or "") or None,
                             datum=str(v.get("Datum") or "") or None, duguje=_num(v.get("Duguje")),
                             potrazuje=_num(v.get("Potražuje"))) for v in mine]
        debit, credit = round(sum(e.duguje for e in entries), 2), round(sum(e.potrazuje for e in entries), 2)
        out.append(BooksKonto(konto=konto, kind=kinds[0] if len(kinds) == 1 else "both", name=_konto_name(data, konto),
                              entries=entries, duguje=debit, potrazuje=credit, saldo=round(debit - credit, 2),
                              stored=konto in stored, fetched_at=fetched_at))
    logger.info("Books of asset %s (%d) for row %d (%d): %s", sifra, godina, row, year,
                ", ".join(f"{k.konto} {len(k.entries)}{' stored' if k.stored else ''}" for k in out))
    return BooksCard(sifra=sifra, godina=godina, konta=out, fetched_at=datetime.now(timezone.utc))


@router.get("/register")
def get_register(year: int, row: int, sifra: str, godina: int, refresh: bool = False,
                 username: str = Depends(require_user)) -> RegisterCard:
    return _http("Reading an asset's register card", year, row, username,
                 lambda: register_card(year, row, sifra, godina, refresh))


@router.get("/books")
def get_books(year: int, row: int, sifra: str, godina: int, nabavna: str | None = Query(None),
              ispravka: str | None = Query(None), refresh: bool = False,
              username: str = Depends(require_user)) -> BooksCard:
    return _http("Reading an asset's books", year, row, username,
                 lambda: books_card(year, row, sifra, godina, nabavna, ispravka, refresh))
