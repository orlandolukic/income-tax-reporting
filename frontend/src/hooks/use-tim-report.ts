import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/auth/AuthContext";
import { getLogger } from "@/logger";

const logger = getLogger("timReport");

/**
 * The company's report from TIM automatizacija (user, 2026-12-12 / 13), fetched per company year
 * (both reports, PDP and PPDG-1S alike) before its PB-1 form is enabled; it can be fetched again
 * (the values typed by hand are kept).
 *
 * The backend does the work (`app/tim.py`): GET .../tim-report says whether the company year's
 * report is stored; POST .../tim-report fetches the chosen parts from the TIM API (server address
 * and API key on Global Settings), finds the company there by its PIB, and stores what it got in
 * PostgreSQL. A fetch can take long (TIM waits for a free TiM ERP session).
 */

/** Which reports to fetch (user, 2026-12-12): the whole synthetic report (default) and / or the
 * analytic one. At least one. */
export type TimReportParts = { synthetic: boolean; analytic: boolean };
export const DEFAULT_TIM_PARTS: TimReportParts = {
  synthetic: true,
  analytic: false,
};

type TimReportState = {
  fetched: boolean;
  parts: TimReportParts;
  tim_company?: string | null;
  fetched_parts: {
    part: keyof TimReportParts;
    rows: number;
    fetched_at: string;
    fetched_by: string;
  }[];
  // After a fetch with the synthetic report: Klasa 5 / 6 written into each editable PB-1 report
  // (backend fill_classes), or why not (locked, final not created yet).
  analytic_konta?: string[]; // konta whose analytic card is stored
  analytic_refetched?: string[]; // after a fetch: cards fetched again
  analytic_failed?: string[]; // after a fetch: cards that could not be fetched again
  filled?: { report: string; klasa5: number; klasa6: number; filled: boolean; reason?: string | null; fields?: number }[];
};

export type TimReport = {
  // The stored state is being loaded (the gate waits; no popup flashes for a fetched company).
  loading: boolean;
  fetched: boolean;
  fetching: boolean;
  error: string | null;
  // The reports fetched last time (a re-fetch takes the same).
  parts: TimReportParts;
  state: TimReportState | null;
  fetchReport: (parts?: TimReportParts) => Promise<boolean>;
};

const urlOf = (year: number, row: number) =>
  `/api/reporting-years/${year}/companies/${row}/tim-report`;

async function errorText(res: Response): Promise<string> {
  const detail = (await res.json().catch(() => null))?.detail;
  return typeof detail === "string"
    ? detail
    : `Greška na serveru (HTTP ${res.status}).`;
}

export function useTimReport(year: number, row: number): TimReport {
  const { markSessionExpired } = useAuth();
  // A ref: the provider's function is new on each of its renders, which must not reload the state.
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  const [state, setState] = useState<TimReportState | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setState(null);
    setError(null);
    (async () => {
      try {
        const res = await fetch(urlOf(year, row));
        if (res.status === 401) {
          expired.current();
          return;
        }
        if (!res.ok) throw new Error(await errorText(res));
        const body = (await res.json()) as TimReportState;
        if (!cancelled) setState(body);
      } catch (err) {
        logger.error(
          `Loading the TIM report state failed for ${year}, row ${row}`,
          err,
        );
        if (!cancelled)
          setError(
            err instanceof Error
              ? err.message
              : "Stanje izveštaja nije moglo da se učita.",
          );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [year, row]);

  const parts = state?.fetched ? state.parts : DEFAULT_TIM_PARTS;

  const fetchReport = useCallback(
    async (wanted?: TimReportParts) => {
      // Only the synthetic report is fetched (user, 2026-12-13): the analytic one per konto, on
      // demand (KontoAnalyticDialog); the konta fetched before are fetched again by the backend.
      void wanted;
      const chosen: TimReportParts = { synthetic: true, analytic: false };
      setFetching(true);
      setError(null);
      try {
        const res = await fetch(urlOf(year, row), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(chosen),
        });
        if (res.status === 401) {
          expired.current();
          return false;
        }
        if (!res.ok) throw new Error(await errorText(res));
        const body = (await res.json()) as TimReportState;
        setState(body);
        logger.info(
          `TIM report fetched for ${year}, row ${row}: ${body.fetched_parts.map((p) => `${p.part} ${p.rows}`).join(", ")}`,
        );
        return true;
      } catch (err) {
        logger.warning(`TIM report fetch failed for ${year}, row ${row}`, err);
        setError(
          err instanceof Error
            ? err.message
            : "Preuzimanje izveštaja nije uspelo. Pokušajte ponovo.",
        );
        return false;
      } finally {
        setFetching(false);
      }
    },
    [year, row, parts],
  );

  return {
    loading,
    fetched: !!state?.fetched,
    fetching,
    error,
    parts,
    state,
    fetchReport,
  };
}
