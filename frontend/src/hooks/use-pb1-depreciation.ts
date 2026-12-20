import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/auth/AuthContext";
import { getLogger } from "@/logger";

const logger = getLogger("pb1Depreciation");

/**
 * Where the two depreciation lines of the Poreski bilans come from (user, 2026-12-20;
 * `GET .../pb1-depreciation`, app/pb1_depreciation.py): the book depreciation (PDP line 20 / PPDG-1S
 * 21) and the tax depreciation recognized (line 21 / 22), both from Predzaključne radnje.
 */
export type DepreciationOverview = {
  form_type: "pdp" | "ppdg";
  book: {
    row: number;
    line: number;
    stored: boolean;
    value: number | null;
    calculations: { datum: string | null; vrsta: string; status: string | null; nalog: string | null; amount: number }[];
    fetched_by: string | null;
    fetched_at: string | null;
  };
  tax: {
    row: number;
    line: number;
    stored: boolean;
    made: boolean;
    value: number | null;
    oa1: number;
    oa: number;
    poa: number;
    tax_total: number;
    fetched_by: string | null;
    fetched_at: string | null;
  };
  difference: number | null;
  warnings: string[];
};

export function usePb1Depreciation(year: number, row: number, enabled: boolean) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  const [data, setData] = useState<DepreciationOverview | null>(null);
  const [version, setVersion] = useState(0);
  const url = `/api/reporting-years/${year}/companies/${row}/pb1-depreciation`;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(url);
        if (res.status === 401) {
          expired.current();
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as DepreciationOverview;
        if (!cancelled) setData(body);
      } catch (err) {
        logger.error(`Loading the depreciation overview failed (${url})`, err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, enabled, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, reload };
}
