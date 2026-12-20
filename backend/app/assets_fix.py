"""Predzaključne radnje › Osnovna sredstva: suggestions for assets that do not agree with the books, and
the financial order that books them (user, 2026-12-20).

A suggestion takes the fixed assets program as right and brings the books to it: the asset's konto of
Nabavna vrednost (Duguje when the books have less) and of Ispravka vrednosti (Potražuje when they have
less), each with the asset's code as analytic. E.g. both values 0,05 too low: 0220-1020 Duguje 0,05 and
0229-1020 Potražuje 0,05, which balances. What is left over needs a counter konto, set by the user.

- "ready": balanced by itself, or a rounding difference (at most ROUNDING) with a usual counter konto;
- "check": a larger difference: a document is missing, booked twice or without the asset's code, so the
  explanation says what to look at, and nothing is chosen for the user.

Written-off assets get none (the program keeps their values, the books rightly don't).

The order is made by TIM automatizacija (`POST /firme/{id}/nalozi`, scope nalozi:unos; 409 when the Broj
dokumenta exists, the order is deleted again when TiM ERP refuses an item). Just before, the konta are
read from TiM ERP anew and the suggestions worked out again: when they are not what the user saw,
nothing is booked. Each order made is remembered (`tim_asset_order`).
"""
import threading
from datetime import date, datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select

from app.auth import require_user
from app.db import session_scope
from app.logging_config import get_logger
from app.models import TimAssetOrder, TimFixedAssets, TimKontoAnalytic
from app.pb1_pdf import format_value
from app.tim import TimError, TimOrder, _call, _company_year, fetch_konto_analytic
from app.tim_assets import KINDS, ReconOut, _entries_by_asset, _http, reconciliation
from app.tim_closing import _tim_company
from app.year_closing import DESCRIPTION_MAX, MAKE_TIMEOUT, _document

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/tim-assets/suggestions", tags=["tim"])

ROUNDING = 1.0  # RSD: up to here a difference is taken as rounding
MAX_ITEMS = 200  # TIM's limit of an order
ORDER_KIND, ORDER_SUBKIND = "Ostala knjiženja", "Nema"
OTHER_EXPENSES, OTHER_INCOME = "5790", "6790"  # usual counter konta of a rounding difference


class Line(BaseModel):
    konto: str
    sifra: str | None  # the analytic: the asset's code (None = without)
    duguje: float = 0.0
    potrazuje: float = 0.0


class MadeOrder(BaseModel):
    nalog: str | None  # None: TIM did not answer in time, the order may exist
    document: str
    made_by: str
    made_at: datetime


class Suggestion(BaseModel):
    sifra: str
    naziv: str
    kind: Literal["ready", "check"]
    explanation: str
    lines: list[Line]
    rest_duguje: float = 0.0  # what the counter konto takes, so that the lines balance
    rest_potrazuje: float = 0.0
    counter: str | None = None  # suggested counter konto
    made: MadeOrder | None = None  # the last order made here for the asset


class SuggestionsOut(BaseModel):
    suggestions: list[Suggestion]
    document: str  # defaults of the order
    datum: date


def _money(value: float) -> str:
    return format_value(value, "#,##0.00", True)[0]


def _day(iso: object) -> str:
    parts = str(iso or "")[:10].split("-")
    return ".".join(reversed(parts)) + "." if len(parts) == 3 else "?"


def _number(value: object) -> float:
    return float(value) if isinstance(value, (int, float)) else 0.0


