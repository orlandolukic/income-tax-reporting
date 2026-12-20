"""Tasks of Predzaključne radnje that the app checks itself (user, 2026-12-20): what TiM ERP holds is
known from the stored reads, so the task follows it.

- `depreciation_book`: finished when the year is depreciated through 31.12. and every calculation
  (depreciation, write-off, correction) is booked;
- `depreciation_tax`: finished when the year has its tax depreciation calculation;
- `assets_books` ("Usaglasiti osnovna sredstva sa finansijama", user 2026-12-20): finished when Pregled
  sredstava shows no difference between the fixed assets program and the konta's analytic cards
  (`reconcile` in app/tim_assets.py): the register read completely and not empty, every konto's card
  fetched, every konto's balance equal to the program's sum, every asset agreeing ("ok"; written-off
  ones too).

`sync_tasks` runs after every read or change of what they depend on (calculations, the register, the
konto cards, the "Amortizacija do" date). It marks only an open task as finished
(`company_task.automatic`) and opens again only one it marked itself; a state set by a person stays.
Like every task, only in stage 1."""

from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.logging_config import get_logger
from app.models import (CompanyTask, CompanyYear, Pb1ReportState, PreclosingTask, TimAmortization, TimFixedAssets,
                        TimTaxDepreciation)

logger = get_logger(__name__)

BOOK, TAX, ASSETS = "depreciation_book", "depreciation_tax", "assets_books"


def _day(text: str) -> str:
    return date.fromisoformat(text[:10]).strftime("%d.%m.%Y.")


def book_state(data: dict | None) -> tuple[str | None, int]:
    """Of the stored calculations: the last day depreciated to (ISO) and how many are not booked."""
    calcs = (data or {}).get("obracuni") or []
    days = [str(c.get("datum") or "")[:10] for c in calcs
            if str(c.get("vrsta") or "").strip().casefold() == "amortizacija"]
    unbooked = sum(not str(c.get("status") or "").strip().casefold().startswith("knji") for c in calcs)
    return max((d for d in days if d), default=None), unbooked


def facts(session: Session, cy: CompanyYear) -> dict[str, tuple[bool, str]]:
    """Task code -> (finished, what TiM ERP holds); left out when it was never read."""
    found: dict[str, tuple[bool, str]] = {}
    book = session.get(TimAmortization, cy.id)
    if book is not None:
        until, unbooked = book_state(book.data)
        text = f"Obračunato do {_day(until)}" if until else "Nema obračuna"
        if unbooked:
            text += f" · nije proknjiženo: {unbooked}"
        found[BOOK] = (until is not None and until >= f"{cy.year}-12-31" and not unbooked, text)
    tax = session.get(TimTaxDepreciation, cy.id)
    if tax is not None:
        made = bool(tax.data.get("obracuni"))
        found[TAX] = (made, "Obračunato" if made else "Nema obračuna")
    if session.get(TimFixedAssets, cy.id) is not None:
        found[ASSETS] = _assets_fact(session, cy)
    return found


def _assets_fact(session: Session, cy: CompanyYear) -> tuple[bool, str]:
    """Whether the fixed assets agree with the books, as Pregled sredstava shows it."""
    from app.tim_assets import reconcile  # here: tim_assets is loaded after this module

    recon = reconcile(session, cy)
    if not recon.complete:
        return False, "Osnovna sredstva nisu preuzeta do kraja"
    if not recon.by_asset and not recon.rows:
        return False, "Nema osnovnih sredstava"
    missing = sorted({r.konto for r in recon.rows if r.card is None})
    if missing:
        return False, "Nisu preuzete kartice konta: " + ", ".join(missing)
    off = sum(b.status != "ok" for b in recon.by_asset.values()) + recon.without_konto
    konta = sum(r.difference is not None and abs(r.difference) >= 0.005 for r in recon.rows)
    if off or konta:
        parts = [f"sredstava: {off}"] if off else []
        parts += [f"konta: {konta}"] if konta else []
        return False, "Ne slaže se (" + ", ".join(parts) + ")"
    return True, "Slaže se sa finansijama"


def sync_tasks(session: Session, cy: CompanyYear, user: str) -> None:
    from app.stages import stage_of  # here: stages reads `facts` of this module

    session.flush()
    if stage_of(session.get(Pb1ReportState, cy.id)) != "pre":
        return
    known = facts(session, cy)
    for task in session.scalars(select(PreclosingTask).where(PreclosingTask.code.in_(known), PreclosingTask.active)):
        finished = known[task.code][0]
        state = session.get(CompanyTask, (cy.id, task.id))
        if finished and (state is None or state.status == "open"):
            state = state or CompanyTask(company_year_id=cy.id, task_id=task.id, note="")
            state.status, state.automatic = "done", True
        elif not finished and state is not None and state.automatic:
            state.status, state.automatic = "open", False
            if not state.note:
                session.delete(state)
                logger.info("Task %s of row %d (%s) open again", task.code, cy.source_row, cy.year)
                continue
        else:
            continue
        state.changed_by, state.changed_at = user, datetime.now(timezone.utc)
        session.add(state)
        logger.info("Task %s of row %d (%s) set to '%s' automatically", task.code, cy.source_row, cy.year, state.status)
