import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, FileText, Loader2, RefreshCw } from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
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
  // The konto's analytics (komitenti, magacini …) in TIM's order; every row names its own in
  // ANALYTIC_KEY (user, 2026-12-14). Empty when the konto has none.
  analytics?: TimAnalyticGroup[];
};
type TimAnalyticGroup = { key: string; kind: string; code: string; name: string; count: number };
const ANALYTIC_KEY = "_analitika";
export const ENTRY_KEY = "_id"; // every row's id (app/tim.py card_entries)
export type CardRow = Record<string, number | string | null>;

/** What an entry adds to a column of the synthetic report (as app/tim.py entry_amount): the
 * opening order's (Nalog PS…) amounts to Duguje PS / Potražuje PS, the others' to Duguje /
 * Potražuje; Saldo = Duguje - Potražuje. */
export function entryAmount(row: CardRow, column: string): number {
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const debit = num(row["Duguje"]);
  const credit = num(row["Potražuje"]);
  const opening = /^PS\d/i.test(String(row["Nalog"] ?? "").trim());
  switch (column) {
    case "Saldo":
      return debit - credit;
    case "Duguje":
      return opening ? 0 : debit;
    case "Potražuje":
      return opening ? 0 : credit;
    case "Duguje PS":
      return opening ? debit : 0;
    case "Potražuje PS":
      return opening ? credit : 0;
    default:
      return 0;
  }
}

/** The entries picked in "Izbor iz konta" (user, 2026-12-14): every entry ("all", the konto is
 * checked as a whole), none, or some of them (their ids). */
export type EntryPick = "all" | "none" | Set<string>;
export type CardSelection = {
  picked: EntryPick;
  column: string; // the synthetic column summed for this konto
  columnControl?: React.ReactNode; // the picker's choice of the column summed
  onChange: (picked: EntryPick) => void;
};
const KIND_LABELS: Record<string, string> = {
  komitent: "Komitent",
  magacin: "Magacin",
  "tekuci racun": "Tekući račun",
};

const AMOUNT_NAMES = new Set(["Duguje", "Potražuje", "Saldo", "Duguje PS", "Potražuje PS"]);
const isAmount = (c: { name: string; kind: string }) => c.kind === "iznos" || AMOUNT_NAMES.has(c.name);
const day = (v: unknown) => {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  return m ? `${m[3]}.${m[2]}.${m[1]}.` : String(v ?? "");
};
/** A financial order as TIM reads it from TiM ERP (GET .../tim-report/nalog/{nalog}; app/tim.py). */
export type OrderItem = { konto: string; analitika: string | null; analiticka_sifra: string | null; duguje: number; potrazuje: number };
export type Order = {
  nalog: string;
  vrsta: string | null;
  podvrsta: string | null;
  datum: string | null;
  dokument: string | null;
  opis: string | null;
  status: string | null;
  duguje: number;
  potrazuje: number;
  saldo: number;
  veze: string[];
  kreirao: string | null;
  izmenio: string | null;
  stavke: OrderItem[];
};
type OrderState = { loading: true } | { loading: false; orders: Order[] } | { loading: false; error: string };

const when = (at: string) => new Date(at).toLocaleString("sr-Latn-RS", { dateStyle: "short", timeStyle: "short" });

