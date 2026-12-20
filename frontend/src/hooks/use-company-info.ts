import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/auth/AuthContext";
import { getLogger } from "@/logger";

const logger = getLogger("companyInfo");

/**
 * A company year's details for its work steps (user, 2026-12-13): name, PIB, type (PDP / PPDG-1S)
 * and whether the type can be changed (`GET .../info`, `PUT .../form-type`; app/company_info.py).
 */
export type CompanyInfo = {
  year: number;
  row: number;
  name: string;
  pib?: string | null;
  form_type: "pdp" | "ppdg";
  form_label: string; // "PB-1" / "PPDG-1S"
  can_change_type: boolean;
  change_type_reason?: string | null;
  preliminary_done: boolean;
  preclosing_done: boolean; // Predzaključne radnje finished: the form can be edited
};

async function errorText(res: Response): Promise<string> {
  const detail = (await res.json().catch(() => null))?.detail;
  return typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`;
}

export function useCompanyInfo(year: number, row: number) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  const [info, setInfo] = useState<CompanyInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/reporting-years/${year}/companies/${row}`;

  useEffect(() => {
    let cancelled = false;
    setInfo(null);
    setError(null);
    (async () => {
      try {
        const res = await fetch(`${base}/info`);
        if (res.status === 401) {
          expired.current();
          return;
        }
        if (!res.ok) throw new Error(await errorText(res));
        const body = (await res.json()) as CompanyInfo;
        if (!cancelled) setInfo(body);
      } catch (err) {
        logger.error(`Loading the company info failed (${base})`, err);
        if (!cancelled) setError(err instanceof Error ? err.message : "Podaci o firmi nisu učitani.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [base]);

  /** Changes the company type; throws with the server's message when it is refused. */
  const changeType = useCallback(
    async (formType: CompanyInfo["form_type"]) => {
      const res = await fetch(`${base}/form-type`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ form_type: formType }),
      });
      if (res.status === 401) {
        expired.current();
        throw new Error("Sesija je istekla.");
      }
      if (!res.ok) throw new Error(await errorText(res));
      const body = (await res.json()) as CompanyInfo;
      setInfo(body);
      logger.info(`Company type of row ${row} (${year}) is now ${body.form_type}`);
      return body;
    },
    [base, row, year],
  );

  return { info, error, changeType };
}
