"""Submission step 3 "Zatvaranje tekuće godine" (user, 2026-12-14): the order that closes class 7.

Starts from step 2: the class 7 amounts of the closing order ZAT_KL_56 (TiM ERP, read through TIM
automatizacija; without that order the accounting result of the PB-1 form stands on 7100). The
schema (the user's):

1. the balance of 7100 to 7200, and of 7110 (every other class 7 konto of ZAT_KL_56 too) to 7200;
2. the whole balance of 7200 to 7210 (Porez na dobit = the tax of the PB-1 / PPDG-1S form) and
   7230 (the rest: Prenos dobitka ili gubitka);
3. 7230 to the capital: 3410 (Neraspoređena dobit tekuće godine) for a profit after tax, 3510
   (Gubitak tekuće godine) for a loss;
4. the tax from 7210 to 4810 (the tax liability).

Every combination works (book profit / loss, tax / no tax): a book loss with a tax gives a larger
loss after tax. A simulation replaces the book result and / or the tax. The page shows the order as
a preview and the synthetic specification of the konta after it would be booked.

The order is made in TiM ERP through TIM automatizacija (user, 2026-12-14; tim-automation
public_api/routes_nalozi.py, scope nalozi:unos), always from the real data (never a simulation):
- `GET /firme/{id}/nalozi?dokument=` (maks_starost=0): whether the order exists (step 3 is done);
- `POST /firme/{id}/nalozi` {vrsta, podvrsta, datum, dokument, opis, stavke}: the items without
  analytic codes (the class 7, 3410 / 3510 and 4810 konta have none); 409 when the document exists;
- `DELETE /firme/{id}/nalozi?dokument=` (only "u pripremi"; TIM's 409 passed on).
Nothing is stored here: TiM ERP holds the order.
"""
import re
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.auth import require_user
from app.logging_config import get_logger
from app.pb1 import Pb1EditError, submission_overview
from app.tim import REPORT_TIMEOUT, TimError, TimOrder, _call

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}/companies/{row}/pb1-submission", tags=["pb1"])

RESULT = "7200"
TAX = "7210"
TRANSFER = "7230"
PROFIT_CAPITAL = "3410"
LOSS_CAPITAL = "3510"
TAX_LIABILITY = "4810"
KONTO_NAMES = {
    "7100": "Rashodi i prihodi",
    "7110": "Ostali rashodi i prihodi",
    RESULT: "Račun dobitka i gubitka",
    TAX: "Porez na dobit",
    TRANSFER: "Prenos dobitka ili gubitka",
    PROFIT_CAPITAL: "Neraspoređena dobit tekuće godine",
    LOSS_CAPITAL: "Gubitak tekuće godine",
    TAX_LIABILITY: "Obaveze za porez na dobit",
}


class ClosingItem(BaseModel):
    step: int  # the step of the schema (1-4)
    posting: int  # the items of one posting (debit and credit that belong together: counterparts)
    konto: str
    name: str
    duguje: float = 0.0
    potrazuje: float = 0.0


class ClosingStepOut(BaseModel):
    step: int
    title: str
    items: list[ClosingItem]


class SpecRow(BaseModel):
    """A konto before and after the order: the synthetic specification."""

    konto: str
    name: str
    before_duguje: float
    before_potrazuje: float
    order_duguje: float
    order_potrazuje: float
    after_duguje: float
    after_potrazuje: float
    saldo: float  # after: Duguje - Potražuje


class YearClosingOut(BaseModel):
    source: str  # "order" (ZAT_KL_56) or "pb1" (no order: the PB-1 accounting result on 7100)
    source_note: str | None = None
    nalog: str | None = None  # the ZAT_KL_56 order the amounts come from
    simulated: bool = False
    book_result: float  # profit > 0, loss < 0 (the credit balance of 7200 after step 1)
    tax: float
    form_label: str  # "PB-1" / "PPDG-1S"
    report_label: str  # the report the tax base and the tax come from: "konačni izveštaj" / "preliminarni izveštaj"
    tax_base: float  # Poreski rezultat (poreska osnovica) of the PB-1 / PPDG-1S form (never simulated)
    net_result: float  # book_result - tax: to 3410 (> 0) or 3510 (< 0)
    tax_label: str
    real_book_result: float
    real_tax: float
    steps: list[ClosingStepOut]
    duguje: float
    potrazuje: float
    spec_class_seven: list[SpecRow]
    spec_other: list[SpecRow]


def _r(value: float) -> float:
    return round(value, 2) + 0.0


