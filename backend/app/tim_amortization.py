"""Predzaključne radnje, 1. Knjigovodstvena amortizacija (user, 2026-12-19).

Before the synthetic report is fetched, the year's booked depreciation is checked: TiM ERP's page
Finansije > "Obračuni knjigovodstvene amortizacije, otpis, korekcija". Every calculation of the
year (Datum, Vrsta, Nab.vrednost, Ispr.vrednosti, Status) with its items ("Stavke obračuna":
Šifra, Naziv, Količina, Nab.vrednost, Ispr.vrednosti) is read and shown; with none, the user makes
one: a new entry dated the last day of a month (a later date covers several months, 31.12. the
whole year), Sačuvaj, then Opcije > "Automatsko pravljenje stavki" > "Napravi stavke" (iframe
IF1), and the items are read back. The total of Ispr.vrednosti is the booked depreciation
(knjigovodstveno obračunata amortizacija); the tax depreciation is a later step.

TIM API (tim-automation `public_api/routes_amortizacija.py`, scope `amortizacija:obracun`; the key
in Global Settings needs it, else TIM answers 403):

1. `GET /firme/{id}/amortizacija?godina=` -> `{"firma": {"naziv"}, "preuzeto": iso, "podaci":
   {"obracuni": [CALC, ...], "ukupno_amortizacija"}}` (nothing changed in TiM ERP);
2. `POST /firme/{id}/amortizacija?godina=` {"datum": "YYYY-MM-DD", a month's last day} ->
   `{"podaci": {"obracun": CALC, "nastavljen", "poruke_tim_erp"}}` (Unos, Vrsta Amortizacija,
   Datum, Sačuvaj, Automatsko pravljenje stavki > Napravi stavke); then 1. again, so the page
   shows what TiM ERP really holds (if that read fails, the new calculation is added to the stored
   list). TIM refuses with 409 `obracun_postoji` (a depreciation on that date or later exists),
   409 `obracun_u_toku` (another request is making one), 422 `nema_stavki` (saved, but TiM ERP
   made no items); its Serbian message is passed on. With "dodatni": true (user, 2026-12-20) a date
   that has a calculation gets one more, for the assets it lacks (app/amortization_check.py).

CALC = {"id", "datum": "YYYY-MM-DD", "vrsta": "Amortizacija" | "Otpis" | "Korekcija",
"status": "knjiženo" | "u pripremi" | ..., "nabavna_vrednost", "ispravka_vrednosti",
"zbir_stavki_slaze" (the items add up to the header), "stavke": [{"sifra", "naziv", "kolicina",
"nabavna_vrednost", "ispravka_vrednosti"}]}; amounts as numbers. A TIM sandbox key works on
made-up calculations (VELIKI PROMET starts with a booked and an unbooked one).

3. Booking (user, 2026-12-19): `POST /firme/{id}/amortizacija/knjizenje?godina=` {"id", "samo_pregled"}
   (scope `amortizacija:knjizenje`): Opcije > "Knjiženje" of one calculation. With samo_pregled the
   window is only opened: `{"podaci": {"obracun", "prozor": {"naslov", "polja": [{"naziv",
   "vrednost"}], "dugme"}, "poruke_tim_erp"}}`; without it the button is pressed and
   `{"podaci": {"obracun" (status knjiženo), "proknjizeno", "veze": [link texts], "prozor",
   "poruke_tim_erp"}}`. Errors: 404 nije_pronadjeno, 409 obracun_proknjizen / obracun_u_toku,
   422 nema_stavki / nije_proknjizeno. Since TIM API 1.6.0 (2026-12-20) also `pregled_naloga`, the
   financial order the window announces: {"datum", "datum_izbor", "raspodela_po_org_jedinicama",
   "duguje", "potrazuje", "saldo", "zbir_stavki_slaze", "stavke": [{"konto", "analiticka_sifra",
   "analitika", "duguje", "potrazuje"}]}; null when TIM couldn't read it. The financial order the booking made is found in `veze`
   (order numbers like OSAM00012) and read with app/tim.py `fetch_order` (scope `nalozi:citanje`);
   it is stored with the booking (`data["knjizenja"][calc id]`) and kept by later reads, since
   TIM's GET doesn't return the links.
4. Deleting (user, 2026-12-19; for a booked calculation step 5 runs first, in the same request):
   `DELETE /firme/{id}/amortizacija?godina=&id=` (scope
   `amortizacija:obracun`): one calculation with its items, only while it has no financial order
   and isn't booked (else 409 `ima_finansijski_nalog`; 422 `nije_obrisano` when TiM ERP didn't
   delete it) -> `{"podaci": {"obrisano": CALC, "poruke_tim_erp"}}`; then the year is read again.
   GET gives each CALC `finansijski_nalog` (its order number, None) and `moze_se_obrisati`.
5. Undoing a booking, as the first step of deleting, or alone (`delete_booking`, "Obriši nalog…";
   user, 2026-12-20: the calculation stays):
   the calculation's financial order is deleted by its number, `DELETE /firme/{id}/nalozi?nalog=&godina=`
   (scope `nalozi:unos`; only an order "u pripremi", another status is 409 `brisanje_odbijeno`,
   passed on) -> `{"podaci": {"obrisano": [...]}}` (empty: not found, `napomena`).

What was read is stored in `tim_amortization` (per company year, replaced by a new read).
"""
import calendar
import re
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.auth import require_user
from app.db import session_scope
from app.logging_config import get_logger
from app.models import TimAmortization
from app.task_auto import sync_tasks
from app.tim import REPORT_TIMEOUT, TimError, TimOrder, _call, _company_year, fetch_order
from app.tim_closing import _tim_company

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/tim-amortization", tags=["tim"])

