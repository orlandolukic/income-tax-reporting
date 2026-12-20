import { useState } from "react";
import { Check, Circle, Loader2, LockOpen, Minus, TriangleAlert, type LucideIcon } from "lucide-react";
import { formatDateTime } from "@/components/Pb1ReportHistory";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { OPEN_TASK, type Task, type TaskState, type TaskStatus, type useCompanyTasks } from "@/hooks/use-stages";
import { cn } from "@/lib/utils";

export const TASK_STATUSES: { value: TaskStatus; label: string; icon: LucideIcon; on: string }[] = [
  { value: "open", label: "Otvoreno", icon: Circle, on: "bg-background text-foreground shadow-sm" },
  { value: "done", label: "Završeno", icon: Check, on: "bg-success/15 text-success" },
  { value: "na", label: "Nije primenljivo", icon: Minus, on: "bg-chart-2/15 text-chart-2" },
  { value: "problem", label: "Problem", icon: TriangleAlert, on: "bg-destructive/15 text-destructive" },
];

/** The tasks the app follows itself (app/task_auto.py) and where their work is done. */
const SUBTABS: Record<string, string> = { depreciation_book: "amortizacija", depreciation_tax: "poreska" };

export const klasaTitle = (klasa: number | null) => (klasa === null ? "Ostalo" : `Klasa ${klasa}`);

/** The tasks by konto class, in the list's order. */
export function tasksByKlasa(tasks: Task[]): { klasa: number | null; tasks: Task[] }[] {
  return [...new Set(tasks.map((t) => t.klasa))].map((klasa) => ({ klasa, tasks: tasks.filter((t) => t.klasa === klasa) }));
}

/** The four states of a task as one row of buttons. */
export function TaskStatusButtons({
  value,
  disabled,
  label,
  onChange,
}: {
  value: TaskStatus;
  disabled?: boolean;
  label: string;
  onChange: (status: TaskStatus) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="bg-muted flex w-fit rounded-md p-0.5">
      {TASK_STATUSES.map((s) => (
        <button
          key={s.value}
          type="button"
          role="radio"
          aria-checked={value === s.value}
          disabled={disabled}
          onClick={() => value !== s.value && onChange(s.value)}
          className={cn(
            "flex h-7 items-center gap-1 rounded px-2 text-xs font-medium whitespace-nowrap",
            value === s.value ? s.on : "text-muted-foreground",
            disabled ? "cursor-not-allowed" : value !== s.value && "hover:text-foreground",
          )}
        >
          <s.icon className="size-3.5" />
          {s.label}
        </button>
      ))}
    </div>
  );
}

