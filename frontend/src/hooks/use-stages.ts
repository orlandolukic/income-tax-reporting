import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/auth/AuthContext";
import { getLogger } from "@/logger";

const logger = getLogger("stages");

/** The stages of a company year (user, 2026-12-20; app/stages.py). */
export type Stage = "pre" | "form" | "closing" | "done";
export type TaskStatus = "open" | "done" | "na" | "problem";

export type Task = {
  id: number;
  code?: string | null; // the app's own tasks
  klasa: number | null;
  konta: string | null;
  title: string;
  instructions: string;
  active: boolean;
};
export type TaskState = { status: TaskStatus; note: string; automatic?: boolean; changed_by: string | null; changed_at: string | null };
export const OPEN_TASK: TaskState = { status: "open", note: "", changed_by: null, changed_at: null };

export type CompanyStage = {
  row: number;
  number: number;
  name: string;
  pib: string | null;
  referent: string | null;
  office: string | null;
  type: string;
  stage: Stage;
  tasks_finished: number;
  tasks_problem: number;
  preclosing_done_by: string | null;
  preclosing_done_at: string | null;
  preliminary_done: boolean;
  gfi_done: boolean;
  final_created: boolean;
  simulations: string[]; // the reports with a simulation under way
  overview_done: boolean;
  gpdg_done: boolean;
  tax_total_done: boolean;
  submitted_by: string | null;
  submitted_at: string | null;
};
export type Stages = { tasks_total: number; companies: CompanyStage[] };
export type CompanyTasks = {
  stage: Stage;
  preclosing_done_by: string | null;
  preclosing_done_at: string | null;
  can_reopen: boolean;
  tasks: Task[];
  states: Record<string, TaskState>;
  facts: Record<string, string>; // task code -> what TiM ERP holds for it
};

/** JSON requests to the API; throws an Error with the message to show (Serbian). */
export function useApi() {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  return useCallback(async <T,>(url: string, method = "GET", body?: unknown): Promise<T> => {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      logger.error(`${method} ${url} failed`, err);
      throw new Error("Nema veze sa serverom. Pokušajte ponovo.");
    }
    if (res.status === 401) {
      expired.current();
      throw new Error("Sesija je istekla.");
    }
    if (!res.ok) {
      const detail = (await res.json().catch(() => null))?.detail;
      logger.warning(`${method} ${url}: HTTP ${res.status}`);
      throw new Error(typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`);
    }
    return (await res.json()) as T;
  }, []);
}

/** Data of one GET address, loaded again by `reload` (the old data stays shown meanwhile). */
export function useLoaded<T>(url: string | null) {
  const api = useApi();
  const [loaded, setLoaded] = useState<{ url: string; data: T } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);
  const reload = useCallback(async () => {
    if (!url) return;
    const mine = ++run.current;
    try {
      const data = await api<T>(url);
      if (mine !== run.current) return;
      setLoaded({ url, data });
      setError(null);
    } catch (err) {
      if (mine === run.current) setError((err as Error).message);
    }
  }, [api, url]);
  useEffect(() => {
    void reload();
    return () => {
      run.current++;
    };
  }, [reload]);
  const setData = useCallback(
    (change: (data: T) => T) => setLoaded((now) => (now ? { ...now, data: change(now.data) } : now)),
    [],
  );
  // Never another address' data (e.g. of the year chosen before).
  return { data: loaded && loaded.url === url ? loaded.data : null, error, reload, setData };
}

/**
 * The tasks of a company's "Predzaključne radnje". Changes show at once and are sent one after the other,
 * each with the task's latest state; a refused one brings back what the server has. `settled` waits for them.
 */
export function useCompanyTasks(year: number, row: number) {
  const api = useApi();
  const base = `/api/reporting-years/${year}`;
  const { data, error, reload, setData } = useLoaded<CompanyTasks>(`${base}/companies/${row}/tasks`);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  // What is shown right now, also between two changes made before the page is drawn again.
  const latest = useRef(data);
  useEffect(() => {
    latest.current = data;
  }, [data]);

  const save = (taskId: number, change: Partial<Pick<TaskState, "status" | "note">>) => {
    const now = latest.current;
    if (!now) return;
    const next = { ...(now.states[taskId] ?? OPEN_TASK), ...change };
    latest.current = { ...now, states: { ...now.states, [taskId]: next } };
    setData((d) => ({ ...d, states: { ...d.states, [taskId]: next } }));
    setSaving((n) => n + 1);
    queue.current = queue.current.then(async () => {
      try {
        const saved = await api<TaskState>(`${base}/companies/${row}/tasks/${taskId}`, "PUT", {
          status: next.status,
          note: next.note,
        });
        setSaveError(null);
        setData((d) => {
          const shown = d.states[taskId];
          // Changed again meanwhile: the newer state is on its way.
          if (shown && (shown.status !== next.status || shown.note !== next.note)) return d;
          return { ...d, states: { ...d.states, [taskId]: saved } };
        });
      } catch (err) {
        setSaveError((err as Error).message);
        await reload();
      } finally {
        setSaving((n) => n - 1);
      }
    });
  };
  const setFinished = async (finished: boolean) => {
    await queue.current;
    await api(`${base}/stages/${finished ? "preclosing-done" : "preclosing-reopen"}`, "POST", { rows: [row] });
    await reload();
  };
  /** Read again after a depreciation was read or changed: the app marks those tasks itself. */
  const refresh = async () => {
    await queue.current;
    await reload();
  };
  return { data, error, saveError, saving: saving > 0, save, setFinished, refresh };
}
