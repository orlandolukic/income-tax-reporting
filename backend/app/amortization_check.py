"""Predzaključne radnje, Knjigovodstvena amortizacija: what should be depreciated against what is in
TiM ERP (user, 2026-12-20). The comparison is computed from what is stored, nothing is read or changed:
the fixed assets register (`tim_fixed_assets`) and the year's calculations (`tim_amortization`).

What should be depreciated is TiM ERP's own rule (it gives every depreciation item of 2026 of the
stored registers to the cent): purchase value x rate / 12 for every month after the month of activation,
within the year, at most what is not written off yet. A calculation covers the months since the
year's calculation before it. Land (konta 020x) is not depreciated.

Months are counted to the end of a chosen month; by default the month of the year's last depreciation
calculation, so a year still being depreciated month by month is not reported as missing the rest
(`rest_of_year` says how much is still to come until 31.12.).

Adding what a calculation does not contain (user, 2026-12-20; `add_missing`): one more calculation is
made in TiM ERP for the same date and TiM ERP makes its items (Automatsko pravljenje stavki); the
existing calculations are not touched. Compared again afterwards: an asset still short, or now
depreciated twice, is named.
"""
import calendar
import math
from datetime import date, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.auth import require_user
from app.db import session_scope
from app.logging_config import get_logger
from app.models import TimAmortization, TimFixedAssets
from app.tim import TimError, _company_year
from app.tim_amortization import (
    AmortizationIn,
    AmortizationOut,
    _http,
    make_amortization,
    read_amortization,
)

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/tim-amortization", tags=["tim"])

TOLERANCE = 0.05  # cents lost by rounding in several calculations of one year
LAND = "020"

# "ok" both agree; "missing" nothing in TiM ERP; "less" / "more" another amount; "extra" depreciated though
# it should not be; "no_rate" not written off, but without a rate; "none" nothing to depreciate (`reason`).
Status = Literal["ok", "missing", "less", "more", "extra", "no_rate", "none"]
Reason = Literal["depreciated", "land", "written_off", "later", "no_value", "not_in_register"]


class CheckRow(BaseModel):
    sifra: str
    naziv: str
    activated: str | None  # ISO
    written_off: str | None  # ISO
    rate: float | None  # % a year
    months: int  # depreciated in the year, up to the chosen month (fewer when the value runs out)
    remaining: float  # not written off at the start of the year (or when bought)
    expected: float
    tim: float  # in the year's calculations of TiM ERP
    difference: float  # tim - expected
    status: Status
    reason: Reason | None = None  # also "depreciated" of an "ok" one: nothing is left of it


class CheckOut(BaseModel):
    ready: bool  # both the register (complete) and the calculations are stored
    until: date  # the end of the chosen month
    last_calculation: date | None = None
    last_booked: bool = False
    rows: list[CheckRow] = []
    expected: float = 0.0
    tim: float = 0.0
    tim_unbooked: float = 0.0  # part of `tim` in calculations that are not booked
    rest_of_year: float = 0.0  # to be depreciated after `until`, to 31.12.
    assets_fetched_at: datetime | None = None


def _day(value: object) -> date | None:
    try:
        return date.fromisoformat(str(value or "")[:10])
    except ValueError:
        return None


def _month(day: date) -> int:
    return day.year * 12 + day.month


def _is_depreciation(kind: object) -> bool:
    return str(kind or "").strip().casefold() == "amortizacija"


def expected(asset: dict, year: int, dates: list[date]) -> tuple[float, int, float]:
    """(depreciation the year should have up to the last of `dates`, its months, value open before it).
    `dates`: the ends of the periods (the calculations' dates), the last one the chosen month's end."""
    rate = float(asset.get("procenat_amortizacije") or 0.0) / 1200
    activated = _day(asset.get("datum_aktivacije")) or _day(asset.get("datum_nabavke"))
    written_off = _day(asset.get("datum_otpisa"))
    nabavna = ispravka = 0.0
    events = []
    for item in asset.get("stavke_obracuna") or []:
        day = _day(item.get("datum"))
        change = (float(item.get("nabavna_vrednost") or 0.0), float(item.get("ispravka_vrednosti") or 0.0))
        if day is None or day.year < year:
            nabavna, ispravka = nabavna + change[0], ispravka + change[1]
        elif day.year == year and not _is_depreciation(item.get("vrsta")):
            events.append((day, change))
    events.sort(key=lambda e: e[0])
    opening = nabavna - ispravka
    last = year * 12  # December of the year before
    if activated is not None:
        last = max(last, _month(activated))
    end = dates[-1]
    stops = {d for d in dates}
    if written_off is not None and written_off.year == year and written_off < end:
        stops.add(written_off)  # depreciated until the write-off, which closes the rest
    total, months = 0.0, 0
    for stop in sorted(stops):
        # A write-off on the stop's own day comes after the depreciation up to it.
        while events and (events[0][0] < stop or (events[0][0] == stop and stop != written_off)):
            change = events.pop(0)[1]
            opening = opening or change[0] - change[1]
            nabavna, ispravka = nabavna + change[0], ispravka + change[1]
        count = _month(stop) - last
        if count <= 0:
            continue
        last = _month(stop)
        amount = round(max(0.0, min(nabavna * rate * count, nabavna - ispravka)), 2)
        if amount:
            # Only the months its remaining value lasts: 6.775,00 left at 6.775,00 a month is one month.
            months += min(count, math.ceil(amount / (nabavna * rate) - 0.01))
        total, ispravka = total + amount, ispravka + amount
    return round(total, 2), months, round(opening, 2)


