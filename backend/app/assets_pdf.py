"""The PDF of Predzaključne radnje › Osnovna sredstva › "Pregled sredstava" (user, 2026-12-20): the
table of the page (PreClosingAssets.tsx) with its columns, marks and totals, in the order and with the
search shown on the page, in the look of the PB-1 report (app/pb1_pdf.py)."""

import io
import re
import unicodedata
from datetime import date, datetime

from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.platypus import Flowable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.pb1_pdf import (
    APP_NAME, BORDER, BRAND, BRAND_SOFT, FONT, FONT_BOLD, GREEN, INK, MARGIN_BOTTOM, MARGIN_TOP, MARGIN_X, MUTED, PAGE,
    PPDG_APP_NAME, RED, RED_BORDER, RED_SOFT, RULE, TEXT, TINT, WHITE, _canvas_class, _page_decorator, _para, _register_fonts,
    _style, escape, format_value,
)

SIZE = 7.2
RATE_BELOW = colors.HexColor("#fdecc0")  # the page's golden tint: the book rate is below the tax rate
RATE_ABOVE = RED_BORDER  # more severe: it is above the tax rate
STRIPE = colors.HexColor("#fafafa")
KINDS = ("nabavna", "ispravka")
SORT_KEYS = ("sifra", "naziv", "stopa", "poreska_stopa", "nabavna", "ispravka", "sadasnja", "knjige_nabavna",
             "knjige_ispravka", "knjige_sadasnja", "razlika", "veza")


# --- the rows as the page orders and filters them ---

def _search_text(value: object) -> str:
    """`searchText` of src/lib/search.ts: lower case, no diacritics, đ = dj, spaces collapsed."""
    text = unicodedata.normalize("NFD", str(value or "").lower().replace("đ", "dj"))
    return " ".join("".join(c for c in text if not "\u0300" <= c <= "\u036f").split())


def _matches(query: str, texts: list) -> bool:
    found = [_search_text(t) for t in texts]
    return any(query in t or ("dj" in query and query.replace("dj", "d") in t) for t in found)


# The browser's order of texts (Intl.Collator "sr-Latn", numeric, case and accents ignored).
_PUNCTUATION = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$"
_LETTERS = ["a", "b", "c", "č", "ć", "d", "dž", "đ", "e", "f", "g", "h", "i", "j", "k", "l", "lj", "m", "n", "nj", "o",
            "p", "q", "r", "s", "š", "t", "u", "v", "w", "x", "y", "z", "ž"]
_TOKENS = re.compile(r"\d+|dž|lj|nj|.", re.DOTALL)


def _text_key(value: object) -> list[tuple[int, int]]:
    key = []
    for token in _TOKENS.findall(unicodedata.normalize("NFC", str(value or "").lower())):
        if token.isdecimal():
            key.append((1, int(token)))
        elif token in _LETTERS:
            key.append((2, _LETTERS.index(token)))
        elif token in _PUNCTUATION:
            key.append((0, _PUNCTUATION.index(token)))
        else:
            base = unicodedata.normalize("NFD", token)[0]
            key.append((2, _LETTERS.index(base)) if base in _LETTERS else (3, ord(token)))
    return key


def _present(books) -> float | None:
    return None if books.nabavna is None or books.ispravka is None else round(books.nabavna - books.ispravka, 2)


def _differences(books) -> list[tuple[str, float]]:
    return [(p.kind, p.difference) for p in books.problems if p.difference is not None]


def _sort_value(asset: dict, b, key: str):
    """What the page's `sortValue` gives; None = empty, last in both orders."""
    size = sum(abs(d) for _, d in _differences(b))
    match key:
        case "sifra" | "naziv":
            return None if asset.get(key) is None else _text_key(asset[key])
        case "stopa":
            return asset.get("procenat_amortizacije")
        case "poreska_stopa":
            return asset.get("poreski_procenat")
        case "nabavna" | "ispravka" | "sadasnja":
            return getattr(b, f"program_{key}") or 0.0
        case "knjige_nabavna" | "knjige_ispravka":
            return getattr(b, key.removeprefix("knjige_"))
        case "knjige_sadasnja":
            return _present(b)
        case "razlika":
            return size if _differences(b) else 0.0 if b.status == "ok" else None
    return -1 - size if b.status == "off" else 1 if b.status == "ok" else 0


def in_filter(asset: dict, show: str) -> bool:
    """The page's filter: "active" (no date of write-off), "written_off" or "all"."""
    return show == "all" or bool(asset.get("datum_otpisa")) == (show == "written_off")


