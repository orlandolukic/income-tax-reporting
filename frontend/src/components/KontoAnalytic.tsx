import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Loader2, RefreshCw } from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getLogger } from "@/logger";
import { matches, searchText } from "@/lib/search";
import { cn } from "@/lib/utils";
import { formatAmount, SearchBox } from "@/components/TimAccounts";

const logger = getLogger("KontoAnalytic");

/**
 * The analytic card of one konto (user, 2026-12-13): clicking a konto's value in the konta table
 * opens it. The stored card is shown; a konto never fetched is fetched from TIM at once (a request
 * of its own: POST .../tim-report/analytic/{konto}); "Preuzmi ponovo" fetches it again. The konta
 * fetched are remembered: a new fetch of the report fetches them again (app/tim.py).
 */
export type KontoAnalyticTarget = { year: number; row: number; konto: string; name: string };

type Card = {
  konto: string;
  fetched_at: string;
  fetched_by: string;
  columns: { name: string; kind: string }[];
  rows: Record<string, number | string | null>[];
};

const AMOUNT_NAMES = new Set(["Duguje", "Potražuje", "Saldo", "Duguje PS", "Potražuje PS"]);
const isAmount = (c: { name: string; kind: string }) => c.kind === "iznos" || AMOUNT_NAMES.has(c.name);
const day = (v: unknown) => {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  return m ? `${m[3]}.${m[2]}.${m[1]}.` : String(v ?? "");
};
const when = (at: string) => new Date(at).toLocaleString("sr-Latn-RS", { dateStyle: "short", timeStyle: "short" });

export function KontoAnalyticDialog({
  target,
  onClose,
  onFetched,
}: {
  target: KontoAnalyticTarget;
  onClose: () => void;
  onFetched?: (konto: string, at: string) => void;
}) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  expired.current = markSessionExpired;
  const fetchedRef = useRef(onFetched);
  fetchedRef.current = onFetched;
  const url = `/api/reporting-years/${target.year}/companies/${target.row}/tim-report/analytic/${encodeURIComponent(target.konto)}`;
  const [card, setCard] = useState<Card | null>(null);
  const [fetching, setFetching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const fetchCard = async () => {
    setFetching(true);
    setError(null);
    try {
      const res = await fetch(url, { method: "POST" });
      if (res.status === 401) return expired.current();
      if (!res.ok) {
        const detail = (await res.json().catch(() => null))?.detail;
        throw new Error(typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`);
      }
      const body = (await res.json()) as Card;
      setCard(body);
      fetchedRef.current?.(body.konto, body.fetched_at);
    } catch (err) {
      logger.error(`Fetching the analytic card of konto ${target.konto} failed`, err);
      setError(err instanceof Error ? err.message : "Analitika nije preuzeta.");
    } finally {
      setFetching(false);
    }
  };
  const fetchRef = useRef(fetchCard);
  fetchRef.current = fetchCard;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(url);
        if (res.status === 401) return expired.current();
        if (res.status === 404) {
          if (!cancelled) void fetchRef.current(); // never fetched: fetch it now
          return;
        }
        if (!res.ok) throw new Error(`Greška na serveru (HTTP ${res.status}).`);
        const body = (await res.json()) as Card;
        if (!cancelled) setCard(body);
      } catch (err) {
        logger.error(`Loading the analytic card of konto ${target.konto} failed`, err);
        if (!cancelled) setError(err instanceof Error ? err.message : "Analitika nije učitana.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, target.konto]);

  const wanted = searchText(query);
  const rows = useMemo(() => {
    if (!card) return [];
    return wanted ? card.rows.filter((r) => matches(wanted, Object.values(r).map((v) => String(v ?? "")))) : card.rows;
  }, [card, wanted]);
  const sums = useMemo(() => {
    const out: Record<string, number> = {};
    for (const c of card?.columns ?? [])
      if (isAmount(c) && c.name !== "Saldo")
        out[c.name] = Math.round(rows.reduce((s, r) => s + (typeof r[c.name] === "number" ? (r[c.name] as number) : 0), 0) * 100) / 100;
    if ("Duguje" in out && "Potražuje" in out) out.Saldo = Math.round((out.Duguje - out["Potražuje"]) * 100) / 100;
    return out;
  }, [card, rows]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[calc(100svh-2rem)] max-h-[calc(100svh-2rem)] flex-col sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="text-brand size-5" />
            Analitička kartica konta {target.konto}
          </DialogTitle>
          <DialogDescription>
            {target.name}
            {card && ` · preuzeto ${when(card.fetched_at)} · ${card.fetched_by} · ${card.rows.length} stavki`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="w-full sm:w-80">
            <SearchBox value={query} onChange={setQuery} />
          </div>
          <Button variant="outline" size="sm" disabled={fetching || loading} onClick={() => void fetchCard()}>
            {fetching ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            {fetching ? "Preuzimanje…" : "Preuzmi ponovo"}
          </Button>
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {!card ? (
          <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 text-sm">
            {(fetching || loading) && <Loader2 className="size-6 animate-spin" />}
            {fetching
              ? `Analitika konta ${target.konto} se preuzima iz TiM ERP-a; ovo može potrajati.`
              : loading
                ? "Učitavanje…"
                : null}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <TableHeader className="bg-muted sticky top-0 z-10 shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
                <TableRow className="hover:bg-transparent">
                  {card.columns.map((c) => (
                    <TableHead key={c.name} className={cn("whitespace-nowrap", isAmount(c) && "text-end")}>
                      {c.name}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={card.columns.length} className="text-muted-foreground py-6 text-center">
                      {wanted ? "Nijedna stavka ne odgovara pretrazi." : "Konto nema stavki."}
                    </TableCell>
                  </TableRow>
                )}
                {rows.map((r, i) => (
                  <TableRow key={i} className="hover:bg-transparent">
                    {card.columns.map((c) => {
                      const v = r[c.name];
                      return (
                        <TableCell
                          key={c.name}
                          className={cn(
                            isAmount(c) ? "text-end tabular-nums" : "whitespace-normal",
                            typeof v === "number" && v < 0 && "text-destructive",
                          )}
                        >
                          {typeof v === "number" ? formatAmount(v) : c.kind === "datum" ? day(v) : (v ?? "")}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
              {rows.length > 0 && (
                <tfoot className="bg-muted sticky bottom-0 shadow-[inset_0_1px_0_var(--border)]">
                  <TableRow className="hover:bg-transparent">
                    {card.columns.map((c, i) => (
                      <TableCell key={c.name} className={cn("font-semibold", isAmount(c) && "text-end tabular-nums")}>
                        {i === 0 ? "Ukupno" : c.name in sums ? formatAmount(sums[c.name]) : null}
                      </TableCell>
                    ))}
                  </TableRow>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