TIM_PATH = "/firme/{company}/amortizacija"
DEPRECIATION_KIND = "amortizacija"  # Vrsta of a depreciation calculation (others: Otpis, Korekcija)
CALC_ID = re.compile(r"(\d{4})-\d{2}-\d{2}-(amortizacija|otpis|korekcija)-[1-9]\d{0,3}")
# An order number in a link text of TiM ERP (letters of the order kind and its number, e.g. OSAM00012).
ORDER_NUMBER = re.compile(r"\b([A-Za-zČĆŽŠĐčćžšđ]{2,}\s?\d{2,})\b")


class AmortizationItem(BaseModel):
    sifra: str = ""
    naziv: str = ""
    kolicina: float = 0.0
    nabavna_vrednost: float = 0.0
    ispravka_vrednosti: float = 0.0


class AmortizationCalc(BaseModel):
    id: str | None = None
    datum: str | None = None  # ISO
    vrsta: str = ""
    status: str | None = None
    nabavna_vrednost: float = 0.0
    ispravka_vrednosti: float = 0.0
    zbir_stavki_slaze: bool | None = None  # TIM: the items add up to the header's amounts
    finansijski_nalog: str | None = None  # TIM: the order number of its financial order (booked)
    moze_se_obrisati: bool | None = None  # TIM: no financial order and not booked, so it can be deleted
    stavke: list[AmortizationItem] = []


class AmortizationBooking(BaseModel):
    """A booking made from the app: TiM ERP's links on the calculation and the financial order(s)."""

    calc_id: str
    veze: list[str] = []
    orders: list[TimOrder] = []
    order_error: str | None = None  # why no order is shown (not found in the links, not readable)
    messages: list[str] = []  # TiM ERP's messages while booking
    booked_by: str
    booked_at: str


class AmortizationOut(BaseModel):
    stored: bool = False  # something was read from TIM (and is stored)
    tim_company: str | None = None
    calculations: list[AmortizationCalc] = []
    depreciation_total: float = 0.0  # sum of Ispr.vrednosti of the "Amortizacija" calculations
    default_date: str  # the proposed date of a new calculation: the last day of this month (in the year)
    fetched_by: str | None = None
    fetched_at: str | None = None
    bookings: dict[str, AmortizationBooking] = {}  # by calculation id
    made: str | None = None  # the id of the calculation this request made: the page scrolls to it