def _close(konto: str, saldo: float, against: str, step: int, posting: int) -> list[ClosingItem]:
    """Two items bringing `konto` (balance `saldo` = Duguje - Potražuje) to 0 against `against`."""
    saldo = _r(saldo)
    if not saldo:
        return []
    amount = abs(saldo)
    debit_side, credit_side = (against, konto) if saldo > 0 else (konto, against)
    items = [
        ClosingItem(step=step, posting=posting, konto=debit_side, name=KONTO_NAMES.get(debit_side, ""), duguje=amount),
        ClosingItem(step=step, posting=posting, konto=credit_side, name=KONTO_NAMES.get(credit_side, ""), potrazuje=amount),
    ]
    # The konto being closed first, the account where the amount ends last (user, 2026-12-14).
    return sorted(items, key=lambda item: item.konto == against)


def build_closing(class_seven: dict[str, tuple[float, float]], tax: float) -> tuple[list[ClosingStepOut], float]:
    """The order for the class 7 konta (konto -> (Duguje, Potražuje) before it) and the tax.
    Returns its steps and the book result (credit balance of 7200 after step 1)."""
    tax = _r(max(tax, 0.0))
    step1: list[ClosingItem] = []
    result_saldo = 0.0  # 7200's balance (Duguje - Potražuje) after step 1
    for konto, (d, p) in sorted(class_seven.items()):
        saldo = _r(d - p)
        if konto == RESULT:
            result_saldo += saldo
        elif konto.startswith("7") and konto[:3] not in ("721", "723"):
            step1 += _close(konto, saldo, RESULT, 1, 1 + len(step1) // 2)
            result_saldo += saldo
    book = _r(-result_saldo)  # a credit balance of 7200 is a profit
    net = _r(book - tax)
    # Step 2: 7200 closed in full; the tax to 7210 (Potražuje), the rest to 7230.
    posting = 1 + len(step1) // 2  # one posting: 7200 against 7210 and 7230
    step2: list[ClosingItem] = []
    if book:
        step2.append(ClosingItem(step=2, posting=posting, konto=RESULT, name=KONTO_NAMES[RESULT],
                                 duguje=book if book > 0 else 0.0, potrazuje=-book if book < 0 else 0.0))
    if tax:
        step2.append(ClosingItem(step=2, posting=posting, konto=TAX, name=KONTO_NAMES[TAX], potrazuje=tax))
    if net:
        step2.append(ClosingItem(step=2, posting=posting, konto=TRANSFER, name=KONTO_NAMES[TRANSFER],
                                 potrazuje=net if net > 0 else 0.0, duguje=-net if net < 0 else 0.0))
    # Step 3: 7230 to the capital (3410 profit / 3510 loss); step 4: 7210 to 4810.
    step3 = _close(TRANSFER, -net, PROFIT_CAPITAL if net > 0 else LOSS_CAPITAL, 3, posting + 1)
    step4 = _close(TAX, -tax, TAX_LIABILITY, 4, posting + 2)
    titles = {
        1: "Prenos salda 7100 i 7110 na 7200",
        2: "Raspodela 7200: porez na dobit (7210) i ostatak (7230)",
        3: "Prenos 7230 na kapital (3410 dobit / 3510 gubitak)",
        4: "Prenos poreza 7210 na obavezu 4810",
    }
    steps = [ClosingStepOut(step=n, title=titles[n], items=items)
             for n, items in ((1, step1), (2, step2), (3, step3), (4, step4)) if items]
    return steps, book


def _spec(before: dict[str, tuple[float, float]], steps: list[ClosingStepOut]) -> list[SpecRow]:
    order: dict[str, list[float]] = {}
    for step in steps:
        for item in step.items:
            pair = order.setdefault(item.konto, [0.0, 0.0])
            pair[0] += item.duguje
            pair[1] += item.potrazuje
    rows = []
    for konto in sorted(set(before) | set(order)):
        bd, bp = before.get(konto, (0.0, 0.0))
        od, op = order.get(konto, [0.0, 0.0])
        rows.append(SpecRow(
            konto=konto, name=KONTO_NAMES.get(konto, ""), before_duguje=_r(bd), before_potrazuje=_r(bp),
            order_duguje=_r(od), order_potrazuje=_r(op), after_duguje=_r(bd + od), after_potrazuje=_r(bp + op),
            saldo=_r(bd + od - bp - op),
        ))
    return rows


def year_closing(year: int, row: int, user: str, book: float | None = None, tax: float | None = None) -> YearClosingOut:
    from app.tim_closing import _find_order, _tim_company  # noqa: PLC0415

    overview = submission_overview(year, row, user)
    figures = {f.key: f for f in overview.figures}
    use_final = overview.final_created

    def figure(key: str) -> float:
        f = figures.get(key)
        value = (f.final if use_final else f.preliminary) if f else None
        return _r(value or 0.0)

    real_tax = figure("tax")
    tax_base = figure("base")
    tax_label = (figures["tax"].label if "tax" in figures else "Porez") + (
        " (konačni izveštaj)" if use_final else " (preliminarni izveštaj)")
    source, note, nalog = "pb1", None, None
    class_seven: dict[str, tuple[float, float]] = {}
    try:
        url, key, company = _tim_company(year, row)
        order = _find_order(url, key, company, year)
    except TimError as exc:
        order = None
        note = f"Nalog ZAT_KL_56 nije pročitan ({exc}); korišćen je knjigovodstveni rezultat PB-1 obrasca."
    if order is not None:
        source, nalog = "order", order.nalog
        for item in order.stavke:
            konto = item.konto.strip()
            if konto.startswith("7"):
                d, p = class_seven.get(konto, (0.0, 0.0))
                class_seven[konto] = (d + item.duguje, p + item.potrazuje)
    else:
        note = note or "Nalog ZAT_KL_56 (korak „Zatvaranje klasa 5 i 6“) ne postoji: na 7100 je knjigovodstveni rezultat PB-1 obrasca."
        accounting = figure("accounting")
        class_seven["7100"] = (max(-accounting, 0.0), max(accounting, 0.0))
    _, real_book = build_closing(class_seven, real_tax)

    simulated = book is not None or tax is not None
    if book is not None:
        # The simulated result stands on 7100; every other class 7 konto stays as it is.
        others = _r(sum(p - d for k, (d, p) in class_seven.items() if k != "7100"))
        wanted = _r(book - others)
        class_seven["7100"] = (max(-wanted, 0.0), max(wanted, 0.0))
    used_tax = _r(tax) if tax is not None else real_tax
    steps, book_result = build_closing(class_seven, used_tax)
    spec = _spec(class_seven, steps)
    out = YearClosingOut(
        source=source, source_note=note, nalog=nalog, simulated=simulated,
        book_result=book_result, tax=max(used_tax, 0.0), tax_base=tax_base, form_label=overview.form_label,
        report_label="konačni izveštaj" if use_final else "preliminarni izveštaj", net_result=_r(book_result - max(used_tax, 0.0)),
        tax_label=tax_label, real_book_result=real_book, real_tax=real_tax, steps=steps,
        duguje=_r(sum(i.duguje for s in steps for i in s.items)),
        potrazuje=_r(sum(i.potrazuje for s in steps for i in s.items)),
        spec_class_seven=[r for r in spec if r.konto.startswith("7")],
        spec_other=[r for r in spec if not r.konto.startswith("7")],
    )
    logger.info("Year closing of row %d (%s) for '%s': book %.2f, tax %.2f, net %.2f (%s%s)", row, year, user,
                out.book_result, out.tax, out.net_result, source, ", simulated" if simulated else "")
    return out


@router.get("/year-closing")
def get_year_closing(year: int, row: int, book: float | None = None, tax: float | None = None,
                     username: str = Depends(require_user)) -> YearClosingOut:
    try:
        return year_closing(year, row, username, book, tax)
    except Pb1EditError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None



# --- the order in TiM ERP (user, 2026-12-14) ------------------------------------------------------

ORDER_DOCUMENT = "ZAT_GOD"  # the default Broj dokumenta of the year-closing order
DOCUMENT_MAX = 25  # TiM ERP's limit (TIM order_form.DOCUMENT_MAX)
DESCRIPTION_MAX = 500
MAKE_TIMEOUT = 900  # s: TIM waits for a TiM ERP session, then types the header and every item


class YearOrderOut(BaseModel):
    document: str
    exists: bool  # the order is in TiM ERP: step 3 is done
    order: TimOrder | None = None
    confirmed: bool | None = None  # after making it: read back from the order list


class YearOrderIn(BaseModel):
    vrsta: str
    podvrsta: str = ""
    datum: str  # YYYY-MM-DD in the year
    dokument: str
    opis: str = ""


class YearOrderDeleteOut(BaseModel):
    deleted: list[str] = []


def _document(value: str) -> str:
    document = " ".join((value or "").split()).upper()
    if not document:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Broj dokumenta je obavezan.")
    if len(document) > DOCUMENT_MAX:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT,
                       f"Broj dokumenta: najviše {DOCUMENT_MAX} znakova.")
    return document


