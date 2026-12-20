import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/auth/AuthContext";
import { getLogger } from "@/logger";

const logger = getLogger("taxDepreciation");

/**
 * The tax depreciation of a company year (`GET .../tax-depreciation`; app/tax_depreciation.py, the
 * meaning of the fields is described there). `refresh` reads TiM ERP now, `make` makes the calculation there.
 */
export type TaxGroupOneAsset = {
  name: string;
  purchase: number;
  correction_start: number;
  net_start: number;
  months: number | null;
  rate: number;
  depreciation: number;
  correction_end: number;
  net_end: number;
  code: string | null; // the asset in the register, linked by name (app/tax_depreciation.py `_link`)
  candidates: string[]; // without a code: the register's assets the name fits
};

export type TaxGroup = {
  group: "II" | "III" | "IV" | "V";
  opening: number | null;
  acquired: number | null;
  disposed: number | null;
  net: number;
  rate: number;
  depreciation: number;
  net_end: number;
};

export type TaxNewAsset = {
  name: string;
  purchase: number;
  days: number;
  rate: number;
  tax: number;
  book: number;
  recognized: number;
  not_recognized: number;
  recognized_total: number;
  net_end: number;
  code: string | null;
  candidates: string[];
};

type Amounts<T, Not extends keyof T> = Record<Exclude<keyof T, Not>, number | null>;

export type TaxDepreciation = {
  stored: boolean;
  made: boolean;
  warnings: string[];
  note: string | null;
  fetched_by: string | null;
  fetched_at: string | null;
  book: { stored: boolean; total: number; until: string | null; unbooked: number };
  comparison: { key: "old" | "new" | "total"; book: number; tax: number; recognized: number; difference: number }[];
  outdated: { name: string; code: string | null; used: number; book: number }[];
  has_register: boolean; // the fixed assets register is stored, so the assets could be linked to it
  book_line: number;
  group_one: TaxGroupOneAsset[];
  groups: TaxGroup[];
  new_assets: TaxNewAsset[];
  net_difference: number;
  sums: {
    group_one: Amounts<TaxGroupOneAsset, "name" | "months" | "rate" | "code" | "candidates">;
    groups: Amounts<TaxGroup, "group" | "rate">;
    new_assets: Amounts<TaxNewAsset, "name" | "days" | "rate" | "code" | "candidates">;
  };
  totals: { oa1: number; oa: number; poa_assets: number; poa: number; total: number } | null;
};

export type TaxForm = "OA" | "OA-1" | "POA";

const base = (year: number, row: number) => `/api/reporting-years/${year}/companies/${row}/tax-depreciation`;

/** The address of a form as a PDF file. */
export const taxFormUrl = (year: number, row: number, form: TaxForm) => `${base(year, row)}/pdf/${form}`;

export function useTaxDepreciation(year: number, row: number) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  const [data, setData] = useState<TaxDepreciation | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [busy, setBusy] = useState<"load" | "refresh" | "make" | null>("load");

  const send = useCallback(
    async (kind: "load" | "refresh" | "make") => {
      const url = base(year, row) + (kind === "refresh" ? "/refresh" : "");
      setBusy(kind);
      try {
        const res = await fetch(url, { method: kind === "load" ? "GET" : "POST" });
        if (res.status === 401) return expired.current();
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error(typeof body?.detail === "string" ? body.detail : `Greška na serveru (HTTP ${res.status}).`);
        setData(body as TaxDepreciation);
        setError(null);
      } catch (err) {
        logger.error(`Tax depreciation: ${kind} failed (${url})`, err);
        setError(err instanceof Error ? err.message : "Poreska amortizacija nije učitana.");
      } finally {
        setBusy(null);
      }
    },
    [year, row],
  );
  useEffect(() => {
    void send("load");
  }, [send]);

  return { data, error, busy, refresh: () => send("refresh"), make: () => send("make") };
}
