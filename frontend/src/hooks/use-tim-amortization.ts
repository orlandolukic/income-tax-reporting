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

export type BookingPreview = {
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
};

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
  const [busy, setBusy] = useState<"refresh" | "make" | "book" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null); // what deleting did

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

  const remove = useCallback(
    async (id: string) => {
      setBusy("remove");
      setNotice(null);
      try {
        const res = await fetch(`${base}?id=${encodeURIComponent(id)}`, { method: "DELETE" });
        if (res.status === 401) {
          expired.current();
          return false;
        }
        if (!res.ok) {
          const err = await readError(res);
          logger.warning(`Deleting depreciation calculation ${id} failed: ${err}`);
          // Part of it may be done (the order deleted, the calculation not): show what is stored now.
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
        logger.error("Deleting the depreciation calculation failed", err);
        setError("Server nije dostupan.");
        return false;
      } finally {
        setBusy(null);
      }
    },
    [base],
  );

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

  return { state, loading, busy, error, notice, refresh, make, previewBooking, book, remove };
}
