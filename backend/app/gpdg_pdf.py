"""The PDF of the submission step "GPDG" (user, 2026-12-15): Godišnji porez na dohodak građana of a
PPDG-1S company's entrepreneur, the same amounts as on the page (app/gpdg.py): the key figures, the
person's data, the income per kind and the calculation; in the look of the PB-1 report."""

import io
from datetime import datetime

from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.pb1_pdf import (
    BORDER,
    BRAND,
    BRAND_SOFT,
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
    _section_header,
    _style,
    escape,
    format_value,
)

SIZE = 8.5


def _amount(value: float) -> str:
    return format_value(value + 0.0, "#,##0.00", True)[0]


def _base_style() -> list[tuple]:
    return [
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6), ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LINEBELOW", (0, 0), (-1, -1), 0.35, BORDER), ("BOX", (0, 0), (-1, -1), 0.6, BORDER),
    ]


def _income_table(data, width: float) -> Table:
    def cells(point: str, label: str, *amounts: str, bold: bool = False, color=TEXT) -> list:
        return [_para(point, SIZE, bold, TA_CENTER, color), _para(label, SIZE, bold, color=color),
                *(_para(a, SIZE, bold, TA_RIGHT, color) for a in amounts)]

    rows = [cells("Tačka", "Vrsta prihoda", "Prihod", "Plaćen porez", "Plaćeni doprinosi", "Neto", bold=True, color=WHITE)]
    for line in data.lines:
        rows.append(cells(line.point, line.label, _amount(line.amount), _amount(line.tax),
                          _amount(line.contributions) if line.has_contributions else "—", _amount(line.net)))
    rows.append(cells("", "Ukupno", *(_amount(sum(getattr(line, f) for line in data.lines))
                                      for f in ("amount", "tax", "contributions")), _amount(data.income_net), bold=True))
    table = Table(rows, colWidths=[14 * mm, width - 14 * mm - 4 * 36 * mm, *[36 * mm] * 4], repeatRows=1)
    table.setStyle(TableStyle([*_base_style(), ("BACKGROUND", (0, 0), (-1, 0), INK), ("BACKGROUND", (0, -1), (-1, -1), TINT)]))
    table.hAlign = "LEFT"
    return table


def _calculation_rows(data) -> list[tuple[str, str, float, bool]]:
    """(label, note, value, emphasized), as on the page (ResultTable in SubmissionGpdg.tsx)."""
    r, d = data.result, data.data
    rows = [("Zbir neto prihoda", "", r.income_net, False)]
    if d.under_40:
        rows.append(("Umanjenje za mlađe od 40 godina",
                     "Tri prosečne godišnje zarade, najviše do zbira prihoda iz tačaka 1–3 i 6b", -r.under_40_reduction, False))
    if d.contribution_refund:
        rows.append(("Povraćaj doprinosa", "", d.contribution_refund, False))
    dependents = f" + 15% × {d.dependents} za izdržavane članove" if d.dependents else ""
    rows += [
        ("Dohodak", "", r.income, True),
        ("Neoporezivi iznos", "Tri prosečne godišnje zarade", -r.non_taxable, False),
        ("Dohodak za oporezivanje", "", r.taxable_income, True),
        ("Lični odbici", "Ograničeno na 50% dohotka za oporezivanje" if r.deductions_limited
         else f"40% prosečne godišnje zarade za obveznika{dependents}", -r.deductions, False),
        ("Poreska osnovica", "", r.base, True),
        ("Porez 10%", f"Na osnovicu do šest prosečnih godišnjih zarada ({_amount(r.bracket)})", r.tax_lower, False),
        ("Porez 15%", "Na deo osnovice preko tog iznosa", r.tax_upper, False),
    ]
    if r.credit:
        rows.append(("Poreski kredit", "Ulaganje u alternativni investicioni fond", -r.credit, False))
    return rows