def _why_none(asset: dict, opening: float, end: date) -> Reason:
    activated, written_off = _day(asset.get("datum_aktivacije")), _day(asset.get("datum_otpisa"))
    if written_off is not None and written_off <= end:
        return "written_off"
    if activated is not None and _month(activated) >= _month(end):
        return "later"
    if opening < 0.005:
        return "depreciated" if float(asset.get("nabavna_vrednost") or 0.0) else "no_value"
    if str((asset.get("konta") or {}).get("nabavna_vrednost") or "").strip().startswith(LAND):
        return "land"
    return "no_value"


def check(assets: list[dict], calculations: list[dict], year: int, month: int | None) -> CheckOut:
    mine = sorted(((_day(c.get("datum")), c) for c in calculations
                   if _is_depreciation(c.get("vrsta")) and _day(c.get("datum"))), key=lambda x: x[0])
    last = mine[-1] if mine else None
    number = month or (last[0].month if last else 12)
    end = date(year, number, calendar.monthrange(year, number)[1])
    year_end = date(year, 12, 31)
    dates = sorted({day for day, _ in mine if day <= end} | {end})

    booked: dict[str, float] = {}
    names: dict[str, str] = {}
    unbooked = 0.0
    for day, calc in mine:
        if day > end:
            continue
        open_calc = not str(calc.get("status") or "").strip().casefold().startswith("knji")
        for item in calc.get("stavke") or []:
            code, amount = str(item.get("sifra") or "").strip(), float(item.get("ispravka_vrednosti") or 0.0)
            booked[code] = booked.get(code, 0.0) + amount
            names.setdefault(code, str(item.get("naziv") or "").strip())
            unbooked += amount if open_calc else 0.0

    rows, rest = [], 0.0
    for asset in assets:
        code = str(asset.get("sifra") or "").strip()
        konto = str((asset.get("konta") or {}).get("nabavna_vrednost") or "").strip()
        rate = float(asset.get("procenat_amortizacije") or 0.0)
        due, months, opening = expected(asset, year, dates)
        rest += expected(asset, year, dates + [year_end])[0] - due if end < year_end else 0.0
        in_tim = round(booked.pop(code, 0.0), 2)
        difference = round(in_tim - due, 2)
        reason: Reason | None = None
        if due < 0.005 and abs(in_tim) < 0.005:
            # Open, but without a rate: it would never be depreciated (land has none on purpose).
            reason = _why_none(asset, opening, end)
            state: Status = "none"
            if opening >= 0.005 and not rate and reason != "written_off" and not konto.startswith(LAND):
                state, reason = "no_rate", None
        elif abs(difference) <= TOLERANCE:
            state = "ok"
            reason = "depreciated" if due >= opening - 0.005 else None
        elif due < 0.005:
            state, reason = "extra", _why_none(asset, opening, end)
        elif abs(in_tim) < 0.005:
            state = "missing"
        else:
            state = "less" if difference < 0 else "more"
        rows.append(CheckRow(
            sifra=code, naziv=str(asset.get("naziv") or "").strip(), activated=asset.get("datum_aktivacije"),
            written_off=asset.get("datum_otpisa"), rate=rate or None, months=months, remaining=opening,
            expected=due, tim=in_tim, difference=difference, status=state, reason=reason,
        ))
    for code, amount in booked.items():  # depreciated in TiM ERP, not in the register that was read
        rows.append(CheckRow(sifra=code, naziv=names.get(code, ""), activated=None, written_off=None, rate=None,
                             months=0, remaining=0.0, expected=0.0, tim=round(amount, 2), difference=round(amount, 2),
                             status="extra", reason="not_in_register"))
    return CheckOut(
        ready=True, until=end, last_calculation=last[0] if last else None,
        last_booked=bool(last) and str(last[1].get("status") or "").strip().casefold().startswith("knji"),
        rows=rows, expected=round(sum(r.expected for r in rows), 2), tim=round(sum(r.tim for r in rows), 2),
        tim_unbooked=round(unbooked, 2), rest_of_year=round(rest, 2),
    )