/** The orders read for the Nalog hover while a popup is open, by number; a failed one is read again. */
export function useOrders(year: number, row: number) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  expired.current = markSessionExpired;
  const [orders, setOrders] = useState<Record<string, OrderState>>({});
  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const loadOrder = async (nalog: string) => {
    const now = ordersRef.current[nalog];
    if (now && (now.loading || !("error" in now))) return;
    setOrders((o) => ({ ...o, [nalog]: { loading: true } }));
    let next: OrderState;
    try {
      const res = await fetch(
        `/api/reporting-years/${year}/companies/${row}/tim-report/nalog/${encodeURIComponent(nalog)}`,
      );
      if (res.status === 401) return expired.current();
      if (!res.ok) {
        const detail = (await res.json().catch(() => null))?.detail;
        throw new Error(typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`);
      }
      next = { loading: false, orders: ((await res.json()) as { orders: Order[] }).orders };
    } catch (err) {
      logger.error(`Reading order ${nalog} failed`, err);
      next = { loading: false, error: err instanceof Error ? err.message : "Nalog nije pročitan." };
    }
    setOrders((o) => ({ ...o, [nalog]: next }));
  };
  return { orders, loadOrder };
}

export function KontoAnalyticDialog({
  target,
  onClose,
  onFetched,
  onLoaded,
  selection,
}: {
  target: KontoAnalyticTarget;
  onClose: () => void;
  onFetched?: (konto: string, at: string) => void;
  // The card's entries once loaded (the picker sums the entries picked).
  onLoaded?: (konto: string, rows: CardRow[]) => void;
  // From "Izbor iz konta": a checkbox per entry and per analytic.
  selection?: CardSelection;
}) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  expired.current = markSessionExpired;
  const fetchedRef = useRef(onFetched);
  fetchedRef.current = onFetched;
  const loadedRef = useRef(onLoaded);
  loadedRef.current = onLoaded;
  const url = `/api/reporting-years/${target.year}/companies/${target.row}/tim-report/analytic/${encodeURIComponent(target.konto)}`;
  const [card, setCard] = useState<Card | null>(null);
  const [fetching, setFetching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const { orders, loadOrder } = useOrders(target.year, target.row);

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
      loadedRef.current?.(body.konto, body.rows);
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
        if (!cancelled) {
          setCard(body);
          loadedRef.current?.(body.konto, body.rows);
        }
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
  const columns = card?.columns ?? [];
  const analytics = useMemo(() => card?.analytics ?? [], [card]);
  const grouped = analytics.length > 0;
  // A picked analytic (its key), or every analytic grouped (null).
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [card?.konto]);
  const rows = useMemo(() => {
    if (!card) return [];
    let out = picked ? card.rows.filter((r) => r[ANALYTIC_KEY] === picked) : card.rows;
    if (wanted) out = out.filter((r) => matches(wanted, columns.map((c) => String(r[c.name] ?? ""))));
    return out;
  }, [card, wanted, columns, picked]);
  const sumsOf = (list: Record<string, number | string | null>[]) => {
    const out: Record<string, number> = {};
    for (const c of columns)
      if (isAmount(c) && c.name !== "Saldo")
        out[c.name] = Math.round(list.reduce((s, r) => s + (typeof r[c.name] === "number" ? (r[c.name] as number) : 0), 0) * 100) / 100;
    if ("Duguje" in out && "Potražuje" in out) out.Saldo = Math.round((out.Duguje - out["Potražuje"]) * 100) / 100;
    return out;
  };
  const sums = useMemo(() => sumsOf(rows), [rows, columns]); // eslint-disable-line react-hooks/exhaustive-deps
  // The table's sections: one per analytic (grouped, every analytic), else one without heading.
  const sections = useMemo(() => {
    if (!grouped || picked) return [{ group: null as TimAnalyticGroup | null, rows }];
    const shownKeys = new Set(rows.map((r) => String(r[ANALYTIC_KEY] ?? "")));
    return analytics
      .filter((a) => shownKeys.has(a.key))
      .map((a) => ({ group: a as TimAnalyticGroup | null, rows: rows.filter((r) => r[ANALYTIC_KEY] === a.key) }));
  }, [grouped, picked, rows, analytics]);
  // Picking entries (only from "Izbor iz konta").
  const picking = Boolean(selection);
  const allIds = useMemo(() => (card?.rows ?? []).map((r) => String(r[ENTRY_KEY])), [card]);
  const isOn = (id: string) =>
    selection ? selection.picked === "all" || (selection.picked instanceof Set && selection.picked.has(id)) : false;
  const stateOf = (list: CardRow[]): boolean | "indeterminate" => {
    const on = list.filter((r) => isOn(String(r[ENTRY_KEY]))).length;
    return on === 0 ? false : on === list.length ? true : "indeterminate";
  };
  const setOn = (list: CardRow[], on: boolean) => {
    if (!selection) return;
    const next = new Set(selection.picked === "all" ? allIds : selection.picked === "none" ? [] : selection.picked);
    for (const r of list) {
      if (on) next.add(String(r[ENTRY_KEY]));
      else next.delete(String(r[ENTRY_KEY]));
    }
    selection.onChange(next.size === 0 ? "none" : next.size === allIds.length ? "all" : next);
  };
  const pickedRows = useMemo(
    () => (selection ? (card?.rows ?? []).filter((r) => isOn(String(r[ENTRY_KEY]))) : []),
    [card, selection], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const pickedSum = selection
    ? Math.round(pickedRows.reduce((t, r) => t + entryAmount(r, selection.column), 0) * 100) / 100
    : 0;
  const span = columns.length + (picking ? 1 : 0);
  // The card column the summed synthetic column comes from (Duguje PS -> Duguje …).
  const summed = (name: string) => Boolean(selection) && selection!.column.replace(/ PS$/, "") === name;
  const kindLabel = KIND_LABELS[analytics.find((a) => a.kind)?.kind ?? ""] ?? "Analitika";
  const textColumns = columns.filter((c) => !isAmount(c)).length;

  const cellOf = (c: { name: string; kind: string }, v: number | string | null | undefined) =>
    c.name === "Nalog" && typeof v === "string" && v.trim() ? (
      <NalogHover nalog={v.trim()} konto={target.konto} state={orders[v.trim()]} onOpen={(n) => void loadOrder(n)}>
        {v}
      </NalogHover>
    ) : typeof v === "number" ? (
      formatAmount(v)
    ) : c.kind === "datum" ? (
      day(v)
    ) : (
      (v ?? "")
    );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[calc(100svh-2rem)] max-h-[calc(100svh-2rem)] flex-col sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="text-brand size-5" />
            Analitička kartica
          </DialogTitle>
          <DialogDescription>
            {card ? `Preuzeto ${when(card.fetched_at)} · ${card.fetched_by} · ${card.rows.length} stavki` : "TiM ERP"}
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
              <table className="w-full text-sm [&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0">
                <TableHeader className="bg-muted sticky top-0 z-10 shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
                  {/* The konto and its name (and the analytic picked) as the first header row. */}
                  <TableRow className="hover:bg-transparent">
                    <TableHead colSpan={span} className="bg-background h-auto border-b py-1.5 font-normal whitespace-normal">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <span>
                          <span className="text-muted-foreground">Konto</span>{" "}
                          <span className="text-brand font-semibold tabular-nums">{target.konto}</span>
                          <span className="text-muted-foreground mx-2">·</span>
                          <span className="font-medium">{target.name}</span>
                        </span>
                        {/* Beside the konto's name: which analytic is shown (user, 2026-12-14). */}
                        {grouped && (
                          <AnalyticPicker kind={kindLabel} analytics={analytics} picked={picked} onPick={setPicked} />
                        )}
                        {selection && (
                          <span className="ms-auto flex flex-wrap items-center gap-2 tabular-nums">
                            <span className="text-muted-foreground">Sabira se</span>
                            {selection.columnControl}
                            <span className="text-muted-foreground">
                              Označeno {pickedRows.length} od {allIds.length} ·{" "}
                              <span className="text-foreground font-semibold">{formatAmount(pickedSum)}</span>
                            </span>
                          </span>
                        )}
                      </div>
                    </TableHead>
                  </TableRow>
                  <TableRow className="hover:bg-transparent">
                    {picking && (
                      <TableHead className="w-10">
                        <Checkbox
                          checked={stateOf(rows)}
                          disabled={rows.length === 0}
                          aria-label="Označi sve prikazane stavke"
                          onCheckedChange={(v) => setOn(rows, v === true)}
                        />
                      </TableHead>
                    )}
                    {columns.map((c) => (
                      <TableHead
                        key={c.name}
                        className={cn(
                          "whitespace-nowrap",
                          isAmount(c) && "bg-brand/10 text-brand text-end",
                          summed(c.name) && "bg-brand/25 underline decoration-2 underline-offset-4",
                        )}
                      >
                        {c.name}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={span} className="text-muted-foreground py-6 text-center">
                        {wanted ? "Nijedna stavka ne odgovara pretrazi." : "Konto nema stavki."}
                      </TableCell>
                    </TableRow>
                  )}
                  {sections.map(({ group, rows: part }) => (
                    <Fragment key={group?.key ?? "all"}>
                      {group && (
                        // The analytic's heading with its totals; a click shows only it.
                        <TableRow
                          className="bg-muted/60 hover:bg-muted cursor-pointer border-t-2"
                          title="Prikaži samo ovu analitiku"
                          onClick={() => setPicked(group.key)}
                        >
                          {picking && (
                            <TableCell onClick={(e) => e.stopPropagation()} className="cursor-default">
                              <Checkbox
                                checked={stateOf(part)}
                                aria-label={`Označi stavke: ${group.name || group.code}`}
                                onCheckedChange={(v) => setOn(part, v === true)}
                              />
                            </TableCell>
                          )}
                          <TableCell colSpan={textColumns} className="font-semibold whitespace-normal">
                            {group.code && <span className="text-brand tabular-nums">{group.code}</span>}
                            {group.code && <span className="text-muted-foreground mx-2">·</span>}
                            {group.name || "Bez analitike"}
                            <span className="text-muted-foreground ms-2 text-xs font-normal">({part.length})</span>
                          </TableCell>
                          {columns.filter(isAmount).map((c) => {
                            const v = sumsOf(part)[c.name];
                            return (
                              <TableCell
                                key={c.name}
                                className={cn(
                                  "bg-brand/10 text-end font-semibold tabular-nums",
                                  typeof v === "number" && v < 0 && "text-destructive",
                                )}
                              >
                                {typeof v === "number" ? formatAmount(v) : null}
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      )}
                      {part.map((r, i) => (
                        <TableRow
                          key={i}
                          className={cn("hover:bg-transparent", picking && isOn(String(r[ENTRY_KEY])) && "bg-brand/10 hover:bg-brand/10")}
                        >
                          {picking && (
                            <TableCell>
                              <Checkbox
                                checked={isOn(String(r[ENTRY_KEY]))}
                                aria-label="Označi stavku"
                                onCheckedChange={(v) => setOn([r], v === true)}
                              />
                            </TableCell>
                          )}
                          {columns.map((c) => {
                            const v = r[c.name];
                            return (
                              <TableCell
                                key={c.name}
                                className={cn(
                                  isAmount(c) ? "bg-brand/5 text-end font-medium tabular-nums" : "whitespace-normal",
                                  group && !isAmount(c) && c === columns[0] && "ps-6",
                                  typeof v === "number" && v < 0 && "text-destructive",
                                )}
                              >
                                {cellOf(c, v)}
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      ))}
                    </Fragment>
                  ))}
                </TableBody>
                {rows.length > 0 && (
                  <tfoot className="bg-muted sticky bottom-0 shadow-[inset_0_1px_0_var(--border)]">
                    <TableRow className="hover:bg-transparent">
                      {picking && <TableCell />}
                      {columns.map((c, i) => (
                        <TableCell key={c.name} className={cn("font-semibold", isAmount(c) && "bg-brand/10 text-end tabular-nums")}>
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

/** The analytic shown (combobox with search): every one grouped ("Sve") or one of them. */
function AnalyticPicker({
  kind,
  analytics,
  picked,
  onPick,
}: {
  kind: string;
  analytics: TimAnalyticGroup[];
  picked: string | null;
  onPick: (key: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = analytics.find((a) => a.key === picked) ?? null;
  const pick = (key: string | null) => {
    onPick(key);
    setOpen(false);
  };
  return (
    <span className="flex items-center gap-2">
      <span className="text-muted-foreground">{kind}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            role="combobox"
            aria-expanded={open}
            aria-label={`Izbor: ${kind}`}
            className="h-7 w-80 max-w-[50vw] justify-between font-normal"
          >
            <span className="truncate">
              {current ? (
                <>
                  {current.code && <span className="text-brand me-1.5 font-medium tabular-nums">{current.code}</span>}
                  {current.name || "Bez analitike"}
                </>
              ) : (
                `Sve (${analytics.length})`
              )}
            </span>
            <ChevronsUpDown className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-96 p-0">
          <Command>
            <CommandInput placeholder="Pretraži šifru ili naziv…" />
            <CommandList className="max-h-[50svh]">
              <CommandEmpty>Nema rezultata.</CommandEmpty>
              <CommandItem value={`sve svi ${analytics.length}`} onSelect={() => pick(null)}>
                <Check className={cn(picked !== null && "invisible")} />
                Sve ({analytics.length})
              </CommandItem>
              {analytics.map((a) => (
                <CommandItem key={a.key} value={`${a.key} ${a.code} ${a.name}`} onSelect={() => pick(a.key)}>
                  <Check className={cn(picked !== a.key && "invisible")} />
                  <span className="min-w-0 flex-1">
                    {a.code && <span className="text-muted-foreground me-1.5 tabular-nums">{a.code}</span>}
                    {a.name || "Bez analitike"}
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">{a.count}</span>
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </span>
  );
}

/**
 * The order (Nalog) of an entry, shown when the mouse rests on it (user, 2026-12-14): read from
 * TiM ERP through TIM automatizacija the first time, then kept for the open card (`cache`).
 */
export function NalogHover({
  nalog,
  konto,
  analytic,
  state,
  onOpen,
  children,
}: {
  nalog: string;
  konto: string; // the card's konto: its lines are marked
  analytic?: string; // mark only the lines of this analytic (a fixed asset's code)
  state: OrderState | undefined;
  onOpen: (nalog: string) => void;
  children: React.ReactNode;
}) {
  return (
    <HoverCard openDelay={350} closeDelay={100} onOpenChange={(o) => o && onOpen(nalog)}>
      <HoverCardTrigger asChild>
        <span className="hover:text-brand underline decoration-dotted underline-offset-2">{children}</span>
      </HoverCardTrigger>
      <HoverCardContent
        side="right"
        align="start"
        collisionPadding={16}
        // An opening order has hundreds of lines: scrolled inside the card. The wheel event stays here,
        // because the dialog under it would block scrolling outside itself.
        className="max-h-[min(80svh,var(--radix-hover-card-content-available-height))] w-[34rem] max-w-[90vw] overflow-y-auto p-0 text-sm"
        onWheel={(e) => e.stopPropagation()}
      >
        {!state || state.loading ? (
          <p className="text-muted-foreground flex items-center gap-2 p-4">
            <Loader2 className="size-4 animate-spin" /> Nalog {nalog} se čita iz TiM ERP-a…
          </p>
        ) : "error" in state ? (
          <p className="text-destructive p-4">{state.error}</p>
        ) : state.orders.length === 0 ? (
          <p className="text-muted-foreground p-4">Nalog {nalog} nije pronađen u TiM ERP-u.</p>
        ) : (
          <div className="divide-y">
            {state.orders.map((o) => (
              <OrderView key={o.nalog} order={o} konto={konto} analytic={analytic} />
            ))}
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}

/** One financial order: facts, items with totals, links (also used by Predzaključne radnje). */
export function OrderView({ order: o, konto, analytic }: { order: Order; konto: string; analytic?: string }) {
  const marked = (st: Order["stavke"][number]) =>
    st.konto === konto && (analytic === undefined || (st.analiticka_sifra ?? "").trim() === analytic);
  const facts: [string, string | null][] = [
    ["Datum", o.datum ? day(o.datum) : null],
    ["Dokument", o.dokument],
    ["Status", o.status],
    ["Opis", o.opis],
  ];
  return (
    <div className="grid gap-3 p-4">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-brand text-base font-semibold tabular-nums">{o.nalog}</span>
        <span className="text-muted-foreground text-end">{[o.vrsta, o.podvrsta].filter(Boolean).join(" · ")}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {facts
          .filter(([, v]) => v)
          .map(([label, v]) => (
            <Fragment key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{v}</dd>
            </Fragment>
          ))}
      </dl>
      <div className="overflow-hidden rounded-md border">
        <table className="w-full text-xs [&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0">
          <thead className="bg-muted">
            <tr className="border-b">
              <th className="px-2 py-1.5 text-start font-medium">Konto</th>
              <th className="px-2 py-1.5 text-start font-medium">Analitika</th>
              <th className="bg-brand/10 text-brand px-2 py-1.5 text-end font-medium">Duguje</th>
              <th className="bg-brand/10 text-brand px-2 py-1.5 text-end font-medium">Potražuje</th>
            </tr>
          </thead>
          <tbody>
            {o.stavke.map((st, i) => (
              <tr key={i} className={cn("border-b last:border-b-0", marked(st) && "bg-brand-accent/15 font-semibold")}>
                <td className="px-2 py-1 tabular-nums">{st.konto}</td>
                <td className="px-2 py-1">
                  {[st.analiticka_sifra, st.analitika].filter(Boolean).join(" ") || "-"}
                </td>
                <td className="bg-brand/5 px-2 py-1 text-end tabular-nums">{st.duguje ? formatAmount(st.duguje) : ""}</td>
                <td className="bg-brand/5 px-2 py-1 text-end tabular-nums">{st.potrazuje ? formatAmount(st.potrazuje) : ""}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-muted border-t font-semibold">
            <tr>
              <td className="px-2 py-1.5" colSpan={2}>
                Ukupno{o.saldo ? ` · saldo ${formatAmount(o.saldo)}` : ""}
              </td>
              <td className="bg-brand/10 px-2 py-1.5 text-end tabular-nums">{formatAmount(o.duguje)}</td>
              <td className="bg-brand/10 px-2 py-1.5 text-end tabular-nums">{formatAmount(o.potrazuje)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {o.veze.length > 0 && <p className="text-muted-foreground text-xs">Povezano: {o.veze.join(", ")}</p>}
      {(o.kreirao || o.izmenio) && (
        <p className="text-muted-foreground text-xs">
          {[o.kreirao && `Kreirao: ${o.kreirao}`, o.izmenio && `Izmenio: ${o.izmenio}`].filter(Boolean).join(" · ")}
        </p>
      )}
    </div>
  );
}