def _calculation_table(data, width: float) -> Table:
    commands = _base_style()
    rows = []
    for label, note, value, strong in _calculation_rows(data):
        if strong:
            commands.append(("BACKGROUND", (0, len(rows)), (-1, len(rows)), TINT))
        rows.append([_para(label, SIZE, strong), _para(note, SIZE - 1, color=MUTED),
                     _para(_amount(value), SIZE, strong, TA_RIGHT)])
    rows.append([_para("Godišnji porez za plaćanje", 12, True, color=BRAND), "",
                 _para(_amount(data.result.due), 12, True, TA_RIGHT, BRAND)])
    commands += [("BACKGROUND", (0, -1), (-1, -1), BRAND_SOFT), ("LINEABOVE", (0, -1), (-1, -1), 1.4, BRAND),
                 ("SPAN", (0, -1), (1, -1)), ("TOPPADDING", (0, -1), (-1, -1), 6), ("BOTTOMPADDING", (0, -1), (-1, -1), 6)]
    table = Table(rows, colWidths=[75 * mm, width - 125 * mm, 50 * mm])
    table.setStyle(TableStyle(commands))
    table.hAlign = "LEFT"
    return table


def _notes(data, year: int, source_note: str | None) -> list[str]:
    d = data.data
    wage = f"Prosečna godišnja zarada po zaposlenom: {_amount(data.average_wage)}"
    if data.average_wage_year is None:
        wage += " (uneto ručno)."
    else:
        wage += f" (Republički zavod za statistiku, {data.average_wage_year}. godina)."
    notes = [
        f"{'Rezident' if d.resident else 'Nerezident'}; {'mlađi' if d.under_40 else 'nije mlađi'} od 40 godina na dan "
        f"31.12.{year}; izdržavani članovi porodice: {d.dependents}.",
        wage,
        source_note if source_note is not None else
        f"Prihod od samostalne delatnosti i porez na njega su iz {'konačnog' if data.report == 'final' else 'preliminarnog'} "
        "PPDG-1S izveštaja.",
    ]
    if d.fund_investment:
        notes.append(f"Ulaganje u alternativni investicioni fond: {_amount(d.fund_investment)}.")
    if data.average_wage_year is not None and data.average_wage_year != year:
        notes.append(f"Obračun je privremen: prosečna zarada za {year}. godinu još nije objavljena.")
    if data.result.taxable_income == 0:
        notes.append("Dohodak nije veći od neoporezivog iznosa: godišnji porez na dohodak građana se ne plaća.")
    return notes


def build_gpdg_pdf(data, company: str, pib: str | None, year: int, *, source_note: str | None = None,
                   show_pib: bool = True) -> bytes:
    """`data`: a GpdgOut (or the calculator's GpdgCalcOut) with a result (the average wage is known).
    The calculator (app/gpdg_calculator.py) gives its own `source_note` and no PIB."""
    _register_fonts()
    title = "Godišnji porez na dohodak građana"
    running = f"GPDG · {year} · {company}"
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer, pagesize=PAGE, leftMargin=MARGIN_X, rightMargin=MARGIN_X, topMargin=MARGIN_TOP,
        bottomMargin=MARGIN_BOTTOM, title=f"GPDG {year} {company}", author=PPDG_APP_NAME, subject=title, creator=PPDG_APP_NAME,
    )
    r = data.result
    figures = [("Dohodak", _amount(r.income), False), ("Neoporezivi iznos", _amount(r.non_taxable), False),
               ("Poreska osnovica", _amount(r.base), False), ("Godišnji porez za plaćanje", _amount(r.due), BRAND)]
    story = [
        _para(company, 22, True, color=INK),
        Spacer(1, 1.5 * mm),
        Paragraph(f"{title} (GPDG) &nbsp;·&nbsp; {year}" + (f" &nbsp;·&nbsp; PIB {escape(pib or '-')}" if show_pib else ""),
                  _style(10, color=MUTED)),
        Spacer(1, 4 * mm),
        _figure_strip(figures, doc.width),
        Spacer(1, 4 * mm),
        *(_para(f"•  {note}", 8, color=MUTED) for note in _notes(data, year, source_note)),
        Spacer(1, 4 * mm),
        _section_header(1, "Prihodi fizičkog lica", doc.width),
        Spacer(1, 3 * mm),
        _income_table(data, doc.width),
        Spacer(1, 6 * mm),
        KeepTogether([
            _section_header(2, "Obračun godišnjeg poreza", doc.width), Spacer(1, 3 * mm), _calculation_table(data, doc.width),
        ]),
    ]
    generated = datetime.now().strftime("%d.%m.%Y. %H:%M")
    decorate = _page_decorator(running, PPDG_APP_NAME)
    doc.build(story, onFirstPage=decorate, onLaterPages=decorate,
              canvasmaker=_canvas_class(f"{PPDG_APP_NAME} · {running} · Napravljen {generated}"))
    return buffer.getvalue()