def month_end(day: date) -> date:
    return day.replace(day=calendar.monthrange(day.year, day.month)[1])


def default_date(year: int, today: date | None = None) -> date:
    """The last day of the current month in the reporting year; 31.12. for a past year, 31.01.
    for a future one."""
    today = today or date.today()
    if today.year < year:
        return date(year, 1, 31)
    if today.year > year:
        return date(year, 12, 31)
    return month_end(today)


def _output(year: int, data: dict | None, fetched_by: str | None = None,
            fetched_at: datetime | None = None) -> AmortizationOut:
    calcs = [AmortizationCalc.model_validate(c) for c in (data or {}).get("obracuni") or []]
    calcs.sort(key=lambda c: c.datum or "")
    total = sum(c.ispravka_vrednosti for c in calcs if c.vrsta.strip().casefold() == DEPRECIATION_KIND)
    return AmortizationOut(
        stored=data is not None, tim_company=(data or {}).get("tim_company"), calculations=calcs,
        depreciation_total=round(total, 2), default_date=default_date(year).isoformat(),
        fetched_by=fetched_by, fetched_at=fetched_at.isoformat() if fetched_at else None,
        bookings={k: AmortizationBooking.model_validate(v) for k, v in ((data or {}).get("knjizenja") or {}).items()},
    )


def stored_amortization(year: int, row: int) -> AmortizationOut:
    """What was read last (no call to TIM)."""
    with session_scope() as session:
        cy = _company_year(session, year, row)
        found = session.get(TimAmortization, cy.id)
        if found is None:
            return _output(year, None)
        return _output(year, found.data, found.fetched_by, found.fetched_at)


def _tim(url: str, key: str, company: str, year: int, method: str = "GET", body: dict | None = None) -> dict:
    return _call(url, key, TIM_PATH.format(company=company), {"godina": year},
                 timeout=REPORT_TIMEOUT, method=method, body=body)


def _rekeyed(bookings: dict, calcs: list[dict]) -> dict:
    """The stored bookings under the calculations' present ids: an id holds the place among the
    calculations of one day, which changes when another is added; the order number doesn't."""
    ids = {str(c.get("finansijski_nalog") or "").strip(): c.get("id") for c in calcs}
    out = {}
    for calc_id, booking in bookings.items():
        numbers = [str(o.get("nalog") or "").strip() for o in booking.get("orders") or []]
        now = next((ids[n] for n in numbers if n and ids.get(n)), calc_id)
        out[now] = {**booking, "calc_id": now}
    return out


def _store(year: int, row: int, answer: dict, user: str) -> AmortizationOut:
    data = {
        "tim_company": (answer.get("firma") or {}).get("naziv"),
        "obracuni": (answer.get("podaci") or {}).get("obracuni") or [],
        "preuzeto": answer.get("preuzeto"),
    }
    now = datetime.now(timezone.utc)
    with session_scope() as session:
        cy = _company_year(session, year, row)
        found = session.get(TimAmortization, cy.id)
        if found is None:
            session.add(TimAmortization(company_year_id=cy.id, data=data, fetched_by=user, fetched_at=now))
        else:
            # The bookings stay (GET has no links)
            data["knjizenja"] = _rekeyed((found.data or {}).get("knjizenja") or {}, data["obracuni"])
            found.data, found.fetched_by, found.fetched_at = data, user, now
        sync_tasks(session, cy, user)
    return _output(year, data, user, now)


def read_amortization(year: int, row: int, user: str) -> AmortizationOut:
    """Every calculation of the year read from TiM ERP now, stored and returned."""
    url, key, company = _tim_company(year, row)
    answer = _tim(url, key, company, year)
    out = _store(year, row, answer, user)
    logger.info("Depreciation of row %d (%s) read by '%s': %d calculations, total %.2f",
                row, year, user, len(out.calculations), out.depreciation_total)
    return out


class AmortizationIn(BaseModel):
    datum: str  # YYYY-MM-DD, in the reporting year


