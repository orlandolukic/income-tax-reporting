import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronRight, FileText, ListChecks, Loader2, ListPlus, RotateCcw, Search, TriangleAlert } from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatNumber } from "@/lib/excel-format";
import {
  type CardRow,
  type CardSelection,
  ENTRY_KEY,
  entryAmount,
  KontoAnalyticDialog,
  type KontoAnalyticTarget,
} from "@/components/KontoAnalytic";
import { matches, searchText } from "@/lib/search";
import { cn } from "@/lib/utils";
import { getLogger } from "@/logger";

const logger = getLogger("timAccounts");

/**
 * The synthetic report fetched from TIM automatizacija, as konta (user, 2026-12-13): a preview
 * popup ("Pregled konta") and a picker ("Izbor iz konta") that writes the sum of the checked konta
 * into a field of the column "Ostvareni iznosi" (Poreski bilans). The backend turns the
 * stored report into the konto list (GET .../tim-report/synthetic, app/tim.py synthetic_accounts):
 * per konto its sums in TIM's amount columns (Duguje PS, Potražuje PS, Duguje, Potražuje, Saldo)
 * and its analytic rows.
 */

export type TimAnalytic = { code: string; name: string; values: Record<string, number | null> };
export type TimAccount = { konto: string; name: string; sums: Record<string, number | null>; rows: TimAnalytic[] };
export type TimAccounts = {
  tim_company: string;
  fetched_at: string;
  fetched_by: string;
  columns: string[];
  accounts: TimAccount[];
  totals: Record<string, number | null>;
  // Total balance (Saldo, else Duguje - Potražuje); not 0 means the books don't balance.
  balance?: number | null;
  // Klasa 5 = Duguje of konta 5000-5999, Klasa 6 = Potražuje of konta 6000-6999; result = 6 - 5.
  classes?: { klasa5: number; klasa6: number; result: number; konta5: number; konta6: number } | null;
  // Specification per Aktiva, Kapital, Pasiva, Rashodi, Prihodi (step 1 page).
  groups?: TimGroupTotal[];
  // Konta whose balance looks wrong (step 2 page "Provera salda").
  findings?: TimBalanceFinding[];
  // The konta whose analytic card is stored: konto -> when fetched (user, 2026-12-13).
  analytic?: Record<string, string>;
};
export type TimGroupTotal = { key: string; label: string; classes: string[]; konta: number; sums: Record<string, number> };
export type TimBalanceFinding = {
  konto: string;
  name: string;
  saldo: number; // positive = debit
  rule: string;
  message: string;
  amount: number; // what can be added to the expenses
};

const AMOUNT_FORMAT = "#,##0.00";
// The konto popups always use the window's full height, the table fills what is left (user, 2026-12-13).
const FULL_HEIGHT = "flex h-[calc(100svh-2rem)] max-h-[calc(100svh-2rem)] flex-col sm:max-w-6xl";

