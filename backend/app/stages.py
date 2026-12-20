"""The stages of a company year and the tasks of the first one (user, 2026-12-20).

Every company year goes through four stages, shown as the tabs of Home:

1. "pre": Predzaključne radnje, until a user finishes it (one company, or several at once). Open tasks
   are a warning on the page, never a block. The PB-1 / PPDG-1S form is read-only until then.
2. "form": the PB-1 / PPDG-1S form, until its final report is marked as done.
3. "closing": Zaključne radnje (the submission page), until the report is marked as submitted.
4. "done": Završeno.

Only the end of stage 1 is stored (pb1_report_state.preclosing_done_by/at); the rest follows from the
report's own steps, so Home can't disagree with them. Stage 1 is reopened only while the preliminary
report is not marked as done. Both are kept in the report history (pb1_report_event).

Tasks: one list for every year and company (preclosing_task, edited on Global Settings), and each company
year's state per task (company_task; no row = open). They change only in stage 1. The two depreciation
tasks are also marked by the app itself (app/task_auto.py).
"""
from collections import defaultdict
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.auth import require_user
from app.db import session_scope
from app.logging_config import get_logger
from app.models import CompanyTask, CompanyYear, Pb1Gpdg, Pb1ReportEvent, Pb1ReportState, PreclosingTask
from app.pb1 import simulations_under_way
from app.task_auto import facts, sync_tasks

logger = get_logger(__name__)

router = APIRouter(prefix="/api/reporting-years/{year}", tags=["stages"])
settings_router = APIRouter(prefix="/api/settings/tasks", tags=["settings"])

Stage = Literal["pre", "form", "closing", "done"]
Status = Literal["open", "done", "na", "problem"]
TYPE_LABELS = {"pdp": "PDP", "ppdg": "PPDG-1S"}


def stage_of(state: Pb1ReportState | None) -> Stage:
    if state is None:
        return "pre"
    if state.submitted_at is not None:
        return "done"
    if state.final_done_at is not None:
        return "closing"
    # A report marked as done is past the first stage, however it got there.
    return "form" if state.preclosing_done_at is not None or state.preliminary_done_at is not None else "pre"


class TaskOut(BaseModel):
    id: int
    code: str | None = None  # the app's own tasks
    klasa: int | None
    konta: str | None
    title: str
    instructions: str
    active: bool = True


class TaskState(BaseModel):
    status: Status = "open"
    note: str = ""
    automatic: bool = False  # marked by the app (app/task_auto.py)
    changed_by: str | None = None
    changed_at: datetime | None = None


class CompanyStage(BaseModel):
    row: int
    number: int  # position in the company list
    name: str
    pib: str | None
    referent: str | None
    office: str | None
    type: str  # PDP / PPDG-1S
    stage: Stage
    tasks_finished: int = 0  # done or not applicable
    tasks_problem: int = 0
    preclosing_done_by: str | None = None
    preclosing_done_at: datetime | None = None
    preliminary_done: bool = False
    gfi_done: bool = False
    final_created: bool = False
    simulations: list[str] = []  # the reports with a simulation under way
    overview_done: bool = False
    gpdg_done: bool = False
    tax_total_done: bool = False
    submitted_by: str | None = None
    submitted_at: datetime | None = None


class StagesOut(BaseModel):
    tasks_total: int
    companies: list[CompanyStage]


class CompanyTasksOut(BaseModel):
    stage: Stage
    preclosing_done_by: str | None = None
    preclosing_done_at: datetime | None = None
    can_reopen: bool
    tasks: list[TaskOut]
    states: dict[int, TaskState]  # task id -> state; left out = open
    facts: dict[str, str] = {}  # task code -> what TiM ERP holds for it


class TaskMatrixOut(BaseModel):
    tasks: list[TaskOut]
    states: dict[int, dict[int, TaskState]]  # row -> task id -> state