def parse_date(text: str, year: int) -> date:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", text or ""):
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Datum obračuna: u obliku GGGG-MM-DD.")
    try:
        day = date.fromisoformat(text)
    except ValueError:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Takav datum ne postoji.") from None
    if day.year != year:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Datum obračuna mora biti u {year}. godini.")
    if day != month_end(day):
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Datum obračuna mora biti poslednji dan meseca.")
    return day


def make_amortization(year: int, row: int, request: AmortizationIn, user: str, extra: bool = False) -> AmortizationOut:
    """A new depreciation calculation in TiM ERP with its items made automatically, then the
    year's calculations read back. `extra`: also when that date has one already."""
    day = parse_date(request.datum, year)
    url, key, company = _tim_company(year, row)
    answer = _tim(url, key, company, year, method="POST",
                  body={"datum": day.isoformat(), **({"dodatni": True} if extra else {})})
    data = answer.get("podaci") or {}
    made = data.get("obracun")
    logger.info("Depreciation calculation of row %d (%s) on %s made by '%s' (continued: %s, TiM ERP: %s)",
                row, year, day, user, data.get("nastavljen"), data.get("poruke_tim_erp") or "-")
    made_id = (made or {}).get("id")
    try:
        return read_amortization(year, row, user).model_copy(update={"made": made_id})
    except TimError as exc:
        # The calculation exists in TiM ERP; the read back failed: keep it with the stored ones.
        logger.warning("Depreciation of row %d (%s) not read back after making it: %s", row, year, exc)
        with session_scope() as session:
            found = session.get(TimAmortization, _company_year(session, year, row).id)
            stored = dict(found.data) if found is not None else {}
        calcs = [c for c in stored.get("obracuni") or [] if extra or c.get("id") != made_id]
        merged = {"firma": answer.get("firma"), "preuzeto": answer.get("napravljeno"),
                  "podaci": {"obracuni": calcs + ([made] if made else [])}}
        return _store(year, row, merged, user).model_copy(update={"made": made_id})


class BookingIn(BaseModel):
    id: str  # the calculation's id from TIM's GET, e.g. 2026-12-31-amortizacija-1


class BookingField(BaseModel):
    naziv: str = ""
    vrednost: str = ""


class BookingWindow(BaseModel):
    naslov: str | None = None
    polja: list[BookingField] = []
    dugme: str | None = None  # the button that is pressed when booking


class BookingOrderItem(BaseModel):
    konto: str = ""
    analiticka_sifra: str | None = None
    analitika: str | None = None
    duguje: float = 0.0
    potrazuje: float = 0.0


class BookingOrder(BaseModel):
    """The financial order the booking will make (TIM's `pregled_naloga`)."""

    datum: str | None = None  # ISO
    raspodela_po_org_jedinicama: bool | None = None
    duguje: float = 0.0
    potrazuje: float = 0.0
    saldo: float = 0.0
    zbir_stavki_slaze: bool | None = None  # TIM: the items add up to the window's totals
    stavke: list[BookingOrderItem] = []


class BookingPreviewOut(BaseModel):
    calc: AmortizationCalc | None = None
    window: BookingWindow = BookingWindow()
    order: BookingOrder | None = None  # None: not read (an older TIM, or the window's table wasn't readable)
    problems: list[str] = []  # why the order looks wrong; a warning, booking stays possible
    messages: list[str] = []


def _check_id(calc_id: str, year: int) -> str:
    match = CALC_ID.fullmatch((calc_id or "").strip())
    if not match:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Nepoznat obračun. Osvežite obračune iz TiM ERP-a.")
    if int(match[1]) != year:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Obračun {calc_id} nije iz {year}. godine.")
    return match[0]


def _booking_call(year: int, row: int, calc_id: str, preview: bool) -> dict:
    calc_id = _check_id(calc_id, year)
    url, key, company = _tim_company(year, row)
    return _call(url, key, TIM_PATH.format(company=company) + "/knjizenje", {"godina": year},
                 timeout=REPORT_TIMEOUT, method="POST", body={"id": calc_id, "samo_pregled": preview})


