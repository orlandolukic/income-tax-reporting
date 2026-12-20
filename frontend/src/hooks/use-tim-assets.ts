import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/auth/AuthContext";
import { getLogger } from "@/logger";

const logger = getLogger("TimAssets");

/** One fixed asset of TiM ERP's register (Registri > Osnovna sredstva), as TIM automatizacija gives it. */
export interface FixedAsset {
  sifra: string;
  naziv: string;
  kolicina: number | null;
  nabavna_vrednost: number | null;
  ispravka_vrednosti: number | null;
  trenutna_vrednost: number | null;
  datum_aktivacije?: string | null;
  datum_otpisa?: string | null; // set = written off
  procenat_amortizacije?: number | null;
  grupa_poreske_amortizacije?: string | null;
  poreski_procenat?: number | null; // the rate of the tax group
  grupa?: { sifra: string | null; naziv: string | null } | null;
  konta?: { nabavna_vrednost: string | null; ispravka_vrednosti: string | null; trosak: string | null };
}

export interface AssetTotals {
  nabavna_vrednost?: number;
  ispravka_vrednosti?: number;
  trenutna_vrednost?: number;
}

interface AssetsState {
  stored: boolean;
  assets: FixedAsset[];
  totals: AssetTotals;
  total: number;
  complete: boolean;
  next_offset: number | null;
  fetched_by: string | null;
  fetched_at: string | null;
}

/** Whether an ISO time is today (local time). */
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
 * The company's fixed assets (user, 2026-12-19): the copy stored in the database is shown; TiM ERP is
 * read again only when that copy is not from today (once a day) or when the user asks (`fetchAgain`).
 * TIM gives the register page by page; each page is stored by the backend and shown as it comes.
 */
export function useTimAssets(year: number, row: number) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  const base = `/api/reporting-years/${year}/companies/${row}/tim-assets`;
  const [state, setState] = useState<AssetsState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0); // a newer read makes the older one stop

  /** Reads TiM ERP from `start` (0 = anew) page after page, until the register is complete. */
  const fetchFrom = useCallback(
    async (start: number) => {
      const mine = ++run.current;
      setLoading(true);
      setError(null);
      let offset: number | null = start;
      try {
        while (offset !== null) {
          const res = await fetch(`${base}/fetch?offset=${offset}`, { method: "POST" });
          if (mine !== run.current) return;
          if (res.status === 401) {
            expired.current();
            return;
          }
          if (!res.ok) {
            const err = await readError(res);
            logger.warning(`Reading the fixed assets failed: ${err}`);
            setError(err);
            return;
          }
          const body = (await res.json()) as AssetsState;
          if (mine !== run.current) return;
          setState(body);
          offset = body.complete || body.next_offset === null || body.next_offset <= offset ? null : body.next_offset;
        }
      } catch (err) {
        logger.error("Reading the fixed assets failed", err);
        if (mine === run.current) setError("Server nije dostupan.");
      } finally {
        if (mine === run.current) setLoading(false);
      }
    },
    [base],
  );

  const fetchAgain = useCallback(() => fetchFrom(0), [fetchFrom]);

  // On opening: the stored copy; TiM ERP only when it is missing or not from today (a read of today
  // that was cut off goes on where it stopped).
  useEffect(() => {
    const mine = ++run.current;
    setLoading(true);
    void (async () => {
      try {
        const res = await fetch(base);
        if (mine !== run.current) return;
        if (res.status === 401) {
          expired.current();
          return;
        }
        if (!res.ok) {
          setError(await readError(res));
          setLoading(false);
          return;
        }
        const body = (await res.json()) as AssetsState;
        if (mine !== run.current) return;
        setState(body.stored ? body : null);
        if (!body.stored || !isToday(body.fetched_at)) void fetchFrom(0);
        else if (!body.complete && body.next_offset !== null) void fetchFrom(body.next_offset);
        else setLoading(false);
      } catch (err) {
        logger.error("Reading the stored fixed assets failed", err);
        if (mine === run.current) {
          setError("Server nije dostupan.");
          setLoading(false);
        }
      }
    })();
    return () => {
      run.current++; // leaving the page stops the reading
    };
  }, [base, fetchFrom]);

  return {
    assets: state?.assets ?? [],
    totals: state ? state.totals : null,
    total: state ? state.total : null,
    complete: state?.complete ?? false,
    fetchedAt: state?.fetched_at ?? null,
    fetchedBy: state?.fetched_by ?? null,
    loading,
    error,
    fetchAgain,
  };
}
