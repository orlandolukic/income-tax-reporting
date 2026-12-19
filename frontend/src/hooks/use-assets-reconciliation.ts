import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/auth/AuthContext";
import { getLogger } from "@/logger";

const logger = getLogger("AssetsReconciliation");

export interface ReconRow {
  konto: string;
  kind: "nabavna" | "ispravka";
  assets: number;
  program: number;
  card: number | null;
  difference: number | null;
  card_fetched_at: string | null;
}

/** One item of the asset's calculations in the program, with its calculation's status. */
export interface ProgramItem {
  datum: string | null;
  vrsta: string | null;
  nabavna: number;
  ispravka: number;
  status: string | null;
  counted: boolean;
}

/** One asset's balances on its konta (its analytic in the konto's card); null = not known. */
export interface AssetBooks {
  nabavna: number | null;
  ispravka: number | null;
  // The program's values without the items of calculations that are not booked.
  program_nabavna: number | null;
  program_ispravka: number | null;
  program_sadasnja: number | null;
  excluded: { datum: string | null; vrsta: string | null; nabavna: number; ispravka: number }[];
  items: ProgramItem[];
}

interface ReconState {
  rows: ReconRow[];
  by_asset: Record<string, AssetBooks>;
  without_konto: number;
  complete: boolean;
}

const isToday = (iso: string | null) => {
  if (!iso) return false;
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
};

async function readError(res: Response): Promise<string> {
  const detail = (await res.json().catch(() => null))?.detail;
  return typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`;
}

/**
 * Osnovna sredstva against the books (user, 2026-12-19): once the register is loaded (`ready`), the
 * comparison per konto is read; the analytic card of every konto the assets name is fetched from TiM
 * ERP when it is missing or not from today (one request per konto, `fetching` = the konto under way),
 * then the comparison is read again. `fetchAgain` fetches every card anew.
 */
export function useAssetsReconciliation(year: number, row: number, ready: boolean, version: string | null) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  const base = `/api/reporting-years/${year}/companies/${row}`;
  const [state, setState] = useState<ReconState | null>(null);
  const [fetching, setFetching] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);

  const load = useCallback(
    async (all: boolean) => {
      const mine = ++run.current;
      setLoading(true);
      setError(null);
      try {
        const read = async () => {
          const res = await fetch(`${base}/tim-assets/reconciliation`);
          if (res.status === 401) {
            expired.current();
            return null;
          }
          if (!res.ok) throw new Error(await readError(res));
          return (await res.json()) as ReconState;
        };
        let now = await read();
        if (!now || mine !== run.current) return;
        setState(now);
        const konta = [...new Set(now.rows.filter((r) => all || !isToday(r.card_fetched_at)).map((r) => r.konto))];
        const failed: string[] = [];
        for (const konto of konta) {
          if (mine !== run.current) return;
          setFetching(konto);
          const res = await fetch(`${base}/tim-report/analytic/${encodeURIComponent(konto)}`, { method: "POST" });
          if (res.status === 401) {
            expired.current();
            return;
          }
          if (!res.ok) {
            const err = await readError(res);
            logger.warning(`Analytic card of konto ${konto} not fetched: ${err}`);
            failed.push(`${konto}: ${err}`);
          }
        }
        setFetching(null);
        if (konta.length > 0) {
          now = await read();
          if (!now || mine !== run.current) return;
          setState(now);
        }
        if (failed.length) setError(`Analitika nije preuzeta za konto ${failed.join("; ")}`);
      } catch (err) {
        logger.error("Comparing the fixed assets with the books failed", err);
        if (mine === run.current) setError(err instanceof Error ? err.message : "Server nije dostupan.");
      } finally {
        if (mine === run.current) {
          setLoading(false);
          setFetching(null);
        }
      }
    },
    [base],
  );

  // Once the register is there (and again when it was read anew).
  useEffect(() => {
    if (ready) void load(false);
    return () => {
      run.current++;
    };
  }, [ready, version, load]);

  return { state, loading, fetching, error, fetchAgain: () => load(true) };
}