def order_problems(order: BookingOrder, calc: AmortizationCalc | None) -> list[str]:
    """What doesn't add up in the order the booking would make."""
    def rsd(value: float) -> str:
        return f"{value:,.2f}".translate(str.maketrans(",.", ".,"))

    found = []
    if abs(order.duguje - order.potrazuje) >= 0.005:
        found.append(f"Nalog nije u ravnoteži: duguje {rsd(order.duguje)}, potražuje {rsd(order.potrazuje)}.")
    if calc is not None and abs(order.duguje - calc.ispravka_vrednosti) >= 0.005:
        found.append(f"Nalog je na {rsd(order.duguje)}, a obračun na {rsd(calc.ispravka_vrednosti)}.")
    if order.zbir_stavki_slaze is False:
        found.append("Prikazane stavke ne daju ukupan iznos naloga (možda nisu sve pročitane).")
    return found


def preview_booking(year: int, row: int, request: BookingIn) -> BookingPreviewOut:
    """TiM ERP's window "Knjiženje" of the calculation, opened and left (nothing booked)."""
    data = _booking_call(year, row, request.id, preview=True).get("podaci") or {}
    calc = AmortizationCalc.model_validate(data["obracun"]) if data.get("obracun") else None
    order = BookingOrder.model_validate(data["pregled_naloga"]) if data.get("pregled_naloga") else None
    return BookingPreviewOut(
        calc=calc, order=order, problems=order_problems(order, calc) if order else [],
        window=BookingWindow.model_validate(data.get("prozor") or {}),
        messages=[str(m) for m in data.get("poruke_tim_erp") or []],
    )


def order_numbers(links: list[str]) -> list[str]:
    """The order numbers named in TiM ERP's link texts, in order, each once."""
    found: list[str] = []
    for text in links:
        for number in ORDER_NUMBER.findall(text or ""):
            number = number.replace(" ", "")
            if number not in found:
                found.append(number)
    return found


def book_amortization(year: int, row: int, request: BookingIn, user: str) -> AmortizationOut:
    """Books the calculation in TiM ERP, reads the financial order it made, reads the year again and
    stores the booking with the calculations."""
    calc_id = _check_id(request.id, year)
    data = _booking_call(year, row, calc_id, preview=False).get("podaci") or {}
    links = [str(v) for v in data.get("veze") or []]
    logger.info("Depreciation calculation %s of row %d (%s) booked by '%s': links %s, TiM ERP: %s",
                calc_id, row, year, user, links or "-", data.get("poruke_tim_erp") or "-")
    orders: list[TimOrder] = []
    order_error = None
    numbers = order_numbers(links)
    for number in numbers:
        try:
            orders += fetch_order(year, row, number).orders
        except TimError as exc:
            logger.warning("Order %s of the depreciation booking %s (row %d, %s) not read: %s",
                           number, calc_id, row, year, exc)
            order_error = f"Nalog {number} nije pročitan iz TiM ERP-a: {exc}"
    if not numbers:
        order_error = "TiM ERP posle knjiženja nije pokazao broj finansijskog naloga."
    elif not orders and order_error is None:
        order_error = f"Nalog {', '.join(numbers)} nije pronađen u TiM ERP-u."
    booking = AmortizationBooking(
        calc_id=calc_id, veze=links, orders=orders, order_error=order_error,
        messages=[str(m) for m in data.get("poruke_tim_erp") or []],
        booked_by=user, booked_at=datetime.now(timezone.utc).isoformat(),
    )
    try:
        read_amortization(year, row, user)
    except TimError as exc:
        logger.warning("Depreciation of row %d (%s) not read back after booking %s: %s", row, year, calc_id, exc)
    with session_scope() as session:
        cy = _company_year(session, year, row)
        found = session.get(TimAmortization, cy.id)
        stored = dict(found.data) if found is not None else {"obracuni": []}
        if data.get("obracun"):  # the calculation as TIM read it after booking (status knjiženo)
            stored["obracuni"] = [data["obracun"] if c.get("id") == calc_id else c for c in stored.get("obracuni") or []]
        stored["knjizenja"] = {**(stored.get("knjizenja") or {}), calc_id: booking.model_dump(mode="json")}
        now = datetime.now(timezone.utc)
        if found is None:
            session.add(TimAmortization(company_year_id=cy.id, data=stored, fetched_by=user, fetched_at=now))
        else:
            found.data = stored
        sync_tasks(session, cy, user)
        fetched_by = found.fetched_by if found is not None else user
        fetched_at = found.fetched_at if found is not None else now
    return _output(year, stored, fetched_by, fetched_at)