function Amount({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return <span className="text-muted-foreground">-</span>;
  const text = formatNumber(value, AMOUNT_FORMAT).text;
  return <span className={cn(value < 0 && "text-destructive")}>{value < 0 && !text.startsWith("-") ? `-${text}` : text}</span>;
}

export function formatAmount(value: number): string {
  const text = formatNumber(value, AMOUNT_FORMAT).text;
  return value < 0 && !text.startsWith("-") ? `-${text}` : text;
}

/** The stored synthetic report as konta; loaded when `version` is set (a new fetch changes it). */
export function useTimAccounts(year: number, row: number, version: string | null) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  const [data, setData] = useState<TimAccounts | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    if (!version) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/reporting-years/${year}/companies/${row}/tim-report/synthetic`);
        if (res.status === 401) {
          expired.current();
          return;
        }
        if (!res.ok) {
          const detail = (await res.json().catch(() => null))?.detail;
          throw new Error(typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`);
        }
        const body = (await res.json()) as TimAccounts;
        if (!cancelled) setData(body);
      } catch (err) {
        logger.error(`Loading the TIM synthetic report failed for ${year}, row ${row}`, err);
        if (!cancelled) setError(err instanceof Error ? err.message : "Sintetika nije mogla da se učita.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [year, row, version]);

  return { data, error, loading: Boolean(version) && !data && !error };
}

/**
 * The konto table: konto, name and the amount columns; a konto opens to its analytic rows. With
 * `onCheck` every konto has a checkbox (picker; `defaults` marks the field's default konta and
 * `sumColumn` the column that is summed). Always as tall as the popup (user, 2026-12-13).
 */
/** The picker's tabs (user, 2026-12-13): all konta, expenses (class 5), revenue (class 6). */
// Aktiva (classes 0-2), Pasiva (class 4: liabilities) and Kapital (class 3) as their own tabs
// (user, 2026-12-13; Kapital apart, so Pasiva here is class 4 only).
export type KontoGroup = "svi" | "rashodi" | "prihodi" | "aktiva" | "pasiva" | "kapital";
export const GROUPS: { key: KontoGroup; label: string; classes: string[]; total: string }[] = [
  { key: "svi", label: "Svi", classes: [], total: "Ukupno" },
  { key: "rashodi", label: "Rashodi", classes: ["5"], total: "Ukupno rashodi (klasa 5)" },
  { key: "prihodi", label: "Prihodi", classes: ["6"], total: "Ukupno prihodi (klasa 6)" },
  { key: "aktiva", label: "Aktiva", classes: ["0", "1", "2"], total: "Ukupno aktiva (klase 0–2)" },
  { key: "pasiva", label: "Pasiva", classes: ["4"], total: "Ukupno pasiva (klasa 4)" },
  { key: "kapital", label: "Kapital", classes: ["3"], total: "Ukupno kapital (klasa 3)" },
];
const groupOf = (key: KontoGroup) => GROUPS.find((g) => g.key === key) ?? GROUPS[0];

/**
 * Konto ranges typed by the user (user, 2026-12-13), separated by commas, semicolons or spaces:
 * "45-46" = every konto from 4500 up to, not including, 4600 (the start's prefix up to the end's,
 * as "konta 5-6" = class 5); "5627" or "554" = every konto starting with it; "45-45" = 45.
 * Returns the test, or the token that isn't a range.
 */
export function parseKontoRanges(text: string): { test: (konto: string) => boolean } | { error: string } {
  const tokens = text.split(/[,;\s]+/).map((t) => t.trim()).filter(Boolean);
  const tests: ((digits: string) => boolean)[] = [];
  for (const token of tokens) {
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(token);
    if (!m) return { error: token };
    const [, from, to] = m;
    if (!to || to === from) {
      tests.push((d) => d.startsWith(from));
      continue;
    }
    const width = Math.max(from.length, to.length);
    const a = from.padEnd(width, "0");
    const b = to.padEnd(width, "0");
    if (b < a) return { error: token };
    tests.push((d) => {
      const x = d.slice(0, width).padEnd(width, "0");
      return x >= a && x < b;
    });
  }
  return { test: (konto) => tests.some((t) => t(konto.replace(/\D/g, ""))) };
}

export function AccountsTable({
  data,
  query,
  group = "svi",
  checked,
  defaults,
  sumColumn,
  onCheck,
  className,
  analyticFor,
  partial,
  cardSelection,
  onCardLoaded,
}: {
  data: TimAccounts;
  query: string;
  // The company year: a konto's values open its analytic card (fetched from TIM on demand).
  analyticFor?: { year: number; row: number };
  className?: string; // the scroll box (default: fills a flex column, as in the popups)
  group?: KontoGroup;
  checked?: Set<string>;
  defaults?: Set<string>;
  sumColumn?: (konto: string) => string;
  onCheck?: (konto: string) => void;
  // Konta of which only some analytic entries are picked: konto -> entry ids (checkbox "−").
  partial?: Record<string, string[]>;
  // The analytic card opened from the picker: its entries can be picked too (user, 2026-12-14).
  cardSelection?: (konto: string) => CardSelection | undefined;
  onCardLoaded?: (konto: string, rows: CardRow[]) => void;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [card, setCard] = useState<KontoAnalyticTarget | null>(null);
  // Cards fetched while the table is shown, with the stored ones.
  const [fetchedNow, setFetchedNow] = useState<Record<string, string>>({});
  const cards = { ...(data.analytic ?? {}), ...fetchedNow };
  const wanted = searchText(query);
  const shown = useMemo(() => {
    const classes = groupOf(group).classes;
    const inGroup = classes.length
      ? data.accounts.filter((a) => classes.includes(a.konto.trim().charAt(0)))
      : data.accounts;
    return wanted
      ? inGroup.filter(
          (a) => matches(wanted, [a.konto, a.name]) || a.rows.some((r) => matches(wanted, [r.code, r.name])),
        )
      : inGroup;
  }, [data.accounts, wanted, group]);
  // The footer: TIM's totals for every konto, else the sums of the konta of the tab.
  const totals = useMemo(() => {
    if (group === "svi") return data.totals;
    const out: Record<string, number | null> = {};
    for (const c of data.columns) out[c] = Math.round(shown.reduce((s, a) => s + (a.sums[c] ?? 0), 0) * 100) / 100;
    return out;
  }, [group, data.totals, data.columns, shown]);
  const toggleOpen = (konto: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (next.has(konto)) next.delete(konto);
      else next.add(konto);
      return next;
    });
  const picking = Boolean(onCheck);
  const span = 2 + data.columns.length + (picking ? 1 : 0);
  // The column summed: one for every konto, or by konto ("auto"); the header marks a single one.
  const headerColumn = useMemo(() => {
    if (!sumColumn) return undefined;
    const used = new Set(shown.map((a) => sumColumn(a.konto)));
    return used.size === 1 ? [...used][0] : undefined;
  }, [sumColumn, shown]);

  return (
    <div className={cn("min-h-0 flex-1 overflow-auto rounded-md border", className)}>
      <table className="w-full caption-bottom text-sm [&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0">
        <TableHeader className="bg-muted sticky top-0 z-10 shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
          <TableRow className="hover:bg-transparent">
            {picking && (
              <TableHead className="w-10">
                <span className="sr-only">Izbor</span>
              </TableHead>
            )}
            <TableHead className="w-24">Konto</TableHead>
            <TableHead>Naziv</TableHead>
            {data.columns.map((c) => (
              <TableHead key={c} className={cn("text-end whitespace-nowrap", c === headerColumn && "bg-brand/5 text-brand")}>
                {c}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.length === 0 && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={span} className="text-muted-foreground py-6 text-center">
                {wanted ? "Nijedan konto ne odgovara pretrazi." : "Sintetika nema konta."}
              </TableCell>
            </TableRow>
          )}
          {shown.map((account) => {
            const isOpen = open.has(account.konto) || (Boolean(wanted) && !matches(wanted, [account.konto, account.name]));
            const some = partial?.[account.konto]?.length ?? 0;
            const on = (checked?.has(account.konto) ?? false) || some > 0;
            return (
              <Fragment key={account.konto}>
                <TableRow className={cn("hover:bg-transparent", on && "bg-brand/10 hover:bg-brand/10")}>
                  {picking && (
                    <TableCell className="align-middle">
                      <Checkbox
                        checked={some > 0 ? "indeterminate" : on}
                        aria-label={`Izaberi konto ${account.konto}`}
                        onCheckedChange={() => onCheck?.(account.konto)}
                      />
                    </TableCell>
                  )}
                  <TableCell className="font-medium tabular-nums">
                    <span className="flex items-center gap-1">
                      {/* The chevron opens the konto's analytic rows of the synthetic report; the
                          konto number opens its analytic card (user, 2026-12-14). */}
                      <button
                        type="button"
                        className="hover:text-brand cursor-pointer disabled:cursor-default"
                        disabled={account.rows.length === 0}
                        aria-expanded={isOpen}
                        aria-label={`Prikaži analitiku konta ${account.konto}`}
                        title={account.rows.length ? "Prikaži analitiku konta" : undefined}
                        onClick={() => toggleOpen(account.konto)}
                      >
                        <ChevronRight
                          className={cn("size-4 transition-transform", isOpen && "rotate-90", !account.rows.length && "invisible")}
                        />
                      </button>
                      {analyticFor ? (
                        <button
                          type="button"
                          className="hover:text-brand cursor-pointer underline-offset-2 hover:underline"
                          title="Analitička kartica konta"
                          onClick={() => setCard({ ...analyticFor, konto: account.konto, name: account.name })}
                        >
                          {account.konto}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="hover:text-brand cursor-pointer disabled:cursor-default"
                          disabled={account.rows.length === 0}
                          onClick={() => toggleOpen(account.konto)}
                        >
                          {account.konto}
                        </button>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {account.name}
                    {account.rows.length > 0 && (
                      <span className="text-muted-foreground ms-2 text-xs">({account.rows.length})</span>
                    )}
                    {cards[account.konto] && (
                      <span
                        className="border-brand/40 bg-brand/10 text-brand ms-2 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs"
                        title={`Analitička kartica preuzeta ${new Date(cards[account.konto]).toLocaleString("sr-Latn-RS", { dateStyle: "short", timeStyle: "short" })}; preuzima se ponovo sa izveštajem.`}
                      >
                        <FileText className="size-3" />
                        kartica
                      </span>
                    )}
                    {some > 0 && (
                      <button
                        type="button"
                        className="border-brand/40 bg-brand/10 text-brand ms-2 cursor-pointer rounded border px-1.5 py-0.5 text-xs"
                        title="Označene su pojedine stavke analitike; otvori analitičku karticu"
                        onClick={() => analyticFor && setCard({ ...analyticFor, konto: account.konto, name: account.name })}
                      >
                        {some} {some % 10 === 1 && some % 100 !== 11 ? "stavka" : "stavki"}
                      </button>
                    )}
                    {defaults?.has(account.konto) && (
                      <span className="border-chart-2/40 bg-chart-2/10 text-chart-2 ms-2 rounded border px-1.5 py-0.5 text-xs">
                        podrazumevano
                      </span>
                    )}
                  </TableCell>
                  {data.columns.map((c) => (
                    <TableCell
                      key={c}
                      className={cn(
                        "text-end tabular-nums",
                        sumColumn?.(account.konto) === c && "bg-brand/5",
                        on && sumColumn?.(account.konto) === c && "font-semibold",
                      )}
                    >
                      {analyticFor ? (
                        <button
                          type="button"
                          className="hover:text-brand cursor-pointer underline-offset-2 hover:underline"
                          title="Analitička kartica konta"
                          onClick={() => setCard({ ...analyticFor, konto: account.konto, name: account.name })}
                        >
                          <Amount value={account.sums[c]} />
                        </button>
                      ) : (
                        <Amount value={account.sums[c]} />
                      )}
                    </TableCell>
                  ))}
                </TableRow>
                {isOpen &&
                  account.rows.map((r, i) => (
                    <TableRow key={`${r.code}-${i}`} className="bg-muted/40 text-muted-foreground hover:bg-muted/40">
                      {picking && <TableCell />}
                      <TableCell className="ps-8 text-xs tabular-nums">{r.code}</TableCell>
                      <TableCell className="text-xs whitespace-normal">{r.name}</TableCell>
                      {data.columns.map((c) => (
                        <TableCell key={c} className="text-end text-xs tabular-nums">
                          <Amount value={r.values[c]} />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
              </Fragment>
            );
          })}
        </TableBody>
        {!wanted && Object.keys(totals).length > 0 && (
          <tfoot className="bg-muted sticky bottom-0 shadow-[inset_0_1px_0_var(--border)]">
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={picking ? 3 : 2} className="font-semibold">
                {groupOf(group).total}
              </TableCell>
              {data.columns.map((c) => (
                <TableCell key={c} className="text-end font-semibold tabular-nums">
                  {c in totals ? <Amount value={totals[c]} /> : null}
                </TableCell>
              ))}
            </TableRow>
          </tfoot>
        )}
      </table>
      {card && (
        <KontoAnalyticDialog
          target={card}
          selection={cardSelection?.(card.konto)}
          onLoaded={onCardLoaded}
          onClose={() => setCard(null)}
          onFetched={(konto, at) => setFetchedNow((now) => ({ ...now, [konto]: at }))}
        />
      )}
    </div>
  );
}

export function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative">
      <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
      <Input
        value={value}
        placeholder="Pretraži konto, naziv ili analitiku…"
        aria-label="Pretraži konta"
        className="ps-8"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** At the beginning of the report (user, 2026-12-13): a red message when its total balance is
 * not 0,00, i.e. the books don't balance. */
export function BalanceAlert({ data }: { data: TimAccounts }) {
  if (data.balance === null || data.balance === undefined || data.balance === 0) return null;
  return (
    <Alert variant="destructive" className="border-destructive/50 bg-destructive/10">
      <TriangleAlert />
      <AlertDescription className="text-destructive">
        <span>
          <span className="font-semibold">Sintetika nije u ravnoteži.</span> Ukupan saldo je{" "}
          <span className="font-semibold tabular-nums">{formatAmount(data.balance)}</span>, a mora biti 0,00. Proverite
          knjiženja u TiM ERP-u i preuzmite izveštaj ponovo.
        </span>
      </AlertDescription>
    </Alert>
  );
}

/** Klasa 5, Klasa 6 and their result from the report (user, 2026-12-13): the totals of all konta
 * of class 5 (Duguje: expenses) and class 6 (Potražuje: revenue), the same in an open year and in
 * one closed to class 7. Colours as on the PB-1 page: Klasa 5 red, Klasa 6 green, the result by
 * its sign. */
export function ClassTiles({ data }: { data: TimAccounts }) {
  const c = data.classes;
  if (!c) return null;
  const tiles = [
    { label: "Klasa 5 (rashodi)", hint: `Duguje, ${c.konta5} konta 5000–5999`, value: c.klasa5, tone: "text-destructive" },
    { label: "Klasa 6 (prihodi)", hint: `Potražuje, ${c.konta6} konta 6000–6999`, value: c.klasa6, tone: "text-success" },
    {
      label: "Rezultat (6 - 5)",
      hint: c.result > 0 ? "Dobitak" : c.result < 0 ? "Gubitak" : "Nula",
      value: c.result,
      tone: c.result > 0 ? "text-success" : c.result < 0 ? "text-destructive" : "",
    },
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {tiles.map((t) => (
        <div key={t.label} className="bg-muted/40 rounded-lg border px-4 py-3">
          <div className="text-muted-foreground text-xs font-medium">{t.label}</div>
          <div className={cn("text-xl font-semibold tabular-nums", t.tone)}>{formatAmount(t.value)}</div>
          <div className="text-muted-foreground text-xs">{t.hint}</div>
        </div>
      ))}
    </div>
  );
}

function fetchedLine(data: TimAccounts): string {
  const at = new Date(data.fetched_at).toLocaleString("sr-Latn-RS", { dateStyle: "short", timeStyle: "short" });
  return `${data.tim_company} · preuzeto ${at}, ${data.fetched_by} · ${data.accounts.length} konta`;
}

function Body({
  accounts,
  children,
}: {
  accounts: { data: TimAccounts | null; error: string | null; loading: boolean };
  children: (data: TimAccounts) => ReactNode;
}) {
  if (accounts.error)
    return (
      <Alert variant="destructive">
        <AlertDescription>{accounts.error}</AlertDescription>
      </Alert>
    );
  if (!accounts.data)
    return (
      <p className="text-muted-foreground flex items-center gap-2 py-6 text-sm">
        <Loader2 className="size-4 animate-spin" /> Učitavanje sintetike…
      </p>
    );
  return <>{children(accounts.data)}</>;
}

export type AccountsState = ReturnType<typeof useTimAccounts>;

/** The tabs of the konto groups (Svi, Rashodi, Prihodi, Aktiva, Pasiva, Kapital). */
export function KontoGroupTabs({ value, onChange }: { value: KontoGroup; onChange: (group: KontoGroup) => void }) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as KontoGroup)}>
      <TabsList>
        {GROUPS.map((g) => (
          <TabsTrigger key={g.key} value={g.key}>
            {g.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** "Pregled konta": the synthetic report as konta, in a popup (view only). */
export function TimAccountsPreview({
  accounts,
  analyticFor,
}: {
  accounts: AccountsState;
  analyticFor?: { year: number; row: number };
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="border-chart-2/40 bg-chart-2/10 text-chart-2 hover:bg-chart-2/20 hover:text-chart-2"
        title="Pregled konta iz sintetike preuzete iz TIM automatizacije"
        onClick={() => setOpen(true)}
      >
        <BookOpen />
        Pregled konta
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={FULL_HEIGHT}>
          <DialogHeader>
            <DialogTitle>Pregled konta (sintetika)</DialogTitle>
            <DialogDescription>
              {accounts.data ? fetchedLine(accounts.data) : "Stanje u poslovnim knjigama iz TIM automatizacije."}
            </DialogDescription>
          </DialogHeader>
          {accounts.data && <BalanceAlert data={accounts.data} />}
          {accounts.data && <ClassTiles data={accounts.data} />}
          <SearchBox value={query} onChange={setQuery} />
          <Body accounts={accounts}>{(data) => <AccountsTable data={data} query={query} analyticFor={analyticFor} />}</Body>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The field the picker writes into: its row and column, and its line as shown. */
export type TimPickTarget = { row: number; column: string; label: string; current: number | null };

/** The konta chosen for a field (GET / PUT / DELETE .../tim-report/konto-choice/...; app/tim.py). */
type KontoChoice = {
  konta: string[];
  amount_column: string;
  absolute: boolean; // the sum is written without its sign
  entries?: Record<string, string[]>; // konto -> analytic entries picked (only some of them)
  default: boolean; // nothing stored: the field's defaults
  default_konta: string[];
  default_column: string;
  prefixes: string[]; // the konto numbers of the field's Konto column
  default_group: KontoGroup; // the tab it opens on (III Usklađivanje rashoda: rashodi, IV ... prihoda: prihodi)
  updated_by?: string | null;
  updated_at?: string | null;
};

/**
 * "Izbor iz konta" (user, 2026-12-13): the synthetic report with a checkbox per konto. The field's
 * default konta (from its Konto column, 670x / 570x for lines 4 / 5) are checked at first; the
 * user checks or unchecks others and chooses the amount column; the sum of the checked konta in
 * that column is written into the field, and the choice is kept for the company (every year and
 * both reports) until "Vrati podrazumevana konta".
 */
/** "auto": an expense konto (class 5) counts its Duguje, a revenue konto (class 6) its Potražuje,
 * any other its Saldo (user, 2026-12-13). */
const AUTO_COLUMN = "auto";
function autoColumn(konto: string): string {
  const k = konto.trim();
  return k.startsWith("5") ? "Duguje" : k.startsWith("6") ? "Potražuje" : "Saldo";
}

/** A default konto number as the konta it covers: "554" -> "554 (5540–5549)". */
function prefixRange(prefix: string): string {
  return prefix.length >= 4 ? prefix : `${prefix} (${prefix.padEnd(4, "0")}–${prefix.padEnd(4, "9")})`;
}

/** The synthetic column summed (picker and its analytic cards). */
function ColumnSelect({
  value,
  columns,
  onChange,
  className,
}: {
  value: string;
  columns: string[];
  onChange: (column: string) => void;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={!columns.length}>
      <SelectTrigger className={cn("w-80", className)} aria-label="Kolona koja se sabira">
        <SelectValue placeholder="Kolona" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={AUTO_COLUMN}>Rashodi Duguje, prihodi Potražuje</SelectItem>
        {columns.map((c) => (
          <SelectItem key={c} value={c}>
            {c}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** "1 konto", "3 konta", "11 konta" (Serbian plural). */
function kontaCount(n: number): string {
  return `${n} ${n % 10 === 1 && n % 100 !== 11 ? "konto" : "konta"}`;
}

export function TimKontoPicker({
  year,
  row,
  accounts,
  target,
  onClose,
  onWrite,
}: {
  year: number;
  row: number;
  accounts: AccountsState;
  target: TimPickTarget | null;
  onClose: () => void;
  onWrite: (value: number) => void;
}) {
  const { markSessionExpired } = useAuth();
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState<KontoChoice | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [column, setColumn] = useState("");
  const [absolute, setAbsolute] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState<KontoGroup>("svi");
  const [ranges, setRanges] = useState("");
  const [rangeNote, setRangeNote] = useState<{ text: string; bad: boolean } | null>(null);
  // Konta of which only some analytic entries are picked (konto -> ids), and the cards' entries
  // loaded to sum them (user, 2026-12-14).
  const [entries, setEntries] = useState<Record<string, string[]>>({});
  const [cardRows, setCardRows] = useState<Record<string, CardRow[]>>({});
  const url = target
    ? `/api/reporting-years/${year}/companies/${row}/tim-report/konto-choice/poreski-bilans/${target.row}/${target.column}`
    : null;

  const call = async (method: "GET" | "PUT" | "DELETE", body?: unknown): Promise<KontoChoice | null> => {
    if (!url) return null;
    const res = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
      markSessionExpired();
      return null;
    }
    if (!res.ok) {
      const detail = (await res.json().catch(() => null))?.detail;
      throw new Error(typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`);
    }
    return (await res.json()) as KontoChoice;
  };
  const apply = (c: KontoChoice | null, opening = false) => {
    if (!c) return;
    setChoice(c);
    setChecked(new Set(c.konta));
    setEntries(c.entries ?? {});
    setColumn(c.amount_column);
    setAbsolute(Boolean(c.absolute));
    if (opening) setGroup(c.default_group ?? "svi");
  };

  useEffect(() => {
    setQuery("");
    setGroup("svi");
    setRanges("");
    setRangeNote(null);
    setChoice(null);
    setChecked(new Set());
    setEntries({});
    setError(null);
    if (!url) return;
    let cancelled = false;
    (async () => {
      try {
        const c = await call("GET");
        if (!cancelled) apply(c, true);
      } catch (err) {
        logger.error(`Loading the konto choice failed (${url})`, err);
        if (!cancelled) setError(err instanceof Error ? err.message : "Izbor konta nije mogao da se učita.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  const data = accounts.data;
  const columns = data?.columns ?? [];
  const chosen = (data?.accounts ?? []).filter((a) => checked.has(a.konto) || entries[a.konto]?.length);
  const columnFor = useCallback((konto: string) => (column === AUTO_COLUMN ? autoColumn(konto) : column), [column]);
  const partSum = (konto: string) => {
    const ids = new Set(entries[konto] ?? []);
    return (cardRows[konto] ?? [])
      .filter((r) => ids.has(String(r[ENTRY_KEY])))
      .reduce((t, r) => t + entryAmount(r, columnFor(konto)), 0);
  };
  const total =
    Math.round(
      chosen.reduce((s, a) => s + (entries[a.konto]?.length ? partSum(a.konto) : (a.sums[columnFor(a.konto)] ?? 0)), 0) * 100,
    ) / 100;
  // The cards of the konta with picked entries, to sum them (stored cards only; GET).
  const partialKonta = Object.keys(entries).filter((k) => entries[k].length && !cardRows[k]).join(",");
  useEffect(() => {
    if (!partialKonta) return;
    let cancelled = false;
    for (const konto of partialKonta.split(",")) {
      (async () => {
        try {
          const res = await fetch(`/api/reporting-years/${year}/companies/${row}/tim-report/analytic/${encodeURIComponent(konto)}`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const body = (await res.json()) as { rows: CardRow[] };
          if (!cancelled) setCardRows((now) => ({ ...now, [konto]: body.rows }));
        } catch (err) {
          logger.error(`Loading the analytic card of konto ${konto} for the picked entries failed`, err);
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [partialKonta, year, row]);
  // The analytic card of a konto, opened from this picker: its entries can be picked.
  const cardSelection = (konto: string): CardSelection => ({
    picked: entries[konto]?.length ? new Set(entries[konto]) : checked.has(konto) ? "all" : "none",
    column: columnFor(konto),
    // The same choice of column as in the picker (user, 2026-12-14).
    columnControl: <ColumnSelect value={column} columns={columns} onChange={setColumn} className="h-7 w-64" />,
    onChange: (picked) => {
      setEntries((now) => {
        const next = { ...now };
        if (picked instanceof Set) next[konto] = [...picked];
        else delete next[konto];
        return next;
      });
      setChecked((now) => {
        const next = new Set(now);
        if (picked === "all") next.add(konto);
        else next.delete(konto);
        return next;
      });
    },
  });
  // Without the minus sign when chosen (user, 2026-12-13: the form's formula already subtracts it).
  const written = absolute ? Math.abs(total) : total;
  const defaults = useMemo(() => new Set(choice?.default_konta ?? []), [choice]);
  // A konto's checkbox: on (the whole konto) / off; a konto with some entries picked ("−") becomes whole.
  const toggle = (konto: string) => {
    const some = Boolean(entries[konto]?.length);
    setEntries((now) => {
      const next = { ...now };
      delete next[konto];
      return next;
    });
    setChecked((now) => {
      const next = new Set(now);
      if (next.has(konto) && !some) next.delete(konto);
      else next.add(konto);
      return next;
    });
  };

  // Check (or uncheck) every konto of the typed ranges, in every tab.
  const markRanges = (on: boolean) => {
    const parsed = parseKontoRanges(ranges);
    if ("error" in parsed) {
      setRangeNote({ text: `„${parsed.error}” nije konto ni raspon (npr. 45-46 ili 5627).`, bad: true });
      return;
    }
    const hit = (data?.accounts ?? []).filter((a) => parsed.test(a.konto)).map((a) => a.konto);
    setChecked((now) => {
      const next = new Set(now);
      for (const k of hit) {
        if (on) next.add(k);
        else next.delete(k);
      }
      return next;
    });
    setRangeNote({
      text: hit.length
        ? `${on ? "Označeno" : "Odznačeno"} konta: ${hit.length} (${hit.slice(0, 8).join(", ")}${hit.length > 8 ? ", …" : ""}).`
        : "Nijedan konto nije u tom rasponu.",
      bad: false,
    });
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      logger.error(`Konto choice request failed (${url})`, err);
      setError(err instanceof Error ? err.message : "Izbor konta nije sačuvan.");
    } finally {
      setBusy(false);
    }
  };
  const write = () =>
    run(async () => {
      const saved = await call("PUT", { konta: [...checked], amount_column: column, absolute, entries });
      if (!saved) return;
      apply(saved);
      onWrite(written);
    });
  const reset = () => run(async () => apply(await call("DELETE")));

  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={FULL_HEIGHT}>
        <DialogHeader>
          <DialogTitle>Izbor iz konta</DialogTitle>
          {/* No visible description (user, 2026-12-14); the field for screen readers only. */}
          <DialogDescription className="sr-only">{target ? `Ostvareni iznosi · ${target.label}` : "Izbor iz konta"}</DialogDescription>
        </DialogHeader>
        {data && <BalanceAlert data={data} />}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-64 flex-1">
            <SearchBox value={query} onChange={setQuery} />
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Sabira se kolona</span>
            <ColumnSelect value={column} columns={columns} onChange={setColumn} />
          </div>
        </div>
        {/* The field's default konta, always in sight (user, 2026-12-13). */}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Podrazumevana konta polja:</span>
          {choice?.prefixes.length ? (
            <>
              {choice.prefixes.map((p) => (
                <span
                  key={p}
                  className="border-chart-2/40 bg-chart-2/10 text-chart-2 rounded-md border px-2 py-0.5 font-medium tabular-nums"
                >
                  {prefixRange(p)}
                </span>
              ))}
              <span className="text-muted-foreground text-xs">
                {choice.default_konta.length
                  ? `u sintetici: ${choice.default_konta.join(", ")}`
                  : "u sintetici nema takvih konta"}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground italic">{choice ? "nema" : "…"}</span>
          )}
        </div>
        <div className="flex flex-wrap items-start gap-3">
          <Tabs value={group} onValueChange={(v) => setGroup(v as KontoGroup)}>
            <TabsList>
              {GROUPS.map((g) => (
                <TabsTrigger key={g.key} value={g.key}>
                  {g.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <form
            className="flex min-w-72 flex-1 flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              markRanges(true);
            }}
          >
            <Input
              value={ranges}
              placeholder="Raspon konta, npr. 45-46, 5627"
              aria-label="Raspon konta"
              aria-invalid={rangeNote?.bad || undefined}
              className="w-64"
              onChange={(e) => {
                setRanges(e.target.value);
                setRangeNote(null);
              }}
            />
            <Button type="submit" variant="outline" size="sm" disabled={!ranges.trim() || !data}>
              <ListChecks />
              Označi raspon
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!ranges.trim() || !data} onClick={() => markRanges(false)}>
              Odznači raspon
            </Button>
            {rangeNote && (
              <span className={cn("text-xs", rangeNote.bad ? "text-destructive" : "text-muted-foreground")}>{rangeNote.text}</span>
            )}
          </form>
        </div>
        <Body accounts={accounts}>
          {(d) => (
            <AccountsTable
              analyticFor={{ year, row }}
              data={d}
              query={query}
              group={group}
              checked={checked}
              defaults={defaults}
              sumColumn={columnFor}
              onCheck={toggle}
              partial={entries}
              cardSelection={cardSelection}
              onCardLoaded={(konto, rows) => setCardRows((now) => ({ ...now, [konto]: rows }))}
            />
          )}
        </Body>
        {/* The footer, minimal (user, 2026-12-14): how many konta, the amount written, "bez minusa"
            and the buttons; the summed column is the select above. */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t pt-4">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            disabled={busy || !choice || choice.default}
            onClick={reset}
          >
            <RotateCcw />
            Vrati podrazumevana konta
          </Button>
          <div className="ms-auto flex flex-wrap items-center gap-x-6 gap-y-3">
            <label className="text-muted-foreground flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox checked={absolute} onCheckedChange={(v) => setAbsolute(v === true)} />
              Bez minusa
            </label>
            <div className="text-end leading-tight">
              <div className="text-muted-foreground text-xs">
                {kontaCount(chosen.length)} · sada {formatAmount(target?.current ?? 0)}
              </div>
              <div className={cn("text-2xl font-semibold tabular-nums", written < 0 && "text-destructive")}>
                {formatAmount(written)}
              </div>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={onClose}>
                Otkaži
              </Button>
              <Button disabled={busy || !choice || !column} onClick={write}>
                {busy ? <Loader2 className="animate-spin" /> : <ListPlus />}
                Upiši u polje
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