class TaskStateIn(BaseModel):
    status: Status
    note: str = Field(default="", max_length=2000)


class RowsIn(BaseModel):
    rows: list[int] = Field(min_length=1)


class RowsOut(BaseModel):
    changed: int


class TaskIn(BaseModel):
    klasa: int | None = Field(default=None, ge=0, le=9)
    konta: str | None = Field(default=None, max_length=100)
    title: str = Field(max_length=200)
    instructions: str = Field(default="", max_length=2000)
    active: bool = True


class TaskDeleteOut(BaseModel):
    deleted: bool  # False: some company has a state for it, so it was only switched off


def _tasks(session: Session, active_only: bool = True) -> list[PreclosingTask]:
    query = select(PreclosingTask).order_by(
        PreclosingTask.klasa.nulls_last(), PreclosingTask.position, PreclosingTask.id)
    return list(session.scalars(query.where(PreclosingTask.active) if active_only else query))


def _task_out(task: PreclosingTask) -> TaskOut:
    return TaskOut(id=task.id, code=task.code, klasa=task.klasa, konta=task.konta, title=task.title, instructions=task.instructions,
                   active=task.active)


def _task_state(state: CompanyTask) -> TaskState:
    return TaskState(status=state.status, note=state.note, automatic=state.automatic, changed_by=state.changed_by,
                     changed_at=state.changed_at)


def _companies(session: Session, year: int) -> list[CompanyYear]:
    return list(session.scalars(
        select(CompanyYear).where(CompanyYear.year == year, CompanyYear.active).order_by(CompanyYear.source_row).options(
            joinedload(CompanyYear.company), joinedload(CompanyYear.referent), joinedload(CompanyYear.office)
        )
    ))


def _company(session: Session, year: int, row: int) -> CompanyYear:
    cy = session.scalar(select(CompanyYear).where(
        CompanyYear.year == year, CompanyYear.source_row == row, CompanyYear.active))
    if cy is None:
        raise HTTPException(404, f"U godini {year} nema firme u redu {row}.")
    return cy


@router.get("/stages")
def get_stages(year: int, username: str = Depends(require_user)) -> StagesOut:
    """Every company of the year with its stage (Home)."""
    simulations = simulations_under_way(year)
    with session_scope() as session:
        companies = _companies(session, year)
        ids = [cy.id for cy in companies]
        states = {s.company_year_id: s for s in session.scalars(
            select(Pb1ReportState).where(Pb1ReportState.company_year_id.in_(ids)))}
        gpdg = {g.company_year_id: g for g in session.scalars(select(Pb1Gpdg).where(Pb1Gpdg.company_year_id.in_(ids)))}
        counts: dict[int, dict[str, int]] = defaultdict(dict)
        for cy_id, status, count in session.execute(
            select(CompanyTask.company_year_id, CompanyTask.status, func.count())
            .join(PreclosingTask, PreclosingTask.id == CompanyTask.task_id)
            .where(CompanyTask.company_year_id.in_(ids), PreclosingTask.active)
            .group_by(CompanyTask.company_year_id, CompanyTask.status)
        ):
            counts[cy_id][status] = count
        total = session.scalar(select(func.count()).select_from(PreclosingTask).where(PreclosingTask.active)) or 0
        out = []
        for number, cy in enumerate(companies, 1):
            state, person, tasks = states.get(cy.id), gpdg.get(cy.id), counts.get(cy.id, {})
            out.append(CompanyStage(
                row=cy.source_row, number=number, name=cy.name, pib=cy.company.pib,
                referent=cy.referent.name if cy.referent else None, office=cy.office.name if cy.office else None,
                type=TYPE_LABELS.get(cy.form_type, "PDP"), stage=stage_of(state),
                tasks_finished=tasks.get("done", 0) + tasks.get("na", 0), tasks_problem=tasks.get("problem", 0),
                preclosing_done_by=state.preclosing_done_by if state else None,
                preclosing_done_at=state.preclosing_done_at if state else None,
                preliminary_done=state is not None and state.preliminary_done_at is not None,
                gfi_done=state is not None and state.gfi_done_at is not None,
                final_created=state is not None and state.final_created_at is not None,
                simulations=simulations.get(cy.source_row, []),
                overview_done=state is not None and state.overview_done_at is not None,
                gpdg_done=person is not None and person.done_at is not None,
                tax_total_done=person is not None and person.total_done_at is not None,
                submitted_by=state.submitted_by if state else None, submitted_at=state.submitted_at if state else None,
            ))
        return StagesOut(tasks_total=total, companies=out)


