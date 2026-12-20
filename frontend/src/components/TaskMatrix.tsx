import { useState } from "react";
import { Link } from "react-router";
import {
  changedText,
  klasaTitle,
  TASK_STATUSES,
  TaskNote,
  tasksByKlasa,
  TaskStatusButtons,
} from "@/components/PreClosingTasks";
import { companyUrl } from "@/components/CompanySteps";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  OPEN_TASK,
  useApi,
  useLoaded,
  type CompanyStage,
  type Task,
  type TaskState,
  type TaskStatus,
} from "@/hooks/use-stages";
import { cn } from "@/lib/utils";

type Matrix = { tasks: Task[]; states: Record<string, Record<string, TaskState>> };

const CELL: Record<TaskStatus, string> = {
  open: "",
  done: "bg-success/20 text-success",
  na: "bg-muted text-muted-foreground",
  problem: "bg-destructive/25 text-destructive",
};

/**
 * "Po zadacima" (user, 2026-12-20: like the office's tracking table): the companies of stage 1 down, every
 * task across, a colour per state; a click on a cell sets the state and the note.
 */
export function TaskMatrix({
  year,
  companies,
  onChanged,
}: {
  year: number;
  companies: CompanyStage[];
  onChanged: () => void; // a task's state changed: the progress of the companies too
}) {
  const api = useApi();
  const { data, error, reload, setData } = useLoaded<Matrix>(`/api/reporting-years/${year}/task-matrix`);
  const [target, setTarget] = useState<{ company: CompanyStage; task: Task } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  if (error && !data)
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!data) return <Skeleton className="h-96 w-full" />;
  const stateOf = (row: number, task: number) => data.states[row]?.[task] ?? OPEN_TASK;

  const save = async (change: Partial<Pick<TaskState, "status" | "note">>) => {
    if (!target) return;
    const { row } = target.company;
    const id = target.task.id;
    const next = { ...stateOf(row, id), ...change };
    const put = (state: TaskState) =>
      setData((d) => ({ ...d, states: { ...d.states, [row]: { ...d.states[row], [id]: state } } }));
    put(next);
    setSaveError(null);
    try {
      await api(`/api/reporting-years/${year}/companies/${row}/tasks/${id}`, "PUT", {
        status: next.status,
        note: next.note,
      });
      onChanged();
    } catch (err) {
      setSaveError((err as Error).message);
    }
    await reload();
  };

  const groups = tasksByKlasa(data.tasks);
  const current = target && stateOf(target.company.row, target.task.id);
  return (
    <>
      <div data-scroll="matrix" className="max-h-[calc(100svh-8.25rem)] overflow-auto rounded-md border">
        <table className="border-separate border-spacing-0 text-sm">
          <thead className="bg-muted sticky top-0 z-20">
            <tr>
              <th rowSpan={2} className="bg-muted sticky left-0 z-10 w-56 min-w-56 border-r border-b px-2 py-1.5 text-start align-bottom font-medium">
                Naziv
              </th>
              {groups.map((g) => (
                <th key={g.klasa ?? "ostalo"} colSpan={g.tasks.length} className="border-r border-b px-1 py-1 text-xs font-semibold">
                  {klasaTitle(g.klasa)}
                </th>
              ))}
            </tr>
            <tr>
              {groups.flatMap((g) =>
                g.tasks.map((t, i) => (
                  <th
                    key={t.id}
                    title={t.konta ? `${t.title} (${t.konta})` : t.title}
                    className={cn("h-44 w-8 min-w-8 border-b px-0 py-1 align-bottom font-normal", i === g.tasks.length - 1 && "border-r")}
                  >
                    <span className="mx-auto line-clamp-2 max-h-42 rotate-180 text-start text-xs leading-tight [writing-mode:vertical-rl]">
                      {t.title}
                    </span>
                  </th>
                )),
              )}
            </tr>
          </thead>
          <tbody>
            {companies.map((c) => (
              <tr key={c.row} className="group">
                <th className="bg-background group-hover:bg-accent sticky left-0 z-10 w-56 min-w-56 border-r border-b px-2 py-1 text-start font-medium">
                  <Link to={companyUrl(year, c.row, c.stage)} className="underline-offset-4 hover:underline">
                    {c.name}
                  </Link>
                </th>
                {groups.flatMap((g) =>
                  g.tasks.map((t, i) => {
                    const state = stateOf(c.row, t.id);
                    const look = TASK_STATUSES.find((s) => s.value === state.status) ?? TASK_STATUSES[0];
                    return (
                      <td key={t.id} className={cn("border-b p-0.5", i === g.tasks.length - 1 && "border-r")}>
                        <button
                          type="button"
                          className={cn(
                            "hover:ring-ring flex h-6 w-full cursor-pointer items-center justify-center rounded-sm hover:ring-1",
                            CELL[state.status],
                          )}
                          aria-label={`${c.name}, ${t.title}: ${look.label}`}
                          title={`${t.title}: ${look.label}${state.note ? ` · ${state.note}` : ""}`}
                          onClick={() => {
                            setSaveError(null);
                            setTarget({ company: c, task: t });
                          }}
                        >
                          {state.status !== "open" ? (
                            <look.icon className="size-3.5" />
                          ) : (
                            state.note && <span className="bg-muted-foreground size-1.5 rounded-full" />
                          )}
                        </button>
                      </td>
                    );
                  }),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Dialog open={target !== null} onOpenChange={(open) => !open && setTarget(null)}>
        {target && current && (
          <DialogContent className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>{target.task.title}</DialogTitle>
              <DialogDescription>
                {target.company.name}
                {target.task.konta && ` · ${target.task.konta}`}
              </DialogDescription>
            </DialogHeader>
            {target.task.instructions && <p className="text-sm">{target.task.instructions}</p>}
            {saveError && (
              <Alert variant="destructive">
                <AlertDescription>{saveError}</AlertDescription>
              </Alert>
            )}
            <TaskStatusButtons value={current.status} label={target.task.title} onChange={(status) => void save({ status })} />
            <TaskNote value={current.note} label="Napomena" onSave={(note) => void save({ note })} />
            {current.changed_at && <p className="text-muted-foreground text-xs">{changedText(current)}</p>}
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