def year_order(year: int, row: int, document: str = ORDER_DOCUMENT) -> YearOrderOut:
    from app.tim_closing import _find_order, _tim_company  # noqa: PLC0415

    document = _document(document)
    url, key, company = _tim_company(year, row)
    order = _find_order(url, key, company, year, document)
    return YearOrderOut(document=document, exists=order is not None, order=order)


def make_year_order(year: int, row: int, request: YearOrderIn, user: str) -> YearOrderOut:
    from app.tim_closing import _find_order, _tim_company  # noqa: PLC0415

    document = _document(request.dokument)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", request.datum or ""):
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Datum naloga: u obliku GGGG-MM-DD.")
    try:
        day = date.fromisoformat(request.datum)
    except ValueError:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Takav datum ne postoji.") from None
    if day.year != year:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Datum naloga mora biti u {year}. godini.")
    if not (request.vrsta or "").strip():
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, "Vrsta dokumenta je obavezna.")
    description = " ".join((request.opis or "").split())
    if len(description) > DESCRIPTION_MAX:
        raise TimError(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Opis: najviše {DESCRIPTION_MAX} znakova.")
    # Always the real data (never a simulation), built from the order ZAT_KL_56 of step 2.
    closing = year_closing(year, row, user)
    if closing.source != "order":
        raise TimError(status.HTTP_409_CONFLICT,
                       "Nalog ZAT_KL_56 (korak „Zatvaranje klasa 5 i 6“) ne postoji: najpre zatvorite klase 5 i 6, pa napravite ovaj nalog.")
    items = [item for step in closing.steps for item in step.items]
    if not items:
        raise TimError(status.HTTP_409_CONFLICT, "Nalog nema stavki: na klasi 7 nema salda za zatvaranje.")
    if abs(closing.duguje - closing.potrazuje) > 0.004:
        raise TimError(status.HTTP_409_CONFLICT, "Nalog nije u ravnoteži; nije poslat u TiM ERP.")
    # No analytic codes: these konta (class 7, 3410 / 3510, 4810) have none (user, 2026-12-14).
    stavke = [
        {"konto": item.konto, **({"duguje": item.duguje} if item.duguje else {"potrazuje": item.potrazuje})}
        for item in items
    ]
    body = {"vrsta": request.vrsta.strip(), "podvrsta": (request.podvrsta or "").strip(), "datum": request.datum,
            "dokument": document, "opis": description, "stavke": stavke}
    url, key, company = _tim_company(year, row)
    answer = _call(url, key, f"/firme/{company}/nalozi", {"godina": year}, timeout=MAKE_TIMEOUT,
                   method="POST", body=body)
    made = (answer.get("podaci") or {}).get("nalog")
    logger.info("Year-closing order %s of row %d (%s) made by '%s': %s, %d items, %.2f / %.2f",
                document, row, year, user, (made or {}).get("nalog", "?"), len(stavke),
                closing.duguje, closing.potrazuje)
    confirmed = _find_order(url, key, company, year, document)
    if confirmed is None:
        logger.warning("Year-closing order %s of row %d (%s) not found in the order list after it was made",
                       document, row, year)
    order = confirmed or (TimOrder.model_validate(made) if made else None)
    return YearOrderOut(document=document, exists=order is not None, order=order, confirmed=confirmed is not None)


def delete_year_order(year: int, row: int, document: str, user: str) -> YearOrderDeleteOut:
    from app.tim_closing import _tim_company  # noqa: PLC0415

    document = _document(document)
    url, key, company = _tim_company(year, row)
    answer = _call(url, key, f"/firme/{company}/nalozi", {"dokument": document, "godina": year},
                   timeout=REPORT_TIMEOUT, method="DELETE")
    deleted = [str(n) for n in (answer.get("podaci") or {}).get("obrisano") or []]
    logger.info("Year-closing order %s of row %d (%s) deleted by '%s': %s", document, row, year, user,
                deleted or "none found")
    return YearOrderDeleteOut(deleted=deleted)


@router.get("/year-closing/order")
def get_year_order(year: int, row: int, document: str = ORDER_DOCUMENT,
                   username: str = Depends(require_user)) -> YearOrderOut:
    try:
        return year_order(year, row, document)
    except TimError as exc:
        logger.warning("Year-closing order (row %d, %s) for '%s' not read: %s", row, year, username, exc)
        raise HTTPException(exc.status_code, str(exc)) from None


@router.post("/year-closing/order")
def post_year_order(year: int, row: int, request: YearOrderIn,
                    username: str = Depends(require_user)) -> YearOrderOut:
    try:
        return make_year_order(year, row, request, username)
    except TimError as exc:
        logger.warning("Year-closing order (row %d, %s) by '%s' not made: %s", row, year, username, exc)
        raise HTTPException(exc.status_code, str(exc)) from None
    except Pb1EditError as exc:
        raise HTTPException(exc.status_code, str(exc)) from None


@router.delete("/year-closing/order")
def remove_year_order(year: int, row: int, document: str = ORDER_DOCUMENT,
                      username: str = Depends(require_user)) -> YearOrderDeleteOut:
    try:
        return delete_year_order(year, row, document, username)
    except TimError as exc:
        logger.warning("Deleting the year-closing order (row %d, %s) by '%s' failed: %s", row, year, username, exc)
        raise HTTPException(exc.status_code, str(exc)) from None