def _set_preclosing(year: int, rows: list[int], done: bool, user: str) -> int:
    """Finishes or reopens stage 1 of the companies, all or none; how many were changed."""
    now = datetime.now(timezone.utc)
    changed = 0
    with session_scope() as session:
        found = {cy.source_row: cy for cy in session.scalars(
            select(CompanyYear).where(CompanyYear.year == year, CompanyYear.active, CompanyYear.source_row.in_(rows)))}
        missing = sorted(set(rows) - set(found))
        if missing:
            raise HTTPException(404, f"U godini {year} nema firme u redu {missing[0]}.")
        for cy in found.values():
            state = session.get(Pb1ReportState, cy.id)
            if (stage_of(state) != "pre") == done:
                continue  # already there
            if done:
                state = state or Pb1ReportState(company_year_id=cy.id)
                state.preclosing_done_by, state.preclosing_done_at = user, now
                session.add(state)
            else:
                if state.preliminary_done_at is not None:
                    raise HTTPException(
                        409, f"{cy.name}: preliminarni izveštaj je označen kao gotov. Najpre ga otključajte.")
                state.preclosing_done_by = state.preclosing_done_at = None
            session.add(Pb1ReportEvent(company_year_id=cy.id, happened_at=now, happened_by=user,
                                       event="preclosing_done" if done else "preclosing_reopened"))
            changed += 1
    logger.info("Predzaključne radnje of %d companies (%s) %s by '%s': rows %s", changed, year,
                "finished" if done else "reopened", user, sorted(found))
    return changed


@router.post("/stages/preclosing-done")
def post_preclosing_done(year: int, body: RowsIn, username: str = Depends(require_user)) -> RowsOut:
    return RowsOut(changed=_set_preclosing(year, body.rows, True, username))


@router.post("/stages/preclosing-reopen")
def post_preclosing_reopen(year: int, body: RowsIn, username: str = Depends(require_user)) -> RowsOut:
    return RowsOut(changed=_set_preclosing(year, body.rows, False, username))


@router.get("/task-matrix")
def get_task_matrix(year: int, username: str = Depends(require_user)) -> TaskMatrixOut:
    """The state of every task of every company of the year (Home, "Po zadacima")."""
    with session_scope() as session:
        rows = {cy.id: cy.source_row for cy in _companies(session, year)}
        states: dict[int, dict[int, TaskState]] = defaultdict(dict)
        for state in session.scalars(select(CompanyTask).where(CompanyTask.company_year_id.in_(list(rows)))):
            states[rows[state.company_year_id]][state.task_id] = _task_state(state)
        return TaskMatrixOut(tasks=[_task_out(t) for t in _tasks(session)], states=states)


@router.get("/companies/{row}/tasks")
def get_company_tasks(year: int, row: int, username: str = Depends(require_user)) -> CompanyTasksOut:
    with session_scope() as session:
        cy = _company(session, year, row)
        # The automatic tasks follow what is stored now, also when a person set one open (user, 2026-12-20).
        sync_tasks(session, cy, username)
        state = session.get(Pb1ReportState, cy.id)
        stage = stage_of(state)
        return CompanyTasksOut(
            stage=stage,
            preclosing_done_by=state.preclosing_done_by if state else None,
            preclosing_done_at=state.preclosing_done_at if state else None,
            can_reopen=stage == "form" and state.preliminary_done_at is None,
            tasks=[_task_out(t) for t in _tasks(session)],
            states={s.task_id: _task_state(s) for s in session.scalars(
                select(CompanyTask).where(CompanyTask.company_year_id == cy.id))},
            facts={code: text for code, (_, text) in facts(session, cy).items()},
        )