def shown_assets(assets: list[dict], by_asset: dict, sort: str, descending: bool, query: str,
                 show: str = "all") -> list[dict]:
    needle = _search_text(query)
    rows = [(a, _sort_value(a, by_asset[a["sifra"]], sort)) for a in assets
            if in_filter(a, show) and (not needle or _matches(needle, [a.get("sifra"), a.get("naziv")]))]
    known = sorted((r for r in rows if r[1] is not None), key=lambda r: r[1], reverse=descending)
    return [a for a, _ in known] + [a for a, value in rows if value is None]


def by_konto(assets: list[dict]) -> list[tuple[str, list[dict]]]:
    """The assets per konto of their purchase value (user, 2026-12-20), in the konto's order, without
    a konto last; inside a group they keep their order."""
    groups: dict[str, list[dict]] = {}
    for a in assets:
        groups.setdefault(str((a.get("konta") or {}).get("nabavna_vrednost") or "").strip(), []).append(a)
    return sorted(groups.items(), key=lambda g: (not g[0], g[0]))


# --- the report ---

def _amount(value: float | None) -> str:
    return "-" if value is None else format_value(value, "#,##0.00", True)[0]


def _rate(value: float | None) -> str:
    return "-" if value is None else f"{_amount(value)} %"


def _difference_text(items: list[tuple[str, float]]) -> str:
    return "\n".join(f"{'Nab.' if kind == 'nabavna' else 'Ispr.'}  {'+' if value > 0 else ''}{_amount(value)}"
                     for kind, value in items)


def _off(a: float | None, b: float | None) -> bool:
    return a is not None and b is not None and abs(a - b) >= 0.005


def _name(asset: dict) -> Paragraph:
    name = escape(str(asset.get("naziv") or ""))
    if not asset.get("datum_otpisa"):
        return Paragraph(name, _style(SIZE, True))
    day = ".".join(reversed(str(asset["datum_otpisa"])[:10].split("-")))
    return Paragraph(f"{name}<br/>Otpisano {day}.", _style(SIZE, color=RULE))


class LinkIcon(Flowable):
    """The page's icons of the column Veza (user, 2026-12-20): a circled check = agrees with the books,
    a warning triangle = does not; `count` (a konto's row) is written beside it."""

    ICON = 8.5  # pt

    def __init__(self, agrees: bool, color, count: int | None = None):
        super().__init__()
        self.agrees, self.color, self.text = agrees, color, "" if count is None else str(count)
        self.height = self.ICON
        self.width = self.ICON + (2.5 + pdfmetrics.stringWidth(self.text, FONT_BOLD, SIZE) if self.text else 0)

    def wrap(self, *_):
        return self.width, self.height

    def draw(self):
        c, s = self.canv, self.ICON
        c.setStrokeColor(self.color)
        c.setFillColor(self.color)
        c.setLineWidth(0.9)
        c.setLineCap(1)
        c.setLineJoin(1)
        path = c.beginPath()
        if self.agrees:
            c.circle(s / 2, s / 2, s / 2 - 0.5, stroke=1, fill=0)
            path.moveTo(s * 0.3, s * 0.5)
            path.lineTo(s * 0.45, s * 0.35)
            path.lineTo(s * 0.71, s * 0.64)
            c.drawPath(path, stroke=1, fill=0)
        else:
            path.moveTo(s / 2, s - 0.6)
            path.lineTo(s - 0.4, 0.8)
            path.lineTo(0.4, 0.8)
            path.close()
            c.drawPath(path, stroke=1, fill=0)
            c.line(s / 2, s * 0.64, s / 2, s * 0.4)
            c.circle(s / 2, s * 0.24, 0.5, stroke=0, fill=1)
        if self.text:
            c.setFont(FONT_BOLD, SIZE)
            c.drawString(s + 2.5, s / 2 - SIZE * 0.35, self.text)


def _sums(assets: list[dict], by_asset: dict) -> tuple[list[float], list[float], list[tuple[str, float]]]:
    """Of some assets: the program's and the books' three values, and the difference per value."""
    books = [by_asset[a["sifra"]] for a in assets]
    program = [round(sum(getattr(b, f"program_{k}") or 0.0 for b in books), 2) for k in (*KINDS, "sadasnja")]
    konta = [round(sum(getattr(b, k) or 0.0 for b in books), 2) for k in KINDS]
    konta.append(round(konta[0] - konta[1], 2))
    sums = [(k, round(sum(d for b in books for kind, d in _differences(b) if kind == k), 2)) for k in KINDS]
    return program, konta, [s for s in sums if s[1]]


def _rate_gap(asset: dict) -> float:
    """Book rate - tax rate, 0 when equal; no rate counts as 0."""
    gap = (asset.get("procenat_amortizacije") or 0.0) - (asset.get("poreski_procenat") or 0.0)
    return 0.0 if abs(gap) < 0.005 else gap