class DeletedOut(BaseModel):
    deleted: AmortizationCalc | None = None
    order_deleted: str | None = None  # the financial order deleted first (the booking undone)
    messages: list[str] = []
    note: str | None = None
    amortization: AmortizationOut


def _forget(year: int, row: int, calc_id: str, user: str, drop_calc: bool) -> AmortizationOut:
    """After a change in TiM ERP: the year read again, and the calculation's stored booking dropped
    (without a read back a deleted calculation is taken out of the stored list here)."""
    try:
        read_amortization(year, row, user)
    except TimError as exc:
        logger.warning("Depreciation of row %d (%s) not read back after changing %s: %s", row, year, calc_id, exc)
    with session_scope() as session:
        cy = _company_year(session, year, row)
        found = session.get(TimAmortization, cy.id)
        if found is None:
            return _output(year, None)
        stored = dict(found.data)
        if drop_calc:
            stored["obracuni"] = [c for c in stored.get("obracuni") or [] if c.get("id") != calc_id]
        stored["knjizenja"] = {k: v for k, v in (stored.get("knjizenja") or {}).items() if k != calc_id}
        found.data = stored
        sync_tasks(session, cy, user)
        return _output(year, stored, found.fetched_by, found.fetched_at)


def _delete_order(url: str, key: str, company: str, year: int, row: int, calc_id: str, order: str, user: str) -> bool:
    """Deletes the calculation's financial order in TiM ERP (only "u pripremi"; refused = nothing
    changed). False: TiM ERP has no such order."""
    answer = _call(url, key, f"/firme/{company}/nalozi", {"nalog": order, "godina": year},
                   timeout=REPORT_TIMEOUT, method="DELETE")
    found = bool((answer.get("podaci") or {}).get("obrisano"))
    logger.info("Depreciation calculation %s (row %d, %s), '%s': order %s %s",
                calc_id, row, year, user, order, "deleted" if found else "not found")
    return found


def delete_booking(year: int, row: int, calc_id: str, user: str) -> DeletedOut:
    """Deletes only the calculation's financial order (user, 2026-12-20): the booking is undone, the
    calculation with its items stays. The year is read again and the stored booking dropped."""
    calc_id = _check_id(calc_id, year)
    order = _order_of(year, row, calc_id)
    url, key, company = _tim_company(year, row)
    found = _delete_order(url, key, company, year, row, calc_id, order, user)
    out = _forget(year, row, calc_id, user, drop_calc=False)
    note = (f"Finansijski nalog {order} je obrisan u TiM ERP-u. Obračun amortizacije nije obrisan." if found else
            f"Nalog {order} ne postoji u TiM ERP-u (možda je već obrisan). Ništa nije obrisano.")
    return DeletedOut(order_deleted=order if found else None, note=note, amortization=out)


