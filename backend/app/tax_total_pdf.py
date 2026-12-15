"""The PDF of the submission step "Ukupna obaveza za porez" (user, 2026-12-15): the specification of
the total tax due of a PPDG-1S company (PPDG-1S and GPDG), the same amounts and notes as on the page
(app/gpdg.py tax_total), in the look of the PB-1 report (app/pb1_pdf.py)."""

import io
from datetime import datetime

from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.pb1_pdf import (
    BORDER,
    BRAND,
    BRAND_SOFT,
    GREEN,
    INK,
    MARGIN_BOTTOM,
    MARGIN_TOP,
    MARGIN_X,
    MUTED,
    PAGE,
    PPDG_APP_NAME,
    TEXT,
    TINT,
    WHITE,
    _canvas_class,
    _figure_strip,
    _page_decorator,
    _para,
    _register_fonts,
    _style,
    escape,
    format_value,
)

SIZE = 9.5


def _amount(value: float | None) -> str:
    return "—" if value is None else format_value(value, "#,##0.00", True)[0]


def _specification(data, width: float) -> Table:
    """The table of the page: per tax its items and total, then the total of both."""
    def row(label: str, base: str, rate: str, amount: str, bold: bool = False, color=TEXT, size: float = SIZE,
            amount_color=None) -> list:
        return [_para(label, size, bold, color=color), _para(base, size, bold, TA_RIGHT, color),
                _para(rate, size, bold, TA_RIGHT, color), _para(amount, size, bold, TA_RIGHT, amount_color or color)]

    rows = [row("Porez", "Osnovica", "Stopa", "Iznos poreza", True, WHITE)]
    commands = [
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("BACKGROUND", (0, 0), (-1, 0), INK),
        ("LEFTPADDING", (0, 0), (-1, -1), 6), ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LINEBELOW", (0, 0), (-1, -1), 0.35, BORDER), ("BOX", (0, 0), (-1, -1), 0.6, BORDER),
    ]
    for group in data.groups:
        commands.append(("BACKGROUND", (0, len(rows)), (-1, len(rows)), TINT))
        rows.append(row(group.title, "", "", "", True))
        for item in group.items:
            commands.append(("LEFTPADDING", (0, len(rows)), (0, len(rows)), 16))
            rows.append(row(item.label, _amount(item.base), "—" if item.rate is None else f"{item.rate:.0%}",
                            _amount(item.amount), amount_color=GREEN if (item.amount or 0) < 0 else None))
        rows.append(row(f"Ukupno {group.title}", "", "", _amount(group.total), True))
    last = len(rows)
    rows.append(row("Ukupna obaveza za porez", "", "", _amount(data.total), True, BRAND, 12))
    commands += [("BACKGROUND", (0, last), (-1, last), BRAND_SOFT), ("LINEABOVE", (0, last), (-1, last), 1.4, BRAND),
                 ("TOPPADDING", (0, last), (-1, last), 7), ("BOTTOMPADDING", (0, last), (-1, last), 7)]
    table = Table(rows, colWidths=[width - 45 * mm - 22 * mm - 50 * mm, 45 * mm, 22 * mm, 50 * mm], repeatRows=1)
    table.setStyle(TableStyle(commands))
    table.hAlign = "LEFT"
    return table


def _notes(data, year: int) -> list[str]:
    notes = [
        f"Iznosi su iz {'konačnog' if data.report == 'final' else 'preliminarnog'} PPDG-1S izveštaja i obračuna "
        "godišnjeg poreza na dohodak građana (GPDG).",
        "Već uplaćene akontacije nisu oduzete.",
        f"Mesečna akontacija za {year + 1}. godinu ({_amount(data.advance)}) nije deo ove obaveze.",
    ]
    if data.other_income == 0:
        notes.append("Drugi prihodi fizičkog lica nisu uneti: godišnji porez je računat samo na prihod od "
                     "samostalne delatnosti.")
    if data.wage_year is not None and data.wage_year != year:
        notes.append(f"GPDG je privremen: računat je po prosečnoj zaradi za {data.wage_year}. godinu.")
    return notes


def build_tax_total_pdf(data, company: str, pib: str | None, year: int) -> bytes:
    """`data`: a TaxTotalOut whose total is calculated."""
    _register_fonts()
    title = "Ukupna obaveza za porez"
    running = f"{title} · {year} · {company}"
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer, pagesize=PAGE, leftMargin=MARGIN_X, rightMargin=MARGIN_X, topMargin=MARGIN_TOP,
        bottomMargin=MARGIN_BOTTOM, title=f"{title} {year} {company}", author=PPDG_APP_NAME, subject=title, creator=PPDG_APP_NAME,
    )
    figures = [(group.title, _amount(group.total), False) for group in data.groups]
    figures.append(("Ukupno za plaćanje", _amount(data.total), BRAND))
    story = [
        _para(company, 22, True, color=INK),
        Spacer(1, 1.5 * mm),
        Paragraph(f"{title} &nbsp;·&nbsp; {year} &nbsp;·&nbsp; PIB {escape(pib or '-')}", _style(10, color=MUTED)),
        Spacer(1, 5 * mm),
        _figure_strip(figures, doc.width),
        Spacer(1, 5 * mm),
        _specification(data, doc.width),
        Spacer(1, 5 * mm),
        *(_para(f"•  {note}", 8, color=MUTED) for note in _notes(data, year)),
    ]
    generated = datetime.now().strftime("%d.%m.%Y. %H:%M")
    decorate = _page_decorator(running, PPDG_APP_NAME)
    doc.build(story, onFirstPage=decorate, onLaterPages=decorate,
              canvasmaker=_canvas_class(f"{PPDG_APP_NAME} · {running} · Napravljen {generated}"))
    return buffer.getvalue()