def suggest(asset: dict, books, loose: dict[str, list[dict]]) -> Suggestion:
    """The suggestion of one asset that does not agree; `loose`: konto -> its entries without an asset."""
    code = str(asset["sifra"])
    differences = {p.kind: p.difference for p in books.problems if p.difference is not None}
    konta = {kind: str((asset.get("konta") or {}).get(field) or "").strip() for kind, field in KINDS}
    nabavna, ispravka = differences.get("nabavna", 0.0), differences.get("ispravka", 0.0)
    lines: list[Line] = []
    notes: list[str] = []
    counter = None
    if any(p.reason == "no_konto" for p in books.problems):
        notes.append("Sredstvu u programu nije zadat konto: najpre ga unesite u TiM ERP-u.")
    for kind, difference in differences.items():
        # The books have less: Duguje for the purchase value, Potražuje for the depreciation.
        side, other = ("duguje", "potrazuje") if (difference < 0) == (kind == "nabavna") else ("potrazuje", "duguje")
        amount, konto = round(abs(difference), 2), konta[kind]
        lines.append(Line(konto=konto, sifra=code, **{side: amount}))
        if difference > 0 or amount <= ROUNDING:
            continue
        # Booked on the konto, but without the asset's code?
        column = "Duguje" if side == "duguje" else "Potražuje"
        entries = [e for e in loose.get(konto, []) if _number(e.get(column)) > 0]
        same = next((e for e in entries if abs(_number(e.get(column)) - amount) < 0.005), None)
        if same is not None:
            lines.append(Line(konto=konto, sifra=None, **{other: amount}))
            notes.append(f"Na kontu {konto} isti iznos ({_money(amount)}) je knjižen bez šifre sredstva, nalog "
                         f"{same.get('Nalog')}: preknjižava se na šifru {code}.")
            continue
        bought = str(asset.get("datum_nabavke") or "")[:10]
        near = [e for e in entries if kind == "nabavna" and bought and str(e.get("Datum") or "")[:10] == bought
                and not str(e.get("Nalog") or "").upper().startswith("PS")]
        if near:
            counter = konto
            notes.append(f"Na dan nabavke ({_day(bought)}) na kontu {konto} je bez šifre sredstva knjižen nalog "
                         f"{near[0].get('Nalog')} na {_money(_number(near[0].get(column)))}: proverite da li je to ovo "
                         "sredstvo (npr. iznos sa PDV-om).")
    debit, credit = sum(line.duguje for line in lines), sum(line.potrazuje for line in lines)
    rest = round(debit - credit, 2)
    small = max(abs(nabavna), abs(ispravka)) <= ROUNDING
    if not notes and small and lines:
        kind = "ready"
        if rest == 0:
            notes.append("Obe vrednosti u knjigama odstupaju za isti iznos: nalog se sam zatvara, bez protivkonta.")
        else:
            cost = str((asset.get("konta") or {}).get("trosak") or "").strip()
            counter = cost if not nabavna and cost else OTHER_INCOME if rest > 0 else OTHER_EXPENSES
            notes.append("Razlika od zaokruživanja; " + ("protivkonto je trošak amortizacije sredstva."
                                                         if counter == cost else "protivkonto su ostali "
                                                         + ("prihodi." if rest > 0 else "rashodi.")))
    else:
        kind = "check"
        if not small and not notes:
            notes.append(_reason(asset, books, nabavna, ispravka, konta))
    return Suggestion(sifra=code, naziv=str(asset.get("naziv") or ""), kind=kind, explanation=" ".join(notes), lines=lines,
                      rest_duguje=-rest if rest < 0 else 0.0, rest_potrazuje=rest if rest > 0 else 0.0, counter=counter)


def _reason(asset: dict, books, nabavna: float, ispravka: float, konta: dict[str, str]) -> str:
    """What to look at when a larger difference has no entry that explains it."""
    program = books.program_nabavna or 0.0
    if nabavna:
        if books.nabavna is None:
            return (f"Nabavna vrednost nije knjižena na kontu {konta['nabavna']}: proverite ulazni račun (datum nabavke "
                    f"{_day(asset.get('datum_nabavke'))}) i da li je knjižen na drugi konto ili bez šifre sredstva.")
        if program and abs(books.nabavna - 2 * program) < 0.005:
            return "Nabavna vrednost je u knjigama dvostruka: proverite da li je isti račun knjižen dva puta."
        if books.nabavna < 0:
            return (f"Saldo sredstva na kontu {konta['nabavna']} je negativan ({_money(books.nabavna)}): proverite početno "
                    "stanje i knjiženje otpisa ili prodaje.")
        return (f"Nabavna vrednost u {'programu' if nabavna < 0 else 'knjigama'} je veća za {_money(abs(nabavna))}: proverite "
                "zavisne troškove, naknadna ulaganja i nabavnu vrednost u programu.")
    if books.ispravka is None:
        return (f"Ispravka vrednosti nije knjižena na kontu {konta['ispravka']}: proverite da li je obračun amortizacije "
                "proknjižen.")
    return (f"Ispravka vrednosti u {'programu' if ispravka < 0 else 'knjigama'} je veća za {_money(abs(ispravka))}: proverite "
            "obračune amortizacije i početno stanje.")