def delete_amortization(year: int, row: int, calc_id: str, user: str) -> DeletedOut:
    """Removing a calculation, one request (user, 2026-12-19: "Poništavanje knjiženja" and "Obriši"
    together): a booked calculation's financial order is deleted first (TIM `DELETE /nalozi?nalog=`,
    only "u pripremi"; refused = nothing changed), then the calculation with its items (TIM `DELETE
    /amortizacija?id=`); the year is read again and the stored booking dropped. If the order was
    deleted but the calculation wasn't, the error says so (the page then shows the new state)."""
    calc_id = _check_id(calc_id, year)
    try:
        order = _order_of(year, row, calc_id)
    except TimError:
        order = None  # not booked (or not known: TIM refuses the calculation then, and says why)
    url, key, company = _tim_company(year, row)
    order_deleted = None
    if order:
        order_deleted = order if _delete_order(url, key, company, year, row, calc_id, order, user) else None
    try:
        data = _call(url, key, TIM_PATH.format(company=company), {"godina": year, "id": calc_id},
                     timeout=REPORT_TIMEOUT, method="DELETE").get("podaci") or {}
    except TimError as exc:
        if order_deleted is None:
            raise
        _forget(year, row, calc_id, user, drop_calc=False)
        raise TimError(exc.status_code, f"Knjiženje je poništeno (nalog {order_deleted} je obrisan u TiM ERP-u), "
                                        f"ali obračun nije obrisan: {exc}") from None
    logger.info("Depreciation calculation %s of row %d (%s) deleted by '%s' (TiM ERP: %s)",
                calc_id, row, year, user, data.get("poruke_tim_erp") or "-")
    out = _forget(year, row, calc_id, user, drop_calc=True)
    deleted = data.get("obrisano")
    note = (f"Knjiženje je poništeno (nalog {order_deleted} je obrisan) i obračun je obrisan u TiM ERP-u."
            if order_deleted else "Obračun je obrisan u TiM ERP-u.")
    return DeletedOut(deleted=AmortizationCalc.model_validate(deleted) if deleted else None,
                      order_deleted=order_deleted, messages=[str(m) for m in data.get("poruke_tim_erp") or []],
                      note=note, amortization=out)


def _order_of(year: int, row: int, calc_id: str) -> str:
    """The calculation's financial order number: TIM's `finansijski_nalog` of the last read, else
    the order read when it was booked from the app."""
    stored = stored_amortization(year, row)
    calc = next((c for c in stored.calculations if c.id == calc_id), None)
    if calc is not None and calc.finansijski_nalog:
        return calc.finansijski_nalog.strip()
    booking = stored.bookings.get(calc_id)
    if booking is not None and booking.orders:
        return booking.orders[0].nalog.strip()
    raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT,
                   f"Za obračun {calc_id} nije poznat finansijski nalog. Osvežite obračune iz TiM ERP-a.")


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
def get_amortization(year: int, row: int, username: str = Depends(require_user)) -> AmortizationOut:
    return _http("Reading the stored depreciation", year, row, username, lambda: stored_amortization(year, row))


@router.post("/refresh")
def refresh_amortization(year: int, row: int, username: str = Depends(require_user)) -> AmortizationOut:
    return _http("Reading the depreciation from TIM", year, row, username,
                 lambda: _filled(read_amortization(year, row, username), year, row, username))


@router.post("")
def post_amortization(year: int, row: int, request: AmortizationIn,
                      username: str = Depends(require_user)) -> AmortizationOut:
    return _http("Making a depreciation calculation", year, row, username,
                 lambda: _filled(make_amortization(year, row, request, username), year, row, username))


@router.post("/booking-preview")
def post_booking_preview(year: int, row: int, request: BookingIn,
                         username: str = Depends(require_user)) -> BookingPreviewOut:
    return _http("Opening the depreciation booking window", year, row, username,
                 lambda: preview_booking(year, row, request))


@router.post("/booking")
def post_booking(year: int, row: int, request: BookingIn, username: str = Depends(require_user)) -> AmortizationOut:
    return _http("Booking a depreciation calculation", year, row, username,
                 lambda: _filled(book_amortization(year, row, request, username), year, row, username))


@router.delete("")
def remove_amortization(year: int, row: int, id: str, username: str = Depends(require_user)) -> DeletedOut:
    return _http("Deleting a depreciation calculation", year, row, username,
                 lambda: _filled(delete_amortization(year, row, id, username), year, row, username))


@router.delete("/booking")
def remove_booking(year: int, row: int, id: str, username: str = Depends(require_user)) -> DeletedOut:
    return _http("Deleting the financial order of a depreciation calculation", year, row, username,
                 lambda: _filled(delete_booking(year, row, id, username), year, row, username))
