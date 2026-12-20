import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/auth/AuthContext";
import type { Order } from "@/components/KontoAnalytic";
import { getLogger } from "@/logger";

const logger = getLogger("timAmortization");

/**
 * Predzaključne radnje, 1. Knjigovodstvena amortizacija (user, 2026-12-19): the year's booked
 * depreciation calculations of TiM ERP, read through TIM automatizacija (app/tim_amortization.py).
 * `GET .../tim-amortization` = what was read last, `POST .../refresh` = read now,
 * `POST ...` {datum} = make a calculation (items made automatically), then read back;
 * `POST .../booking-preview` {id} = TiM ERP's "Knjiženje" window of a calculation (nothing booked),
 * `POST .../booking` {id} = book it; the financial order it made is read and kept with it;
 * `DELETE ...?id=` = remove a calculation: a booked one's financial order is deleted first (the
 * booking undone), then the calculation, in one request; then read back;
 * `DELETE .../booking?id=` = delete only the financial order, the calculation stays;
 */
export type AmortizationItem = {
  sifra: string;
  naziv: string;
  kolicina: number;
  nabavna_vrednost: number;
  ispravka_vrednosti: number;
};

export type AmortizationCalc = {
  id?: string | null;
  datum?: string | null; // ISO
  vrsta: string;
  status?: string | null;
  nabavna_vrednost: number;
  ispravka_vrednosti: number;
  zbir_stavki_slaze?: boolean | null; // TIM: the items add up to the header's amounts
  finansijski_nalog?: string | null; // TIM: the order number of its financial order (booked)
  moze_se_obrisati?: boolean | null; // TIM: no financial order and not booked, so it can be deleted
  stavke: AmortizationItem[];
};

export type AmortizationBooking = {
  calc_id: string;
  veze: string[];
  orders: Order[];
  order_error?: string | null;
  messages: string[];
  booked_by: string;
  booked_at: string;
};

/** The financial order the booking will make, as TiM ERP's window announces it. */
export type BookingOrder = {
  datum?: string | null; // ISO
  raspodela_po_org_jedinicama?: boolean | null;
  duguje: number;
  potrazuje: number;
  saldo: number;
  stavke: {
    konto: string;
    analiticka_sifra?: string | null;
    analitika?: string | null;
    duguje: number;
    potrazuje: number;
  }[];
};

export type BookingPreview = {
  order?: BookingOrder | null; // null: not read; the window's own fields are shown then
  problems: string[]; // what doesn't add up in the order
  calc?: AmortizationCalc | null;
  window: { naslov?: string | null; polja: { naziv: string; vrednost: string }[]; dugme?: string | null };
  messages: string[];
};

export type AmortizationState = {
  stored: boolean;
  tim_company?: string | null;
  calculations: AmortizationCalc[];
  depreciation_total: number;
  default_date: string; // ISO
  fetched_by?: string | null;
  fetched_at?: string | null;
  bookings: Record<string, AmortizationBooking>;
  made?: string | null; // the id of the calculation just made (only in that answer)
};

/** How long the message about a deletion stays (user, 2026-12-20). */
const NOTICE_MS = 6000;