def build_suggestions(assets: list[dict], recon: ReconOut, cards: dict[str, dict]) -> list[Suggestion]:
    codes = {str(a.get("sifra") or "").strip() for a in assets}
    loose = {konto: [values for code, values in _entries_by_asset(data) if code not in codes]
             for konto, data in cards.items()}
    out = []
    for a in assets:
        books = recon.by_asset.get(str(a.get("sifra") or "").strip())
        if books is None or books.status != "off" or a.get("datum_otpisa"):
            continue
        named = [str((a.get("konta") or {}).get(field) or "").strip() for _, field in KINDS]
        if any(konto and konto not in cards for konto in named):
            continue  # one value is not known yet: no half of a correction
        out.append(suggest(a, books, loose))
    size = {s.sifra: sum(line.duguje + line.potrazuje for line in s.lines) for s in out}
    return sorted(out, key=lambda s: (s.kind == "check", -size[s.sifra]))


def suggestions(year: int, row: int) -> SuggestionsOut:
    recon = reconciliation(year, row)
    with session_scope() as session:
        cy = _company_year(session, year, row)
        found = session.get(TimFixedAssets, cy.id)
        assets = (found.data.get("assets") or []) if found is not None else []
        cards = {c.konto: c.data or {} for c in session.scalars(
            select(TimKontoAnalytic).where(TimKontoAnalytic.company_year_id == cy.id))}
        made: dict[str, MadeOrder] = {}
        for order in session.scalars(select(TimAssetOrder).where(TimAssetOrder.company_year_id == cy.id)
                                     .order_by(TimAssetOrder.made_at)):
            for code in order.items.get("assets") or []:
                made[code] = MadeOrder(nalog=order.nalog, document=order.document, made_by=order.made_by,
                                       made_at=order.made_at)
    out = build_suggestions(assets, recon, cards)
    for s in out:
        s.made = made.get(s.sifra)
    today = min(date.today(), date(year, 12, 31))
    return SuggestionsOut(suggestions=out, document=f"USKL_OS_{today:%d%m%Y}", datum=max(today, date(year, 1, 1)))


class ChosenIn(BaseModel):
    sifra: str
    lines: list[Line]  # as the user saw them: compared with the state in TiM ERP
    counter: str | None = None


class OrderIn(BaseModel):
    dokument: str
    datum: date
    opis: str = ""
    chosen: list[ChosenIn]


class OrderOut(BaseModel):
    order: TimOrder | None
    refreshed: bool  # the konta were read again after the order was made


def order_items(chosen: list[ChosenIn], current: dict[str, Suggestion]) -> list[dict]:
    """The order's items, only when every chosen suggestion is still what the user saw."""
    items = []
    for c in chosen:
        s = current.get(c.sifra)
        if s is None or s.lines != c.lines:
            raise TimError(409, f"Stanje sredstva {c.sifra} u TiM ERP-u se promenilo. Nalog nije napravljen; pregledajte "
                                "predloge ponovo.")
        lines = list(s.lines)
        if s.rest_duguje or s.rest_potrazuje:
            konto = (c.counter or "").strip()
            if not (konto.isascii() and konto.isdigit() and 3 <= len(konto) <= 10):
                raise TimError(422, f"Sredstvo {c.sifra}: unesite protivkonto (samo cifre).")
            lines.append(Line(konto=konto, sifra=None, duguje=s.rest_duguje, potrazuje=s.rest_potrazuje))
        if not lines:
            raise TimError(422, f"Sredstvo {c.sifra} nema stavki za knjiženje.")
        for line in lines:
            items.append({"konto": line.konto, **({"analiticka_sifra": line.sifra} if line.sifra else {}),
                          **({"duguje": line.duguje} if line.duguje else {"potrazuje": line.potrazuje}),
                          "opis": f"Usklađivanje OS {c.sifra}"})
    if len(items) > MAX_ITEMS:
        raise TimError(422, f"Nalog može da ima najviše {MAX_ITEMS} stavki (izabrano {len(items)}). Izaberite manje "
                            "sredstava.")
    if abs(sum(i.get("duguje", 0.0) - i.get("potrazuje", 0.0) for i in items)) > 0.004:
        raise TimError(409, "Nalog nije u ravnoteži; nije poslat u TiM ERP.")
    return items


