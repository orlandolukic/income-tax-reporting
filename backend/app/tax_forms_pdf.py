"""The tax depreciation forms OA, OA-1 and POA as PDF files (user, 2026-12-20), in the layout of
TiM ERP's own prints of them: black on white, A4 landscape (OA, OA-1) or portrait (POA)."""

import io

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.pb1_pdf import APP_NAME, FONT, FONT_BOLD, _digits, _register_fonts, escape

BLACK = colors.black
MARGIN = 10 * mm
ALIGN = {"l": TA_LEFT, "c": TA_CENTER, "r": TA_RIGHT}


def _p(text: object, size: float = 8, align: str = "l", bold: bool = False) -> Paragraph:
    """A paragraph of plain text (escaped); a new line breaks it."""
    style = ParagraphStyle("f", fontName=FONT_BOLD if bold else FONT, fontSize=size, leading=size * 1.22,
                           alignment=ALIGN[align], textColor=BLACK)
    return Paragraph(escape(str(text)).replace("\n", "<br/>"), style)


def _amount(value: float | None) -> str:
    return "" if value is None else ("-" if value < 0 else "") + _digits(value, 2)


def _grid(rows: list[list], widths: list[float], header_rows: int, size: float, *extra) -> Table:
    table = Table(rows, colWidths=widths, repeatRows=header_rows)
    table.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.6, BLACK), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("FONT", (0, 0), (-1, -1), FONT, size, size * 1.22), ("TEXTCOLOR", (0, 0), (-1, -1), BLACK),
        ("ALIGN", (0, 0), (-1, -1), "RIGHT"),
        ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5), *extra,
    ]))
    return table


def _head(form: str, data, company: str, pib: str | None, width: float) -> Table:
    lines = [("PIB:", pib), ("Naziv obveznika:", company), ("Sedište:", data.seat), ("Opština:", data.municipality)]
    rows = [[_p(label), _p(value or ""), _p(f"Obrazac {form}", 11, "r", True) if i == 0 else ""]
            for i, (label, value) in enumerate(lines)]
    table = Table(rows, colWidths=[26 * mm, width - 76 * mm, 50 * mm])
    table.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                               ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 2),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
    return table


def _signatures(left: str, right: str, width: float, side: float, size: float, above: tuple[bool, bool],
                room: float = 11 * mm) -> Table:
    """Two signature lines; `above`: the text stands above its line, not below it;
    `room`: the height above the lines (a text above its line and the space to sign under it)."""
    gap = width - 2 * side - 14 * mm
    texts = (left, right)
    rows = [["", *[x for pair in ((_p(texts[i], size, "c") if above[i] else "", "") for i in (0, 1)) for x in pair]],
            ["", *[x for pair in (("" if above[i] else _p(texts[i], size, "c"), "") for i in (0, 1)) for x in pair]]]
    table = Table(rows, colWidths=[7 * mm, side, gap, side, 7 * mm], rowHeights=[room, 7 * mm])
    table.setStyle(TableStyle([("LINEBELOW", (c, 0), (c, 0), 0.7, BLACK) for c in (1, 3)]
                              + [("VALIGN", (0, 0), (-1, -1), "TOP")]))
    return table


def _head_cells(*texts: str) -> list[Paragraph]:
    return [_p(t, 7.5, "c", True) if t else "" for t in texts]


def _oa(year: int, data, company: str, pib: str | None, width: float) -> list:
    sums = data.sums["groups"]
    rows = [
        _head_cells("Broj grupe", "Početni saldo grupe", "Pribavljena sredstva koja se stavljaju u upotrebu",
                    "Otuđena sredstva tokom godine", "Neotpisana vrednost\n(2+3-4)", "Stopa\n%", "Amortizacija\n(5x6)",
                    "Neotpisana vrednost na kraju godine\n(5-7)"),
        _head_cells(*map(str, range(1, 9))),
        *[[r.group, *map(_amount, (r.opening, r.acquired, r.disposed, r.net, r.rate, r.depreciation, r.net_end))]
          for r in data.groups],
        ["Ukupno:", *(_amount(sums[c]) for c in ("opening", "acquired", "disposed", "net")), "",
         _amount(sums["depreciation"]), _amount(sums["net_end"])],
    ]
    return [
        _head("OA", data, company, pib, width), Spacer(1, 5 * mm),
        _p("OBRAČUN PORESKE AMORTIZACIJE STALNIH SREDSTAVA", 15, "c", True), Spacer(1, 2 * mm),
        _p(f"GODINA: {year}", 10.5, "c", True), Spacer(1, 2 * mm),
        _grid(rows, [width / 8] * 8, 2, 8, ("ALIGN", (0, 2), (0, -2), "CENTER")),
        KeepTogether([Spacer(1, 4 * mm), _signatures("Šef računovodstva", "DIREKTOR", width, 70 * mm, 8, (False, False))]),
    ]