async function readError(res: Response): Promise<string> {
  const detail = (await res.json().catch(() => null))?.detail;
  return typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`;
}

export function useTimAmortization(year: number, row: number) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  const base = `/api/reporting-years/${year}/companies/${row}/tim-amortization`;
  const [state, setState] = useState<AmortizationState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"refresh" | "make" | "book" | "remove" | "removeOrder" | "missing" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null); // what deleting / adding did

  // What a deletion did goes away by itself; the note on a calculation just added stays (it can hold a warning).
  const made = state?.made ?? null;
  useEffect(() => {
    if (!notice || made) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, made]);

  const request = useCallback(
    async (path: string, init?: RequestInit): Promise<AmortizationState | null> => {
      const res = await fetch(base + path, init);
      if (res.status === 401) {
        expired.current();
        return null;
      }
      if (!res.ok) {
        const err = await readError(res);
        setError(err);
        logger.warning(`Depreciation request ${path || "/"} failed: ${err}`);
        return null;
      }
      const body = (await res.json()) as AmortizationState;
      setError(null);
      setState(body);
      return body;
    },
    [base],
  );

  const refresh = useCallback(async () => {
    setBusy("refresh");
    try {
      await request("/refresh", { method: "POST" });
    } catch (err) {
      logger.error("Reading the depreciation failed", err);
      setError("Server nije dostupan.");
    } finally {
      setBusy(null);
    }
  }, [request]);

  const make = useCallback(
    async (datum: string) => {
      setBusy("make");
      setNotice(null);
      try {
        return (
          (await request("", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ datum }),
          })) !== null
        );
      } catch (err) {
        logger.error("Making the depreciation calculation failed", err);
        setError("Server nije dostupan.");
        return false;
      } finally {
        setBusy(null);
      }
    },
    [request],
  );

  /** TiM ERP's booking window of a calculation (opened and left); null on an error (`error` says why). */
  const previewBooking = useCallback(
    async (id: string): Promise<BookingPreview | string | null> => {
      try {
        const res = await fetch(`${base}/booking-preview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id }),
        });
        if (res.status === 401) {
          expired.current();
          return null;
        }
        if (!res.ok) return await readError(res);
        return (await res.json()) as BookingPreview;
      } catch (err) {
        logger.error("Opening the booking window failed", err);
        return "Server nije dostupan.";
      }
    },
    [base],
  );

  const book = useCallback(
    async (id: string) => {
      setBusy("book");
      try {
        return (
          (await request("/booking", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id }),
          })) !== null
        );
      } catch (err) {
        logger.error("Booking the depreciation calculation failed", err);
        setError("Server nije dostupan.");
        return false;
      } finally {
        setBusy(null);
      }
    },
    [request],
  );

  /** A change of several steps in TiM ERP that answers with a note and the calculations. */
  const change = useCallback(
    async (kind: "remove" | "removeOrder" | "missing", url: string, init: RequestInit) => {
      setBusy(kind);
      setNotice(null);
      try {
        const res = await fetch(url, init);
        if (res.status === 401) {
          expired.current();
          return false;
        }
        if (!res.ok) {
          const err = await readError(res);
          logger.warning(`Changing the depreciation calculation (${kind}) failed: ${err}`);
          // Part of it may be done (e.g. the order deleted, the calculation not): show what is stored now.
          const stored = await fetch(base).catch(() => null);
          if (stored?.ok) setState((await stored.json()) as AmortizationState);
          setError(err);
          return false;
        }
        const body = (await res.json()) as { note?: string | null; amortization: AmortizationState };
        setError(null);
        setState(body.amortization);
        setNotice(body.note ?? null);
        return true;
      } catch (err) {
        logger.error(`Changing the depreciation calculation (${kind}) failed`, err);
        setError("Server nije dostupan.");
        return false;
      } finally {
        setBusy(null);
      }
    },
    [base],
  );

  const remove = useCallback(
    (id: string) => change("remove", `${base}?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
    [base, change],
  );

  /** Deletes only the financial order of a booked calculation; the calculation stays (user, 2026-12-20). */
  const removeOrder = useCallback(
    (id: string) => change("removeOrder", `${base}/booking?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
    [base, change],
  );

  /** One more calculation on the last one's date, for the assets it does not contain. */
  const addMissing = useCallback(() => change("missing", `${base}/missing`, { method: "POST" }), [base, change]);

  // On opening: what was read last; if nothing yet, read it from TiM ERP at once.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setState(null);
    setError(null);
    (async () => {
      try {
        const stored = await request("");
        if (!cancelled && stored && !stored.stored) await refresh();
      } catch (err) {
        logger.error("Loading the depreciation failed", err);
        if (!cancelled) setError("Server nije dostupan.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [request, refresh]);

  return { state, loading, busy, error, notice, refresh, make, previewBooking, book, remove, removeOrder, addMissing };
}