def _remember(year: int, row: int, nalog: str | None, document: str, codes: list[str], items: list[dict], user: str) -> None:
    with session_scope() as session:
        session.add(TimAssetOrder(company_year_id=_company_year(session, year, row).id, nalog=nalog, document=document,
                                  items={"assets": codes, "items": items}, made_by=user, made_at=datetime.now(timezone.utc)))


_running: set[tuple[int, int]] = set()
_running_lock = threading.Lock()


def make_order(year: int, row: int, request: OrderIn, user: str) -> OrderOut:
    document = _document(request.dokument)
    if request.datum.year != year:
        raise TimError(422, f"Datum naloga mora biti u {year}. godini.")
    description = " ".join(request.opis.split())
    if len(description) > DESCRIPTION_MAX:
        raise TimError(422, f"Opis: najviše {DESCRIPTION_MAX} znakova.")
    codes = [c.sifra for c in request.chosen]
    if not codes or len(set(codes)) != len(codes):
        raise TimError(422, "Izaberite bar jedno sredstvo.")
    with _running_lock:
        if (year, row) in _running:
            raise TimError(409, "Nalog za ovu firmu se već pravi. Sačekajte da se završi.")
        _running.add((year, row))
    try:
        # The konta as they are in TiM ERP now, then the suggestions again.
        konta = sorted({line.konto for c in request.chosen for line in c.lines})
        for konto in konta:
            fetch_konto_analytic(year, row, konto, user)
        current = {s.sifra: s for s in suggestions(year, row).suggestions}
        items = order_items(request.chosen, current)
        url, key, company = _tim_company(year, row)
        body = {"vrsta": ORDER_KIND, "podvrsta": ORDER_SUBKIND, "datum": request.datum.isoformat(), "dokument": document,
                "opis": description, "stavke": items}
        try:
            answer = _call(url, key, f"/firme/{company}/nalozi", {"godina": year}, timeout=MAKE_TIMEOUT, method="POST",
                           body=body)
        except TimError as exc:
            if exc.status_code in (502, 504):  # no (readable) answer: the order may have been made all the same
                _remember(year, row, None, document, codes, items, user)
                raise TimError(exc.status_code, f"{exc} Nalog je možda ipak napravljen: proverite u TiM ERP-u nalog sa "
                                                f"brojem dokumenta {document} pre novog pokušaja.") from None
            raise
        made = (answer.get("podaci") or {}).get("nalog")
        order = TimOrder.model_validate(made) if made else None
        _remember(year, row, order.nalog if order else None, document, codes, items, user)
        logger.info("Fixed assets order %s (%s) of row %d (%s) made by '%s': %d assets, %d items",
                    order.nalog if order else "?", document, row, year, user, len(codes), len(items))
        refreshed = True
        for konto in konta:
            try:
                fetch_konto_analytic(year, row, konto, user)
            except TimError as exc:
                refreshed = False
                logger.warning("Konto %s of row %d (%s) not read after the order: %s", konto, row, year, exc)
        return OrderOut(order=order, refreshed=refreshed)
    finally:
        with _running_lock:
            _running.discard((year, row))


@router.get("")
def get_suggestions(year: int, row: int, username: str = Depends(require_user)) -> SuggestionsOut:
    return _http("Suggesting corrections of fixed assets", year, row, username, lambda: suggestions(year, row))


@router.post("/order")
def post_order(year: int, row: int, body: OrderIn, username: str = Depends(require_user)) -> OrderOut:
    return _http("Making the fixed assets order", year, row, username, lambda: make_order(year, row, body, username))