def _oa1(year: int, data, company: str, pib: str | None, width: float) -> list:
    sums = data.sums["group_one"]
    spans = [("SPAN", (c, 0), (c, 1)) for c in (0, 1, 5, 6, 7)] + [("SPAN", (2, 0), (4, 0)), ("SPAN", (8, 0), (9, 0))]
    rows = [
        _head_cells("Red. broj", "Stalna sredstva", "Stalna sredstva", "", "", "Broj meseci korišćenja", "Stopa\n%",
                    "Obračunata amortizacija\n(3x7x6/12)", "Stalna sredstva", ""),
        _head_cells("", "", "Nabavna vrednost", "Ispravka vrednosti", "Neotpisana vrednost\n(3-4)", "", "", "",
                    "Ispravka vrednosti\n(4+8)", "Neotpisana vrednost\n(3-9)"),
        _head_cells(*map(str, range(1, 11))),
        *[[str(i), _p(r.name), _amount(r.purchase), _amount(r.correction_start), _amount(r.net_start), "" if r.months is None else str(r.months),
           _amount(r.rate), _amount(r.depreciation), _amount(r.correction_end), _amount(r.net_end)]
          for i, r in enumerate(data.group_one, 1)],
        ["Stanje na dan: ____________________", "",
         *(_amount(sums[c]) for c in ("purchase", "correction_start", "net_start")), "", "",
         *(_amount(sums[c]) for c in ("depreciation", "correction_end", "net_end"))],
    ]
    parts = (4.4, 25.6, 9.2, 9.2, 9.2, 8, 5.6, 9.6, 9.2, 10)
    return [
        _head("OA-1", data, company, pib, width), Spacer(1, 5 * mm),
        _p("OBRAČUN PORESKE AMORTIZACIJE ZA PRVU AMORTIZACIONU GRUPU\nNEKRETNINE – POSLOVNI OBJEKTI", 15, "c", True),
        Spacer(1, 2 * mm), _p(f"GODINA: {year}", 10.5, "c", True), Spacer(1, 2 * mm),
        _grid(rows, [width * p / 100 for p in parts], 3, 8, *spans, ("ALIGN", (0, 3), (0, -1), "CENTER"),
              ("SPAN", (0, -1), (1, -1)), ("ALIGN", (0, -1), (1, -1), "LEFT")),
        KeepTogether([Spacer(1, 4 * mm),
                      _signatures("(datum obračuna)", "obračunao", width, 70 * mm, 8, (False, True))]),
    ]


def _poa(year: int, data, width: float) -> list:
    lines = [
        ("Iznos amortizacije koji se priznaje kao rashod u poreskom periodu", data.totals.poa_assets),
        ("Iznos razlike između neotpisane poreske i neotpisane računovodstvene vrednosti stalnih sredstava, "
         "utvrđen u skladu sa članom 3. stav 7. ovog pravilnika", data.net_difference),
        ("Ukupan iznos amortizacije koji se priznaje kao rashod u poreskom periodu (1+2)", data.totals.poa),
    ]
    rows = [[_p(t, 10, "c") for t in ("Redni\nbroj", "Opis", "Iznos")],
            *[[f"{i}.", _p(text, 10), _amount(value)] for i, (text, value) in enumerate(lines, 1)]]
    return [
        Spacer(1, 14 * mm), _p("Obrazac POA", 12, "r", True), Spacer(1, 12 * mm),
        _p("Podaci o obračunatoj amortizaciji stalnih sredstava\nstečenih počev od 1. januara 2019. godine\n"
           f"za period od 01.01.{year}. do 31.12.{year}.", 12, "c", True),
        Spacer(1, 12 * mm),
        _grid(rows, [width * p / 100 for p in (15.8, 61.6, 22.6)], 1, 10, ("ALIGN", (0, 0), (0, -1), "CENTER"),
              ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 7)),
        KeepTogether([Spacer(1, 12 * mm), _signatures("Šef računovodstva", "Direktor", width, 63 * mm, 10, (True, True),
                                                         room=24 * mm)]),
    ]


def build_tax_form_pdf(form: str, data, company: str, pib: str | None, year: int) -> bytes:
    """`form`: "OA", "OA-1" or "POA"; `data`: a TaxDepreciationOut (app/tax_depreciation.py)."""
    _register_fonts()
    page = A4 if form == "POA" else landscape(A4)
    buffer = io.BytesIO()
    title = f"Obrazac {form} {year} {company}"
    doc = SimpleDocTemplate(buffer, pagesize=page, leftMargin=MARGIN, rightMargin=MARGIN, topMargin=MARGIN,
                            bottomMargin=MARGIN, title=title, author=APP_NAME, creator=APP_NAME, subject=f"Obrazac {form}")
    # The document's frame has 6 pt of padding on every side.
    width = doc.width - 12
    story = (_poa(year, data, width) if form == "POA"
             else (_oa if form == "OA" else _oa1)(year, data, company, pib, width))
    doc.build(story)
    return buffer.getvalue()