/** A task's note, saved when the field is left (or on Enter). */
export function TaskNote({
  value,
  disabled,
  label,
  onSave,
}: {
  value: string;
  disabled?: boolean;
  label: string;
  onSave: (note: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    if (draft !== null && draft.trim() !== value) onSave(draft.trim());
    setDraft(null);
  };
  return (
    <Input
      className="h-8"
      placeholder={disabled ? "" : "Napomena"}
      aria-label={label}
      maxLength={2000}
      disabled={disabled}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

export const changedText = (state: TaskState) =>
  state.changed_at ? `${state.automatic ? "Automatski · " : ""}${state.changed_by} · ${formatDateTime(state.changed_at)}` : null;

/**
 * "Zadaci" of a company's Predzaključne radnje (user, 2026-12-20): the office's written instructions as a
 * checklist by konto class; each task open, finished, not applicable or a problem, with a note. The list
 * itself is edited on Global Settings. Read-only once the stage is finished.
 */
export function PreClosingTasks({
  tasks,
  onOpen,
}: {
  tasks: ReturnType<typeof useCompanyTasks>;
  onOpen: (subtab: string) => void; // shows the depreciation a task is about
}) {
  const { data, error, saveError, save } = tasks;
  if (error && !data)
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!data) return <Skeleton className="h-96 w-full" />;
  const locked = data.stage !== "pre";
  const stateOf = (t: Task) => data.states[t.id] ?? OPEN_TASK;
  const isFinished = (t: Task) => ["done", "na"].includes(stateOf(t).status);

  return (
    <div className="grid gap-5">
      {saveError && (
        <Alert variant="destructive">
          <AlertDescription>{saveError}</AlertDescription>
        </Alert>
      )}
      {data.tasks.length === 0 && (
        <p className="text-muted-foreground py-8 text-center text-sm">
          Nema zadataka. Lista se uređuje u Globalnim podešavanjima.
        </p>
      )}
      {tasksByKlasa(data.tasks).map((group) => (
        <section key={group.klasa ?? "ostalo"} className="overflow-hidden rounded-md border">
          <h3 className="bg-muted flex items-baseline gap-2 border-b px-3 py-2 text-sm font-semibold">
            {klasaTitle(group.klasa)}
            <span className="text-muted-foreground font-normal tabular-nums">
              {group.tasks.filter(isFinished).length} od {group.tasks.length}
            </span>
          </h3>
          {group.tasks.map((t) => {
            const state = stateOf(t);
            return (
              <div
                key={t.id}
                className={cn(
                  "grid items-center gap-x-4 gap-y-2 border-b px-3 py-2 last:border-b-0 lg:grid-cols-[minmax(0,1fr)_auto_14rem]",
                  state.status === "problem" && "bg-destructive/5",
                )}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {t.title}
                    {t.konta && (
                      <Badge variant="outline" className="font-mono font-normal">
                        {t.konta}
                      </Badge>
                    )}
                  </div>
                  {t.code && SUBTABS[t.code] && (
                    <button type="button" className="text-brand text-sm hover:underline" onClick={() => onOpen(SUBTABS[t.code!])}>
                      {data.facts[t.code] ?? "Otvori obračun"} →
                    </button>
                  )}
                  {t.instructions && <p className="text-muted-foreground text-sm">{t.instructions}</p>}
                </div>
                <TaskStatusButtons
                  value={state.status}
                  disabled={locked}
                  label={t.title}
                  onChange={(status) => save(t.id, { status })}
                />
                {/* Who and when has its own line from the start, so saving never moves the rows below. */}
                <div className="grid gap-0.5">
                  <TaskNote
                    value={state.note}
                    disabled={locked}
                    label={`Napomena: ${t.title}`}
                    onSave={(note) => save(t.id, { note })}
                  />
                  <p className="text-muted-foreground h-4 truncate text-xs">{changedText(state)}</p>
                </div>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

/**
 * The end of the stage: "Završi predzaključne radnje" (user, 2026-12-20: the user's decision; open tasks
 * and problems are listed before confirming, they don't block), then who finished it and "Ponovo otvori".
 */
export function FinishPreClosing({ tasks }: { tasks: ReturnType<typeof useCompanyTasks> }) {
  const { data, saving, setFinished } = tasks;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!data) return null;
  const finished = data.stage !== "pre";
  const open = data.tasks.filter((t) => (data.states[t.id] ?? OPEN_TASK).status === "open");
  const problems = data.tasks.filter((t) => data.states[t.id]?.status === "problem");
  const run = async () => {
    setAsking(false);
    setBusy(true);
    setError(null);
    try {
      await setFinished(!finished);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      {finished ? (
        <>
          <Badge variant="outline" className="border-success/40 bg-success/10 text-success gap-1.5 py-1">
            <Check className="size-3.5" />
            Predzaključne radnje su završene
            {data.preclosing_done_at && ` · ${formatDateTime(data.preclosing_done_at)}`}
          </Badge>
          {data.can_reopen && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setAsking(true)}>
              {busy ? <Loader2 className="animate-spin" /> : <LockOpen />}
              Ponovo otvori
            </Button>
          )}
        </>
      ) : (
        <Button disabled={busy || saving} onClick={() => setAsking(true)}>
          {busy ? <Loader2 className="animate-spin" /> : <Check />}
          Završi predzaključne radnje
        </Button>
      )}
      {error && <span className="text-destructive text-sm">{error}</span>}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {finished ? "Ponovo otvoriti predzaključne radnje?" : "Završiti predzaključne radnje?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {finished
                ? "Firma se vraća u prvu fazu. Obrazac se zaključava, a uneti iznosi ostaju sačuvani."
                : "Firma prelazi u sledeću fazu i obrazac može da se popunjava. Zadaci se posle toga ne menjaju, dok se radnje ponovo ne otvore."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {!finished && (open.length > 0 || problems.length > 0) && (
            <div className="grid max-h-60 gap-2 overflow-auto text-sm">
              {problems.length > 0 && (
                <div className="text-destructive">
                  <p className="font-semibold">Problemi: {problems.length}</p>
                  <ul className="list-disc pl-5">
                    {problems.map((t) => (
                      <li key={t.id}>
                        {t.title}
                        {data.states[t.id].note && `: ${data.states[t.id].note}`}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {open.length > 0 && (
                <div>
                  <p className="font-semibold">Otvoreni zadaci: {open.length}</p>
                  <ul className="text-muted-foreground list-disc pl-5">
                    {open.map((t) => (
                      <li key={t.id}>{t.title}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Otkaži</AlertDialogCancel>
            <AlertDialogAction onClick={() => void run()}>{finished ? "Ponovo otvori" : "Završi"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