@router.put("/companies/{row}/tasks/{task_id}")
def put_company_task(year: int, row: int, task_id: int, body: TaskStateIn,
                     username: str = Depends(require_user)) -> TaskState:
    with session_scope() as session:
        cy = _company(session, year, row)
        if stage_of(session.get(Pb1ReportState, cy.id)) != "pre":
            raise HTTPException(409, "Predzaključne radnje su završene. Za izmenu zadataka ih ponovo otvorite.")
        task = session.get(PreclosingTask, task_id)
        if task is None or not task.active:
            raise HTTPException(404, "Zadatak više ne postoji. Osvežite stranicu.")
        state = session.get(CompanyTask, (cy.id, task_id))
        note = body.note.strip()
        logger.info("Task %d of row %d (%s) set to '%s' by '%s'", task_id, row, year, body.status, username)
        if body.status == "open" and not note:
            if state is not None:
                session.delete(state)
            return TaskState()
        state = state or CompanyTask(company_year_id=cy.id, task_id=task_id, automatic=False)
        # A note alone doesn't make an automatic state the user's own.
        state.automatic = state.automatic and body.status == state.status
        state.status, state.note = body.status, note
        state.changed_by, state.changed_at = username, datetime.now(timezone.utc)
        session.add(state)
        return _task_state(state)


# --- the task list (Global Settings) -------------------------------------------------------------


def _fill(task: PreclosingTask, body: TaskIn) -> None:
    title = " ".join(body.title.split())
    if not title:
        raise HTTPException(422, "Naziv zadatka je obavezan.")
    task.title, task.klasa, task.active = title, body.klasa, body.active
    task.konta = " ".join((body.konta or "").split()) or None
    task.instructions = body.instructions.strip()


def _existing(session: Session, task_id: int) -> PreclosingTask:
    task = session.get(PreclosingTask, task_id)
    if task is None:
        raise HTTPException(404, "Zadatak više ne postoji. Osvežite stranicu.")
    return task


@settings_router.get("")
def get_tasks(username: str = Depends(require_user)) -> list[TaskOut]:
    with session_scope() as session:
        return [_task_out(t) for t in _tasks(session, active_only=False)]


@settings_router.post("")
def post_task(body: TaskIn, username: str = Depends(require_user)) -> TaskOut:
    with session_scope() as session:
        task = PreclosingTask(position=(session.scalar(select(func.max(PreclosingTask.position))) or 0) + 1)
        _fill(task, body)
        session.add(task)
        session.flush()
        logger.info("Task %d added by '%s': %s", task.id, username, task.title)
        return _task_out(task)


@settings_router.put("/{task_id}")
def put_task(task_id: int, body: TaskIn, username: str = Depends(require_user)) -> TaskOut:
    with session_scope() as session:
        task = _existing(session, task_id)
        _fill(task, body)
        logger.info("Task %d changed by '%s': %s", task_id, username, task.title)
        return _task_out(task)


@settings_router.delete("/{task_id}")
def delete_task(task_id: int, username: str = Depends(require_user)) -> TaskDeleteOut:
    """Deletes the task; one that some company has a state for is only switched off (nothing is lost)."""
    with session_scope() as session:
        task = _existing(session, task_id)
        used = session.scalar(
            select(CompanyTask.company_year_id).where(CompanyTask.task_id == task_id).limit(1)) is not None
        if used:
            task.active = False
        else:
            session.delete(task)
        logger.info("Task %d %s by '%s'", task_id, "switched off" if used else "deleted", username)
        return TaskDeleteOut(deleted=not used)