@router.get("/check")
def get_check(year: int, row: int, month: int | None = None, username: str = Depends(require_user)) -> CheckOut:
    """Every asset: what should be depreciated in the year up to the month's end, and what TiM ERP has."""
    if month is not None and not 1 <= month <= 12:
        raise HTTPException(422, "Mesec mora biti od 1 do 12.")
    try:
        with session_scope() as session:
            cy = _company_year(session, year, row)
            register, calculations = session.get(TimFixedAssets, cy.id), session.get(TimAmortization, cy.id)
            if register is None or not register.data.get("complete") or calculations is None:
                return CheckOut(ready=False, until=date(year, month or 12, calendar.monthrange(year, month or 12)[1]))
            out = check(register.data.get("assets") or [], calculations.data.get("obracuni") or [], year, month)
            out.assets_fetched_at = register.fetched_at
            return out
    except TimError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


class AddedOut(BaseModel):
    note: str
    amortization: AmortizationOut


def _register(year: int, row: int) -> list[dict]:
    with session_scope() as session:
        found = session.get(TimFixedAssets, _company_year(session, year, row).id)
        if found is None or not found.data.get("complete"):
            raise TimError(status.HTTP_409_CONFLICT, "Osnovna sredstva nisu u celosti pročitana iz TiM ERP-a.")
        return found.data.get("assets") or []


def _named(codes: list[str]) -> str:
    return ", ".join(codes[:10]) + (f" i još {len(codes) - 10}" if len(codes) > 10 else "")


def add_missing(year: int, row: int, user: str) -> AddedOut:
    """One more calculation on the date of the year's last one, for the assets it does not contain.
    TiM ERP is read first, so nothing is made for what has been added there in the meantime."""
    assets = _register(year, row)

    def compare(out: AmortizationOut, month: int | None = None) -> CheckOut:
        return check(assets, [c.model_dump() for c in out.calculations], year, month)

    def having(result: CheckOut, *states: str) -> list[str]:
        return [r.sifra for r in result.rows if r.status in states]

    old = read_amortization(year, row, user)
    before = compare(old)
    day = before.last_calculation
    if day is None:
        raise TimError(status.HTTP_409_CONFLICT, "Za ovu godinu nema obračuna amortizacije. Napravite ga pod „Nova amortizacija“.")
    if not having(before, "missing", "less"):
        raise TimError(status.HTTP_409_CONFLICT, "Obračun već sadrži sva sredstva. Ništa nije menjano.")
    try:
        new = make_amortization(year, row, AmortizationIn(datum=day.isoformat()), user, extra=True)
    except TimError as exc:
        if "dodatni" in str(exc):  # an older TIM automatizacija doesn't know the field and makes nothing
            raise TimError(status.HTTP_409_CONFLICT, "TIM automatizacija još ne podržava dodatni obračun. "
                                                     "Ponovo pokrenite TIM automatizaciju, pa pokušajte opet.") from None
        try:  # a calculation may have been saved without items: the page shows what TiM ERP holds
            read_amortization(year, row, user)
        except TimError as again:
            logger.warning("Depreciation of row %d (%s) not read after a failed addition: %s", row, year, again)
        raise
    after = compare(new, day.month)
    had = {r.sifra: r.tim for r in before.rows}
    added = [r.sifra for r in after.rows if abs(r.tim - had.get(r.sifra, 0.0)) >= 0.005]
    left = having(after, "missing", "less")
    double = sorted(set(having(after, "more", "extra")) - set(having(before, "more", "extra")))
    parts = [f"Dodat je obračun od {day:%d.%m.%Y}. za: {_named(added) or '-'}."]
    if double:
        parts.append(f"Pažnja: sada je amortizovano više nego što treba za: {_named(double)}. "
                     "Proverite novi obračun pre knjiženja; možete ga obrisati.")
    if left:
        parts.append(f"TiM ERP i dalje nije obračunao sve za: {_named(left)}.")
    logger.info("Extra depreciation calculation of %s (row %d, %s) made by '%s': %d assets, too much: %s, still short: %s",
                day, row, year, user, len(added), double or "-", left or "-")
    return AddedOut(note=" ".join(parts), amortization=new)


def _filled(result, year: int, row: int, user: str):
    """The depreciation lines of the Poreski bilans follow the change (app/pb1_depreciation.py)."""
    from app.pb1_depreciation import fill_depreciation  # noqa: PLC0415

    fill_depreciation(year, row, user)
    return result


@router.post("/missing")
def post_missing(year: int, row: int, username: str = Depends(require_user)) -> AddedOut:
    """Adds a depreciation calculation for the assets the year's last one does not contain (TiM ERP)."""
    return _http("Adding a depreciation calculation for the missing assets", year, row, username,
                 lambda: _filled(add_missing(year, row, username), year, row, username))