def _table(assets: list[dict], by_asset: dict, totals: bool, width: float, names: dict[str, str] | None) -> Table:
    """`names`: konto -> its name, to group the assets by konto; None = not grouped."""
    widths = [14 * mm, 0, 13 * mm, 13.5 * mm] + [22.5 * mm] * 6 + [28.5 * mm, 13 * mm]
    widths[1] = width - sum(widths)
    rows = [
        ["Šifra", "Naziv", "Stopa", "Poreska\nstopa", "Osnovna sredstva (program)", "", "",
         "Finansijsko knjigovodstvo (konta)", "", "", "Razlika", "Veza"],
        [*[""] * 4, *["Nabavna\nvrednost", "Ispravka\nvrednosti", "Sadašnja\nvrednost"] * 2, "", ""],
    ]
    style = [
        ("FONT", (0, 0), (-1, -1), FONT, SIZE, SIZE * 1.22), ("TEXTCOLOR", (0, 0), (-1, -1), TEXT),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("ALIGN", (2, 1), (10, -1), "RIGHT"), ("ALIGN", (11, 0), (11, -1), "CENTER"),
        ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
        ("FONT", (0, 0), (-1, 1), FONT_BOLD, SIZE, SIZE * 1.22), ("TEXTCOLOR", (0, 0), (-1, 1), WHITE),
        ("BACKGROUND", (0, 0), (-1, 1), INK), ("BACKGROUND", (7, 0), (9, 1), BRAND),
        *(("SPAN", (i, 0), (i, 1)) for i in range(4)), ("SPAN", (4, 0), (6, 0)), ("SPAN", (7, 0), (9, 0)),
        ("SPAN", (10, 0), (10, 1)), ("SPAN", (11, 0), (11, 1)),
        ("ALIGN", (2, 0), (3, 0), "RIGHT"), ("ALIGN", (4, 0), (9, 0), "CENTER"), ("ALIGN", (10, 0), (10, 0), "RIGHT"),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, BORDER), ("BOX", (0, 0), (-1, -1), 0.6, BORDER),
        ("ROWBACKGROUNDS", (0, 2), (-1, -1), [WHITE, STRIPE]), ("FONT", (0, 2), (0, -1), FONT_BOLD, SIZE + 0.8),
    ]

    def sum_row(label: str, of: list[dict], link: LinkIcon | str) -> int:
        program, konta, differences = _sums(of, by_asset)
        n = len(rows)
        rows.append([_para(label, SIZE, True), "", "", "", *map(_amount, program), *map(_amount, konta),
                     _difference_text(differences), link])
        style.extend([("SPAN", (0, n), (3, n)), ("FONT", (0, n), (-1, n), FONT_BOLD, SIZE),
                      ("BACKGROUND", (0, n), (-1, n), TINT), ("BACKGROUND", (7, n), (9, n), BRAND_SOFT),
                      ("LINEABOVE", (0, n), (-1, n), 1, RULE), ("TEXTCOLOR", (10, n), (10, n), RED)])
        style.extend(("TEXTCOLOR", (7 + i, n), (7 + i, n), RED) for i in range(3) if _off(konta[i], program[i]))
        return n

    def asset_row(a: dict) -> None:
        b, n = by_asset[a["sifra"]], len(rows)
        present, differences = _present(b), _differences(b)
        rows.append([
            a["sifra"], _name(a),
            _rate(a.get("procenat_amortizacije")), _rate(a.get("poreski_procenat")),
            _amount(b.program_nabavna), ("* " if b.excluded else "") + _amount(b.program_ispravka),
            _amount(b.program_sadasnja), _amount(b.nabavna), _amount(b.ispravka), _amount(present),
            _difference_text(differences) if differences else _amount(0) if b.status == "ok" else "-",
            "-" if b.status == "unknown" else LinkIcon(b.status == "ok", RULE if a.get("datum_otpisa") else
                                                       GREEN if b.status == "ok" else RED),
        ])
        if a.get("datum_otpisa"):  # faded, as on the page: no marks
            style.append(("TEXTCOLOR", (0, n), (-1, n), RULE))
            return
        gap = _rate_gap(a)
        if gap:
            style.extend([("BACKGROUND", (2, n), (3, n), RATE_ABOVE if gap > 0 else RATE_BELOW),
                          ("TEXTCOLOR", (2, n), (3, n), RED if gap > 0 else TEXT),
                          ("FONT", (2, n), (3, n), FONT_BOLD, SIZE)])
        pairs = ((7, b.nabavna, b.program_nabavna), (8, b.ispravka, b.program_ispravka), (9, present, b.program_sadasnja))
        for column, book, program in pairs:
            if _off(book, program):
                style.extend([("BACKGROUND", (column, n), (column, n), RED_SOFT),
                              ("TEXTCOLOR", (column, n), (column, n), RED),
                              ("FONT", (column, n), (column, n), FONT_BOLD, SIZE)])
        if b.status == "off":
            style.extend([("TEXTCOLOR", (10, n), (10, n), RED), ("FONT", (10, n), (10, n), FONT_BOLD, SIZE)])
    if names is None:
        for a in assets:
            asset_row(a)
    else:
        for konto, members in by_konto(assets):
            label = " · ".join(filter(None, [konto or "Bez konta", names.get(konto)]))
            unequal = sum(by_asset[a["sifra"]].status == "off" for a in members)
            n = sum_row(f"{label} ({len(members)})", members, LinkIcon(False, RED, unequal) if unequal else "")
            style.append(("NOSPLIT", (0, n), (-1, n + 1)))  # a heading is never the last row of a page
            for a in members:
                asset_row(a)
    if totals:
        sum_row(f"Ukupno ({len(assets)})", assets, "")
    # The two groups, and the columns outside them, apart.
    style += [("LINEAFTER", (column, 0), (column, -1), 1.2, RULE) for column in (3, 6, 9)]
    table = Table(rows, colWidths=widths, repeatRows=2)
    table.setStyle(TableStyle(style))
    table.hAlign = "LEFT"
    return table


def build_assets_pdf(register, recon, company: str, pib: str | None, form_type: str, year: int, sort: str = "veza",
                     descending: bool = False, query: str = "", show: str = "active",
                     group: bool = True) -> bytes:
    """`register`: an AssetsOut, `recon`: a ReconOut (app/tim_assets.py)."""
    _register_fonts()
    app_name = PPDG_APP_NAME if form_type == "ppdg" else APP_NAME
    title = "Pregled osnovnih sredstava"
    running = f"{title} · {year} · {company}"
    query = query.strip()
    assets = shown_assets(register.assets, recon.by_asset, sort, descending, query, show)
    of_filter = [a for a in register.assets if in_filter(a, show)]

    def day(value: date) -> str:
        return value.strftime("%d.%m.%Y.")

    facts = [title, str(year), f"PIB {pib or '-'}", f"Amortizacija do {day(recon.amortization_until)}"]
    if register.fetched_at is not None:
        facts.append(f"Preuzeto {register.fetched_at.astimezone():%d.%m.%Y. %H:%M}")
    notes = []
    hidden = len(register.assets) - len(of_filter)
    if show == "written_off":
        notes.append("Samo otpisana osnovna sredstva.")
    elif show == "active" and hidden:
        notes.append(f"Bez otpisanih osnovnih sredstava ({hidden}).")
    if query:
        notes.append(f"Pretraga „{query}”: {len(assets)} od {len(of_filter)}.")
    if not register.complete:
        notes.append("Spisak osnovnih sredstava nije potpuno preuzet.")
    notes.append("Razlika = knjige - program, posebno za nabavnu vrednost (Nab.) i ispravku vrednosti (Ispr.).")
    gaps = [_rate_gap(a) for a in assets if not a.get("datum_otpisa")]
    if any(gap > 0 for gap in gaps):
        notes.append("Crvene stope: knjigovodstvena je veća od poreske.")
    if any(gap < 0 for gap in gaps):
        notes.append("Žute stope: knjigovodstvena je manja od poreske.")
    if any(recon.by_asset[a["sifra"]].excluded for a in assets):
        notes.append("* Bez neproknjiženih obračuna amortizacije.")

    names = {r.konto: r.name for r in recon.rows if r.kind == "nabavna"}
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer, pagesize=PAGE, leftMargin=MARGIN_X, rightMargin=MARGIN_X, topMargin=MARGIN_TOP,
        bottomMargin=MARGIN_BOTTOM, title=f"{title} {year} {company}", author=app_name, subject=title, creator=app_name,
    )
    story = [
        _para(company, 18, True, color=INK),
        Spacer(1, 1.5 * mm),
        Paragraph(" &nbsp;·&nbsp; ".join(escape(f) for f in facts), _style(9.5, color=MUTED)),
        Spacer(1, 1.5 * mm),
        _para("  ".join(notes), 7.5, color=MUTED),
        Spacer(1, 3 * mm),
        _table(assets, recon.by_asset, not query, doc.width, names if group else None) if assets
        else _para("Nema osnovnih sredstava za prikaz.", 10, color=MUTED),
    ]
    decorate = _page_decorator(running, app_name)
    generated = datetime.now().strftime("%d.%m.%Y. %H:%M")
    doc.build(story, onFirstPage=decorate, onLaterPages=decorate,
              canvasmaker=_canvas_class(f"{app_name} · {running} · Napravljen {generated}"))
    return buffer.getvalue()
