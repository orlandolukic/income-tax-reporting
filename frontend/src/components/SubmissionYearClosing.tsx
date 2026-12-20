import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  CalendarDays,
  Check,
  FileText,
  FlaskConical,
  Info,
  Loader2,
  RefreshCw,
  Trash2,
  Wand2,
} from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { formatAmount } from "@/components/TimAccounts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  formatAmountDone,
  formatAmountTyping,
  parseNumberInput,
} from "@/lib/excel-format";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";
import { useViewParams } from "@/lib/view-state";

const logger = getLogger("SubmissionYearClosing");

/**
 * Submission step 3 "Zatvaranje tekuće godine" (user, 2026-12-14): the class 7 amounts of step 2
 * (order ZAT_KL_56), the order that closes class 7 (7100 / 7110 -> 7200 -> 7210 tax + 7230 rest ->
 * 3410 / 3510, 7210 -> 4810), a simulation of the combinations (book profit / loss, tax / no tax),
 * and at the end the synthetic specification of the class 7 konta after the order. Computed by the
 * backend (app/year_closing.py, GET .../pb1-submission/year-closing?book=&tax=); a preview only.
 */
type Item = {
  step: number;
  posting: number;
  konto: string;
  name: string;
  duguje: number;
  potrazuje: number;
};
type Step = { step: number; title: string; items: Item[] };
// The year-closing order in TiM ERP (GET / POST / DELETE .../pb1-submission/year-closing/order).
type TimOrder = {
  nalog: string;
  vrsta?: string | null;
  podvrsta?: string | null;
  datum?: string | null;
  dokument?: string | null;
  opis?: string | null;
  status?: string | null;
  duguje: number;
  potrazuje: number;
  saldo: number;
  kreirao?: string | null;
  stavke: { konto: string; duguje: number; potrazuje: number }[];
};
export type YearOrderState = {
  document: string;
  exists: boolean;
  order?: TimOrder | null;
  confirmed?: boolean | null;
} | null;
type Spec = {
  konto: string;
  name: string;
  before_duguje: number;
  before_potrazuje: number;
  order_duguje: number;
  order_potrazuje: number;
  after_duguje: number;
  after_potrazuje: number;
  saldo: number;
};
export type YearClosing = {
  source: "order" | "pb1";
  source_note?: string | null;
  nalog?: string | null;
  simulated: boolean;
  book_result: number;
  tax: number;
  tax_base: number;
  form_label: string;
  report_label: string;
  net_result: number;
  tax_label: string;
  real_book_result: number;
  real_tax: number;
  steps: Step[];
  duguje: number;
  potrazuje: number;
  spec_class_seven: Spec[];
  spec_other: Spec[];
};

const TABLE =
  "w-full text-sm [&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0";
const HEAD = "px-2 py-1.5 font-medium";
const AMOUNT_HEAD = "bg-brand/10 text-brand px-2 py-1.5 text-end font-medium";
const AMOUNT = "px-2 py-1 text-end tabular-nums";
// The thick line between the groups of the specification (user, 2026-12-14): Pre naloga | Nalog |
// Posle knjiženja | Saldo. "!" beats the table's 1 px cell borders.
const GROUP_END = "border-r-[3px]! border-r-foreground/30!";
// The capital row (3410 profit / 3510 loss) glows: the most important row (user, 2026-12-14).
function capital(konto: string) {
  if (konto === "3410")
    return "[&>td]:animate-capital-profit font-semibold [&>td]:text-success";
  if (konto === "3510")
    return "[&>td]:animate-capital-loss font-semibold [&>td]:text-destructive";
  return undefined;
}
const money = (v: number) => (v ? formatAmount(v) : "");
const tone = (v: number) =>
  v > 0 ? "text-success" : v < 0 ? "text-destructive" : undefined;

// Hovering (user, 2026-12-14; narrowed the same day: marking every row of a konto marked nearly
// everything): a row of the order marks only itself and frames its counterparts, the items on the
// other side of the same posting; it also marks its konto's row in the summary tables (title table,
// specifications). A row of a summary table marks that konto's rows in the summary tables only.
type HoverAt = { konto: string; posting?: number }; // posting: a row of the order (only that posting)
type Hover = {
  at: HoverAt | null;
  set: (at: HoverAt | null) => void;
  // counterpart amount cells of the order: "<posting>|<konto>|duguje"
  counter: Set<string>;
};
const COUNTER = "ring-2 ring-inset ring-brand font-semibold";

/** The counterparts of `at`: in every posting of the order holding its konto (only the hovered
 * one for a row of the order), the items on the other side of that posting. */
function counterparts(steps: Step[], at: HoverAt | null): Set<string> {
  const out = new Set<string>();
  if (!at || at.posting === undefined) return out;
  const items = steps.flatMap((s) => s.items);
  const postings = new Set(
    items
      .filter(
        (i) =>
          i.konto === at.konto &&
          (at.posting === undefined || i.posting === at.posting),
      )
      .map((i) => i.posting),
  );
  for (const posting of postings) {
    const own = items.filter(
      (i) => i.posting === posting && i.konto === at.konto,
    );
    const debit = own.some((i) => i.duguje);
    const credit = own.some((i) => i.potrazuje);
    for (const i of items) {
      if (i.posting !== posting || i.konto === at.konto) continue;
      const side =
        i.duguje && credit
          ? "duguje"
          : i.potrazuje && debit
            ? "potrazuje"
            : null;
      if (!side) continue;
      out.add(`${posting}|${i.konto}|${side}`);
    }
  }
  return out;
}
const MARKED =
  "[&>td]:bg-brand-accent/30 [&>td:first-of-type]:shadow-[inset_3px_0_0_var(--brand-accent)]";
function hoverRow(hover: Hover, konto: string, posting?: number) {
  return {
    onMouseEnter: () => hover.set({ konto, posting }),
    onMouseLeave: () => hover.set(null),
    className: cn(
      "border-t transition-colors",
      hover.at?.konto === konto &&
        (posting === undefined || hover.at.posting === posting) &&
        MARKED,
    ),
  };
}

export function YearClosingStep({
  year,
  row,
  titleSlot,
  order,
  onOrder,
  onReloadOrder,
  onBusy,
  cachedReal,
  onReal,
  onRefreshReal,
  realPending,
}: {
  year: number;
  row: number;
  titleSlot?: HTMLElement | null; // the step's title row: class 7 amounts of step 2, simulation toggle
  // The real year closing the page read when Predaja was entered (user, 2026-12-14: no new check
  // on every step change); a simulation is still computed by the backend. onReal keeps the
  // page's copy; onRefreshReal reads it again ("Osveži").
  cachedReal?: YearClosing | null;
  onReal?: (data: YearClosing) => void;
  onRefreshReal?: () => Promise<void>;
  realPending?: boolean; // the page is reading the real data now: the step waits for it
  onBusy?: (source: string, label: string | null) => void; // the page's loading bar
  order: YearOrderState; // the order in TiM ERP (null: not read yet)
  onOrder: (order: YearOrderState) => void;
  onReloadOrder: () => Promise<void>;
}) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);

  const [data, setData] = useState<YearClosing | null>(cachedReal ?? null);
  const [real, setReal] = useState<YearClosing | null>(cachedReal ?? null);
  const onRealRef = useRef(onReal);
  useEffect(() => {
    onRealRef.current = onReal;
  }, [onReal]);
  // A new real answer from the page (its "Osveži" or a change in step 2): shown at once.
  useEffect(() => {
    if (cachedReal) {
      setReal(cachedReal);
      setData((d) => (d && d.simulated ? d : cachedReal));
    }
  }, [cachedReal]);
  const realRef = useRef(real);
  useEffect(() => {
    realRef.current = real;
  }, [real]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The simulation: the book result and the tax as typed (null = the real data).
  const [sim, setSim] = useState<{ book: string; tax: string } | null>(null);
  const [hoverAt, setHoverAt] = useState<HoverAt | null>(null);
  const [simOpen, setSimOpen] = useState(false);
  const [refreshingReal, setRefreshingReal] = useState(false);
  useEffect(() => {
    onBusy?.(
      "year",
      loading ? "Računanje naloga zatvaranja tekuće godine…" : null,
    );
  }, [onBusy, loading]);
  useEffect(() => () => onBusy?.("year", null), [onBusy]);
  // The substeps of step 3 (user, 2026-12-14): 1. Pregled, 2. the financial order (shortened).
  // Part of the address (?part=), so "Nazad" returns to the one before (user, 2026-12-20).
  const [view, go] = useViewParams();
  const part = view.get("part");
  // While the order exists in TiM ERP, step 3 opens on its substep 2 (user, 2026-12-14).
  const orderExists = order?.exists === true;
  const opened = useRef(orderExists);
  if (orderExists) opened.current = true; // also after the order is deleted there
  const substep: "pregled" | "nalog" =
    part === "pregled" || part === "nalog" ? part : opened.current ? "nalog" : "pregled";
  const setSubstep = (next: "pregled" | "nalog") => go({ part: next });
  useEffect(() => {
    if (orderExists) {
      setSimOpen(false);
      setSim(null);
    }
  }, [orderExists]);

  const book = sim ? parseNumberInput(sim.book) : null;
  const tax = sim ? parseNumberInput(sim.tax) : null;
  const query =
    sim && book !== undefined && tax !== undefined
      ? `?${new URLSearchParams({ ...(book != null && { book: String(book) }), ...(tax != null && { tax: String(tax) }) })}`
      : sim
        ? null // an invalid amount: keep the last answer
        : "";

  useEffect(() => {
    if (query === null) return;
    // The real data is read once (when Predaja is entered); only a simulation asks the backend.
    const known = cachedReal ?? realRef.current;
    if (query === "" && known) {
      setData(known);
      return;
    }
    if (query === "" && realPending) return; // the page's copy is on its way
    let cancelled = false;
    const timer = window.setTimeout(
      async () => {
        setLoading(true);
        try {
          const res = await fetch(
            `/api/reporting-years/${year}/companies/${row}/pb1-submission/year-closing${query}`,
          );
          if (res.status === 401) {
            expired.current();
            return;
          }
          if (!res.ok) {
            const detail = (await res.json().catch(() => null))?.detail;
            if (!cancelled)
              setError(
                typeof detail === "string"
                  ? detail
                  : `Greška na serveru (HTTP ${res.status}).`,
              );
            return;
          }
          const answer = (await res.json()) as YearClosing;
          if (cancelled) return;
          setData(answer);
          if (!answer.simulated) {
            setReal(answer);
            onRealRef.current?.(answer);
          }
          setError(null);
        } catch (err) {
          logger.error("Loading the year closing failed", err);
          if (!cancelled) setError("Nema veze sa serverom. Pokušajte ponovo.");
        } finally {
          if (!cancelled) setLoading(false);
        }
      },
      query ? 400 : 0,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, year, row, realPending, cachedReal]);

  if (!data) {
    return error ? (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    ) : (
      <div className="flex flex-col gap-2">
        <span className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" />
          Čitanje naloga ZAT_KL_56 iz TiM ERP-a…
        </span>
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  // Simulation presets: the four combinations with the company's own magnitudes.
  const hover: Hover = {
    at: hoverAt,
    set: setHoverAt,
    counter: counterparts(data.steps, hoverAt),
  };
  const base = real ?? data;
  const magnitude = Math.abs(base.real_book_result) || 1_000_000;
  const taxMagnitude = base.real_tax || Math.round(magnitude * 15) / 100;
  const amount = (v: number) =>
    formatAmountDone(String(v.toFixed(2)).replace(".", ","));
  const presets: { label: string; book: number; tax: number }[] = [
    {
      label: "Knjigovodstvena dobit, poreska dobit",
      book: magnitude,
      tax: taxMagnitude,
    },
    { label: "Knjigovodstvena dobit, bez poreza", book: magnitude, tax: 0 },
    {
      label: "Knjigovodstveni gubitak, poreska dobit",
      book: -magnitude,
      tax: taxMagnitude,
    },
    { label: "Knjigovodstveni gubitak, bez poreza", book: -magnitude, tax: 0 },
  ];
  const classSevenBefore = data.spec_class_seven.filter(
    (r) => r.before_duguje || r.before_potrazuje,
  );
  const net = data.net_result;
  let n = 0;

  return (
    <div className="flex flex-col gap-5">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Title row (user, 2026-12-14): the class 7 amounts of step 2 and the simulation toggle. */}
      {titleSlot &&
        createPortal(
          <>
            {/* The class 7 amounts of step 2 as a small table in the title row (user, 2026-12-14); hidden on the substep "Finansijski nalog" (user). */}
            {substep === "pregled" && (
              <div className="shrink-0 overflow-hidden rounded-md border text-base font-normal whitespace-nowrap shadow-sm">
                <table className={TABLE}>
                  <thead className="bg-muted">
                    <tr>
                      <th className={cn(HEAD, "px-3 py-2 text-start")}>
                        Klasa 7 pre naloga{data.nalog ? ` (${data.nalog})` : ""}
                      </th>
                      <th className={cn(AMOUNT_HEAD, "min-w-36 px-3 py-2")}>
                        Duguje
                      </th>
                      <th className={cn(AMOUNT_HEAD, "min-w-36 px-3 py-2")}>
                        Potražuje
                      </th>
                      <th className={cn(AMOUNT_HEAD, "min-w-36 px-3 py-2")}>
                        Saldo
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {classSevenBefore.map((r) => {
                      const saldo = r.before_duguje - r.before_potrazuje;
                      return (
                        <tr key={r.konto} {...hoverRow(hover, r.konto)}>
                          <td className="px-3 py-1.5">
                            <span className="font-semibold tabular-nums">
                              {r.konto}
                            </span>{" "}
                            <span className="text-muted-foreground">
                              {r.name}
                            </span>
                          </td>
                          <td className={cn(AMOUNT, "bg-brand/5 px-3 py-1.5")}>
                            {formatAmount(r.before_duguje)}
                          </td>
                          <td className={cn(AMOUNT, "bg-brand/5 px-3 py-1.5")}>
                            {formatAmount(r.before_potrazuje)}
                          </td>
                          <td
                            className={cn(
                              AMOUNT,
                              "bg-brand/5 px-3 py-1.5 font-semibold",
                              saldo < 0
                                ? "text-success"
                                : saldo > 0 && "text-destructive",
                            )}
                          >
                            {formatAmount(saldo)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {substep === "pregled" && (
              <Button
                size="sm"
                variant="outline"
                aria-pressed={simOpen}
                className={cn(
                  simOpen &&
                    "border-brand-accent bg-brand-accent/20 hover:bg-brand-accent/30",
                )}
                onClick={() => {
                  setSimOpen(!simOpen);
                  if (simOpen) setSim(null);
                }}
              >
                <FlaskConical />
                Simulacija
              </Button>
            )}
            {substep === "pregled" && onRefreshReal && (
              <Button
                size="sm"
                variant="outline"
                disabled={refreshingReal}
                onClick={async () => {
                  setRefreshingReal(true);
                  setSim(null);
                  await onRefreshReal();
                  setRefreshingReal(false);
                }}
              >
                {refreshingReal ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <RefreshCw />
                )}
                Osveži
              </Button>
            )}
          </>,
          titleSlot,
        )}
      <nav
        aria-label="Podkoraci"
        className="flex flex-wrap items-center gap-1 border-b pb-3"
      >
        {(
          [
            ["pregled", "Pregled"],
            ["nalog", "Finansijski nalog"],
          ] as const
        ).map(([key, label], i) => (
          <button
            key={key}
            type="button"
            aria-current={substep === key ? "step" : undefined}
            onClick={() => {
              setSubstep(key);
              if (key === "nalog") {
                setSimOpen(false);
                setSim(null);
              }
            }}
            className={cn(
              "flex h-8 items-center gap-2 rounded-md border px-3 text-sm font-medium",
              substep === key
                ? "border-brand/50 bg-brand/10 text-brand"
                : "hover:bg-accent border-transparent",
            )}
          >
            <span
              className={cn(
                "flex size-5 items-center justify-center rounded-full text-[11px] font-semibold",
                substep === key
                  ? "bg-brand text-brand-foreground"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {i + 1}
            </span>
            {label}
            {key === "nalog" && orderExists && (
              <Check
                className="text-success size-4"
                strokeWidth={3}
                aria-label="Nalog postoji u TiM ERP-u"
              />
            )}
          </button>
        ))}
      </nav>

      {data.source_note && (
        <p className="text-muted-foreground text-sm">{data.source_note}</p>
      )}

      {substep === "nalog" ? (
        <OrderDraft
          data={real ?? data}
          year={year}
          row={row}
          order={order}
          onOrder={onOrder}
          onReloadOrder={onReloadOrder}
          titleSlot={titleSlot}
          onBusy={onBusy}
        />
      ) : (
        <>
          {/* The simulation of the combinations: only while toggled on in the title row. */}
          {simOpen && (
            <section
              className={cn(
                "flex flex-col gap-3 rounded-lg border p-4",
                sim ? "border-brand-accent bg-brand-accent/10" : "bg-muted/40",
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <FlaskConical className="size-4" />
                <span className="text-sm font-semibold">Simulacija</span>
                <Button
                  size="sm"
                  variant={sim ? "outline" : "default"}
                  className="h-7"
                  onClick={() => setSim(null)}
                >
                  Stvarni podaci
                </Button>
                {presets.map((p) => (
                  <Button
                    key={p.label}
                    size="sm"
                    variant="outline"
                    className="h-7"
                    onClick={() =>
                      setSim({ book: amount(p.book), tax: amount(p.tax) })
                    }
                  >
                    {p.label}
                  </Button>
                ))}
                {loading && (
                  <Loader2 className="text-muted-foreground size-4 animate-spin" />
                )}
              </div>
              <div className="flex flex-wrap items-end gap-4">
                <div className="grid gap-1.5">
                  <Label htmlFor="sim-book">
                    Knjigovodstveni rezultat (dobit +, gubitak −)
                  </Label>
                  <Input
                    id="sim-book"
                    className="w-56 text-end tabular-nums"
                    value={sim ? sim.book : amount(data.book_result)}
                    aria-invalid={sim ? book === undefined : undefined}
                    onChange={(e) =>
                      setSim({
                        book: formatAmountTyping(
                          e.target.value,
                          sim?.book ?? "",
                        ),
                        tax: sim?.tax ?? amount(data.tax),
                      })
                    }
                    onBlur={() =>
                      sim &&
                      setSim({ ...sim, book: formatAmountDone(sim.book) })
                    }
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="sim-tax">Porez na dobit</Label>
                  <Input
                    id="sim-tax"
                    className="w-48 text-end tabular-nums"
                    value={sim ? sim.tax : amount(data.tax)}
                    aria-invalid={sim ? tax === undefined : undefined}
                    onChange={(e) =>
                      setSim({
                        book: sim?.book ?? amount(data.book_result),
                        tax: formatAmountTyping(
                          e.target.value.replace("-", ""),
                          sim?.tax ?? "",
                        ),
                      })
                    }
                    onBlur={() =>
                      sim && setSim({ ...sim, tax: formatAmountDone(sim.tax) })
                    }
                  />
                </div>
                <span className="text-muted-foreground pb-2 text-xs">
                  Stvarno: rezultat {formatAmount(base.real_book_result)},{" "}
                  {base.tax_label.toLowerCase()} {formatAmount(base.real_tax)}
                </span>
              </div>
            </section>
          )}

          {/* The results (user, 2026-12-14): Knjigovodstveni rezultat, Poreski rezultat, Porez na dobit,
          then what goes to the capital. */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Tile
              label="Knjigovodstveni rezultat"
              value={data.book_result}
              tone={tone(data.book_result)}
              hint={`${data.book_result < 0 ? "Gubitak" : "Dobit"}: saldo 7200 posle prenosa 7100 i 7110`}
            />
            <Tile
              label="Poreski rezultat (poreska osnovica)"
              value={data.tax_base}
              tone={tone(data.tax_base)}
              hint={`Iz obrasca ${data.form_label} (${data.report_label}, red ${data.form_label === "PPDG-1S" ? 61 : 69})`}
            />
            <Tile
              label="Porez na dobit"
              value={data.tax}
              hint={
                data.simulated
                  ? "Simulacija · 7210 → 4810"
                  : `${data.tax_label} · 7210 → 4810`
              }
            />
            <Tile
              label={
                net < 0
                  ? "Gubitak posle poreza → 3510"
                  : "Dobit posle poreza → 3410"
              }
              value={net}
              tone={tone(net)}
              hint="Preko 7230 (prenos dobitka ili gubitka)"
            />
          </div>

          {/* The order. */}
          <section className="flex flex-col gap-2">
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              Nalog zatvaranja tekuće godine (pregled)
              {data.simulated && (
                <Badge
                  variant="outline"
                  className="border-brand-accent bg-brand-accent/20"
                >
                  simulacija
                </Badge>
              )}
            </h3>
            <div className="overflow-auto rounded-md border">
              <table className={TABLE}>
                <thead className="bg-muted">
                  <tr>
                    <th className={cn(HEAD, "w-10 text-end")}>#</th>
                    <th className={cn(HEAD, "text-start")}>Konto</th>
                    <th className={cn(HEAD, "text-start")}>Naziv</th>
                    <th className={AMOUNT_HEAD}>Duguje</th>
                    <th className={AMOUNT_HEAD}>Potražuje</th>
                  </tr>
                </thead>
                {data.steps.map((s) => (
                  <tbody key={s.step}>
                    <tr className="bg-muted/60 border-t">
                      <td
                        colSpan={5}
                        className="px-2 py-1 text-xs font-semibold"
                      >
                        {s.step}. {s.title}
                      </td>
                    </tr>
                    {s.items.map((i) => (
                      <tr
                        key={`${i.posting}-${i.konto}`}
                        {...hoverRow(hover, i.konto, i.posting)}
                        className={cn(
                          hoverRow(hover, i.konto, i.posting).className,
                          capital(i.konto),
                        )}
                      >
                        <td className="text-muted-foreground px-2 py-1 text-end tabular-nums">
                          {++n}
                        </td>
                        <td className="px-2 py-1 font-medium tabular-nums">
                          {i.konto}
                        </td>
                        <td className="px-2 py-1">{i.name}</td>
                        <td
                          className={cn(
                            AMOUNT,
                            "bg-brand/5",
                            hover.counter.has(
                              `${i.posting}|${i.konto}|duguje`,
                            ) && COUNTER,
                          )}
                        >
                          {money(i.duguje)}
                        </td>
                        <td
                          className={cn(
                            AMOUNT,
                            "bg-brand/5",
                            hover.counter.has(
                              `${i.posting}|${i.konto}|potrazuje`,
                            ) && COUNTER,
                          )}
                        >
                          {money(i.potrazuje)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                ))}
                <tfoot className="bg-muted font-semibold">
                  <tr className="border-t">
                    <td colSpan={3} className="px-2 py-1.5">
                      Ukupno ({n} stavki)
                    </td>
                    <td className={cn(AMOUNT, "bg-brand/10 py-1.5")}>
                      {formatAmount(data.duguje)}
                    </td>
                    <td className={cn(AMOUNT, "bg-brand/10 py-1.5")}>
                      {formatAmount(data.potrazuje)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Mandatory at the end (user): the synthetic specification after the order is booked. */}
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">
              Specifikacija konta klase 7 posle knjiženja naloga (sintetika)
            </h3>
            <SpecTable rows={data.spec_class_seven} hover={hover} />
            {data.spec_other.length > 0 && (
              <>
                <h3 className="mt-2 text-sm font-semibold">
                  Ostala konta naloga (kapital i obaveze)
                </h3>
                <SpecTable rows={data.spec_other} hover={hover} />
              </>
            )}
          </section>

          {/* The way on to the order (user, 2026-12-14): opens the substep "Finansijski nalog". */}
          <div className="flex justify-center pt-2">
            <Button
              size="lg"
              className="h-12 px-8 text-base"
              onClick={() => {
                setSubstep("nalog");
                setSimOpen(false);
                setSim(null);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              <Wand2 className="size-5" />
              Pravljenje naloga
              <ArrowRight className="size-5" />
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Vrsta and Podvrsta of a financial order as TiM ERP offers them (Finansije > Finansijski nalozi;
 * user, 2026-12-14). The same fixed lists TIM automatizacija checks a new order against
 * (tim_automation/pages/order_form.py VRSTE, pages/podvrste.py PODVRSTE).
 */
const ORDER_KINDS: Record<string, string[]> = {
  Izvodi: ["Domaća valuta", "Devizna valuta"],
  Blagajna: ["Domaća valuta", "Devizna valuta", "Menjačnica"],
  Zarade: [
    "IZ radnog odnosa",
    "VAN radnog odnosa",
    "Osnivači koji nisu u radnom odnosu u svom preduzeću",
  ],
  "Veleprodaja - ulazi": [
    "Ulazni račun",
    "Interni ulaz/korekcija",
    "Interni prenos",
    "Devizni ulazni račun",
    "Komision",
    "Interni prenos iz carinskog magacina",
  ],
  "Veleprodaja - izlazi": [
    "Izlazni račun",
    "Interni izlaz/korekcija",
    "Interni prenos",
    "Interni otpis",
    "Devizni izlazni račun",
    "Interni prenos iz carinskog magacina",
  ],
  "Veleprodaja - nivelacije": ["Nema"],
  "Proizvodnja - ulazi": [
    "Ulazni račun",
    "Interni ulaz/korekcija",
    "Interni prenos",
    "Interni prenos iz carinskog magacina",
    "Devizni ulazni račun",
  ],
  "Proizvodnja - izlazi": [
    "Izlazni račun",
    "Interni izlaz/korekcija",
    "Interni prenos",
    "Interni otpis",
    "Devizni izlazni račun",
    "Interni prenos iz carinskog magacina",
  ],
  "Maloprodaja - ulazi": [
    "Ulazni račun",
    "Interni ulaz/korekcija",
    "Interni prenos",
    "Devizni ulazni račun",
    "Komision",
  ],
  "Maloprodaja - izlazi": ["Pazar / Izlazni račun", "Interni prenos"],
  "Maloprodaja - nivelacije": ["Nema"],
  Troškovi: ["Domaći trošak", "Devizni trošak"],
  "Avansni računi dobavljača": ["Nema"],
  "Avansni računi kupaca": ["Nema"],
  "Osnovna sredstva": ["Nema"],
  "Kursne razlike": ["Nema"],
  "Devizni izvodi": ["Nema"],
  "PDV Obračun": ["Nema"],
  "Odobrenja/zaduženja izlaz": [
    "Odobrenje/zaduženje - domaće",
    "Odobrenje/zaduženje - devizno",
  ],
  "Odobrenja/zaduženja ulaz": [
    "Odobrenje/zaduženje - domaće",
    "Odobrenje/zaduženje - devizno",
  ],
  "Razgraničeni PDV": ["Domaća"],
  "Službeni putevi": ["Nema"],
  "Uplate kredita": ["Nema"],
  "Početno stanje": ["Nema"],
  "Izlazni računi - direktan unos u KIR": ["Domaći", "Devizni"],
  "Ostala knjiženja": ["Nema"],
};
const DEFAULT_KIND = "Ostala knjiženja";

/**
 * Substep 2 (user, 2026-12-14): the financial order closing the year, shortened: Vrsta dokumenta and
 * Podvrsta (TiM ERP's lists, default Ostala knjiženja / Nema), Broj dokumenta,
 * date and description set by the user, the facts of the order and its postings in one line each,
 * and the button that makes the order in TiM ERP. Always the real data (never a simulation). The
 * API for making it is not written yet (TIM automatizacija has none): the button stays disabled.
 * Nothing typed here is stored yet.
 */
function OrderDraft({
  data,
  year,
  row,
  order,
  onOrder,
  onReloadOrder,
  titleSlot,
  onBusy,
}: {
  data: YearClosing;
  year: number;
  row: number;
  order: YearOrderState;
  onOrder: (order: YearOrderState) => void;
  onReloadOrder: () => Promise<void>;
  titleSlot?: HTMLElement | null; // the step's title row: "Obriši nalog" and "Osveži" (user, 2026-12-14)
  onBusy?: (source: string, label: string | null) => void;
}) {
  const { markSessionExpired } = useAuth();
  const url = `/api/reporting-years/${year}/companies/${row}/pb1-submission/year-closing/order`;
  const [making, setMaking] = useState(false);
  const [confirmMake, setConfirmMake] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const busyLabel = making
    ? "TiM ERP pravi finansijski nalog i unosi stavke…"
    : removing
      ? "TiM ERP briše finansijski nalog…"
      : null;
  useEffect(() => {
    onBusy?.("year-order", busyLabel);
  }, [onBusy, busyLabel]);
  useEffect(() => () => onBusy?.("year-order", null), [onBusy]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [document, setDocument] = useState("ZAT_GOD");
  const [kind, setKind] = useState(DEFAULT_KIND);
  const [subkind, setSubkind] = useState(ORDER_KINDS[DEFAULT_KIND][0]);
  const subkinds = ORDER_KINDS[kind] ?? [];
  const [date, setDate] = useState(`${year}-12-31`);
  const [description, setDescription] = useState("Zatvaranje tekuće godine");
  const items = data.steps.flatMap((s) => s.items);
  const dateOk = date.startsWith(`${year}-`);
  const documentOk = document.trim().length > 0;
  const facts: [string, string, string?][] = [
    ["Stavki", String(items.length)],
    ["Duguje", formatAmount(data.duguje)],
    ["Potražuje", formatAmount(data.potrazuje)],
    [
      "Saldo",
      formatAmount(Math.round((data.duguje - data.potrazuje) * 100) / 100),
    ],
    [
      "Knjigovodstveni rezultat",
      formatAmount(data.book_result),
      tone(data.book_result),
    ],
    ["Porez na dobit", formatAmount(data.tax)],
    [
      data.net_result < 0 ? "Gubitak → 3510" : "Dobit → 3410",
      formatAmount(data.net_result),
      tone(data.net_result),
    ],
  ];
  // A request to our backend, which calls TIM automatizacija (TiM ERP); null on an error (shown).
  const request = async <T,>(
    init?: RequestInit,
    query = "",
  ): Promise<T | null> => {
    try {
      const res = await fetch(url + query, init);
      if (res.status === 401) {
        markSessionExpired();
        return null;
      }
      if (!res.ok) {
        const detail = (await res.json().catch(() => null))?.detail;
        setError(
          typeof detail === "string"
            ? detail
            : `Greška na serveru (HTTP ${res.status}).`,
        );
        return null;
      }
      setError(null);
      return (await res.json()) as T;
    } catch (err) {
      logger.error("Year-closing order request failed", err);
      setError("Nema veze sa serverom. Pokušajte ponovo.");
      return null;
    }
  };

  const make = async () => {
    setConfirmMake(false);
    setMaking(true);
    setNotice(null);
    const answer = await request<NonNullable<YearOrderState>>({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        vrsta: kind,
        podvrsta: subkind,
        datum: date,
        dokument: document.trim(),
        opis: description,
      }),
    });
    if (answer) {
      onOrder(answer);
      if (!answer.confirmed)
        setNotice(
          "Nalog je napravljen, ali još nije pročitan sa liste naloga TiM ERP-a. Osvežite prikaz.",
        );
    }
    setMaking(false);
  };

  const remove = async () => {
    if (!order?.order) return;
    setConfirmRemove(false);
    setRemoving(true);
    setNotice(null);
    const answer = await request<{ deleted: string[] }>(
      { method: "DELETE" },
      `?${new URLSearchParams({ document: order.document })}`,
    );
    if (answer) {
      setNotice(
        answer.deleted.length
          ? `Nalog ${answer.deleted.join(", ")} je obrisan u TiM ERP-u.`
          : "Nalog nije pronađen u TiM ERP-u: ništa nije obrisano.",
      );
      onOrder({ document: order.document, exists: false, order: null });
    }
    setRemoving(false);
  };

  const refresh = async () => {
    setRefreshing(true);
    setNotice(null);
    await onReloadOrder();
    setRefreshing(false);
  };

  const messages = (
    <>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
          <Info className="size-4" />
          {notice}
        </p>
      )}
    </>
  );

  // The order exists in TiM ERP: its data and the button that removes it (user, 2026-12-14).
  if (order?.exists && order.order) {
    const o = order.order;
    return (
      <div className="flex flex-col gap-5">
        {messages}
        <ExistingOrder order={o} />
        {/* At the top of the screen, in the step's title row (user, 2026-12-14). */}
        {titleSlot &&
          createPortal(
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
                disabled={removing || refreshing}
                onClick={() => setConfirmRemove(true)}
              >
                {removing ? <Loader2 className="animate-spin" /> : <Trash2 />}
                Obriši nalog
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={removing || refreshing}
                onClick={() => void refresh()}
              >
                {refreshing ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <RefreshCw />
                )}
                Osveži
              </Button>
              {removing && (
                <span className="text-muted-foreground text-sm">
                  TiM ERP briše nalog…
                </span>
              )}
            </div>,
            titleSlot,
          )}
        <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Obrisati nalog zatvaranja godine?
              </AlertDialogTitle>
              <AlertDialogDescription>
                Nalog {o.nalog} (dokument {order.document}) briše se u TiM
                ERP-u, sa svim stavkama: klasa 7 više nije zatvorena na kapital
                i obavezu za porez. Briše se samo nalog sa statusom „u
                pripremi“. Nalog posle toga može ponovo da se napravi.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Otkaži</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive hover:bg-destructive/90 text-white"
                onClick={() => void remove()}
              >
                Obriši nalog
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    );
  }

  const blocked =
    order === null
      ? "Provera da li nalog već postoji u TiM ERP-u…"
      : data.source !== "order"
        ? "Najpre napravite nalog ZAT_KL_56 (korak „Zatvaranje klasa 5 i 6“): ovaj nalog se pravi iz njega."
        : items.length === 0
          ? "Nalog nema stavki: na klasi 7 nema salda za zatvaranje."
          : !documentOk || !dateOk
            ? "Proverite broj dokumenta i datum naloga."
            : null;

  return (
    <div className="flex flex-col gap-5">
      {messages}
      <section className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,15rem)_minmax(0,15rem)_14rem_11rem_minmax(0,1fr)]">
        <div className="grid gap-2">
          <Label htmlFor="order-kind">Vrsta dokumenta</Label>
          <Select
            value={kind}
            onValueChange={(v) => {
              setKind(v);
              setSubkind((ORDER_KINDS[v] ?? [])[0] ?? "");
            }}
          >
            <SelectTrigger id="order-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.keys(ORDER_KINDS).map((k) => (
                <SelectItem key={k} value={k}>
                  {k}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="order-subkind">Podvrsta</Label>
          <Select
            value={subkind}
            onValueChange={setSubkind}
            disabled={subkinds.length < 2}
          >
            <SelectTrigger id="order-subkind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {subkinds.map((k) => (
                <SelectItem key={k} value={k}>
                  {k}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="order-document">Broj dokumenta</Label>
          <div className="relative">
            <FileText className="text-brand pointer-events-none absolute top-2.5 left-2.5 size-4" />
            <Input
              id="order-document"
              className="pl-8 font-semibold tracking-wide"
              value={document}
              aria-invalid={!documentOk || undefined}
              onChange={(e) => setDocument(e.target.value.toUpperCase())}
            />
          </div>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="order-date">Datum naloga</Label>
          <div className="relative">
            <CalendarDays className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4" />
            <Input
              id="order-date"
              type="date"
              className="pl-8"
              min={`${year}-01-01`}
              max={`${year}-12-31`}
              value={date}
              aria-invalid={!dateOk || undefined}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="order-description">Opis</Label>
          <Input
            id="order-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
      </section>

      <section className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg border px-4 py-3">
        {facts.map(([label, value, cls]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <span className="text-muted-foreground text-xs">{label}</span>
            <span className={cn("font-semibold tabular-nums", cls)}>
              {value}
            </span>
          </div>
        ))}
        {data.nalog && (
          <div className="flex flex-col gap-0.5">
            <span className="text-muted-foreground text-xs">Na osnovu</span>
            <span className="font-semibold">
              nalog {data.nalog} (ZAT_KL_56)
            </span>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Knjiženja naloga</h3>
        {/* The order's items as they will be booked: konto, Duguje, Potražuje (user, 2026-12-14);
            each posting starts with a stronger line. */}
        <div className="overflow-auto rounded-md border">
          <table className={TABLE}>
            <thead className="bg-muted">
              <tr>
                <th className={cn(HEAD, "w-10 text-end")}>#</th>
                <th className={cn(HEAD, "text-start")}>Konto</th>
                <th className={cn(HEAD, "text-start")}>Naziv</th>
                <th className={AMOUNT_HEAD}>Duguje</th>
                <th className={AMOUNT_HEAD}>Potražuje</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, i) => {
                const first = i === 0 || items[i - 1].posting !== item.posting;
                return (
                  <tr
                    key={`${item.posting}-${item.konto}`}
                    className={cn(
                      first ? "border-t-foreground/25 border-t-2" : "border-t",
                      capital(item.konto),
                    )}
                  >
                    <td className="text-muted-foreground px-2 py-1 text-end tabular-nums">
                      {i + 1}
                    </td>
                    <td className="px-2 py-1 font-semibold tabular-nums">
                      {item.konto}
                    </td>
                    <td className="px-2 py-1">{item.name}</td>
                    <td className={cn(AMOUNT, "bg-brand/5")}>
                      {money(item.duguje)}
                    </td>
                    <td className={cn(AMOUNT, "bg-brand/5")}>
                      {money(item.potrazuje)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-muted font-semibold">
              <tr className="border-t">
                <td colSpan={3} className="px-2 py-1.5">
                  Ukupno ({items.length} stavki)
                </td>
                <td className={cn(AMOUNT, "bg-brand/10 py-1.5")}>
                  {formatAmount(data.duguje)}
                </td>
                <td className={cn(AMOUNT, "bg-brand/10 py-1.5")}>
                  {formatAmount(data.potrazuje)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={blocked !== null || making}
          onClick={() => setConfirmMake(true)}
        >
          {making ? <Loader2 className="animate-spin" /> : <Wand2 />}
          Napravi finansijski nalog
        </Button>
        {(making || blocked) && (
          <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
            <Info className="size-4" />
            {making
              ? "TiM ERP pravi nalog i unosi stavke… može potrajati nekoliko minuta."
              : blocked}
          </span>
        )}
      </div>

      <AlertDialog open={confirmMake} onOpenChange={setConfirmMake}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Napraviti nalog zatvaranja godine?
            </AlertDialogTitle>
            <AlertDialogDescription>
              U TiM ERP-u ({year}) pravi se finansijski nalog „{kind}
              {subkind && subkind !== "Nema" ? ` · ${subkind}` : ""}“, broj
              dokumenta {document.trim()}, datum {dayText(date)}, sa{" "}
              {items.length} stavki (duguje {formatAmount(data.duguje)},
              potražuje {formatAmount(data.potrazuje)}), bez analitičkih šifri:
              klasa 7 zatvara se na kapital i obavezu za porez.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Otkaži</AlertDialogCancel>
            <AlertDialogAction onClick={() => void make()}>
              Napravi nalog
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** "2026-12-31" -> "31.12.2026." */
function dayText(iso?: string | null) {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  return m ? `${m[3]}.${m[2]}.${m[1]}.` : (iso ?? "");
}

/** The year-closing order as TiM ERP holds it (read back through TIM automatizacija). */
function ExistingOrder({ order }: { order: TimOrder }) {
  const facts: [string, string][] = [
    ["Nalog", order.nalog],
    [
      "Vrsta · Podvrsta",
      [order.vrsta, order.podvrsta].filter(Boolean).join(" · ") || "-",
    ],
    ["Datum", dayText(order.datum) || "-"],
    ["Status", order.status ?? "-"],
    ["Opis", order.opis ?? "-"],
    ["Kreirao", order.kreirao ?? "-"],
  ];
  return (
    <>
      <section className="flex flex-wrap items-center gap-x-10 gap-y-3 rounded-lg border px-4 py-3">
        <div className="border-brand/40 bg-brand/10 flex flex-col gap-0.5 rounded-md border px-3 py-1.5">
          <span className="text-muted-foreground text-xs">Broj dokumenta</span>
          <span className="text-brand font-semibold tracking-wide">
            {order.dokument ?? "-"}
          </span>
        </div>
        {facts.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <span className="text-muted-foreground text-xs">{label}</span>
            <span className="font-semibold">{value}</span>
          </div>
        ))}
        <Badge
          variant="outline"
          className="border-success/40 bg-success/10 text-success ml-auto gap-1 py-1"
        >
          <Check className="size-3.5" strokeWidth={3} />
          Nalog postoji u TiM ERP-u
        </Badge>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Stavke finansijskog naloga</h3>
        <div className="overflow-auto rounded-md border">
          <table className={TABLE}>
            <thead className="bg-muted">
              <tr>
                <th className={cn(HEAD, "w-10 text-end")}>#</th>
                <th className={cn(HEAD, "text-start")}>Konto</th>
                <th className={AMOUNT_HEAD}>Duguje</th>
                <th className={AMOUNT_HEAD}>Potražuje</th>
              </tr>
            </thead>
            <tbody>
              {order.stavke.map((item, i) => (
                <tr
                  key={`${i}-${item.konto}`}
                  className={cn("border-t", capital(item.konto.trim()))}
                >
                  <td className="text-muted-foreground px-2 py-1 text-end tabular-nums">
                    {i + 1}
                  </td>
                  <td className="px-2 py-1 font-semibold tabular-nums">
                    {item.konto}
                  </td>
                  <td className={cn(AMOUNT, "bg-brand/5")}>
                    {money(item.duguje)}
                  </td>
                  <td className={cn(AMOUNT, "bg-brand/5")}>
                    {money(item.potrazuje)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-muted font-semibold">
              <tr className="border-t">
                <td colSpan={2} className="px-2 py-1.5">
                  Ukupno ({order.stavke.length} stavki)
                </td>
                <td className={cn(AMOUNT, "bg-brand/10 py-1.5")}>
                  {formatAmount(order.duguje)}
                </td>
                <td className={cn(AMOUNT, "bg-brand/10 py-1.5")}>
                  {formatAmount(order.potrazuje)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </>
  );
}

function Tile({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: number;
  tone?: string;
  hint?: string;
}) {
  return (
    <div className="bg-muted/40 flex flex-col gap-1 rounded-lg border p-4">
      <span className="text-muted-foreground text-xs font-medium">{label}</span>
      <span className={cn("text-xl font-semibold tabular-nums", tone)}>
        {formatAmount(value)}
      </span>
      <span className="text-muted-foreground text-xs">{hint}</span>
    </div>
  );
}

function SpecTable({ rows, hover }: { rows: Spec[]; hover: Hover }) {
  const sum = (key: keyof Spec) =>
    rows.reduce((s, r) => s + (r[key] as number), 0);
  return (
    <div className="overflow-auto rounded-md border">
      <table className={TABLE}>
        <thead className="bg-muted">
          <tr>
            <th rowSpan={2} className={cn(HEAD, "text-start")}>
              Konto
            </th>
            <th rowSpan={2} className={cn(HEAD, "text-start", GROUP_END)}>
              Naziv
            </th>
            <th colSpan={2} className={cn(HEAD, "text-center", GROUP_END)}>
              Pre naloga
            </th>
            <th colSpan={2} className={cn(HEAD, "text-center", GROUP_END)}>
              Nalog
            </th>
            <th
              colSpan={2}
              className={cn(
                HEAD,
                "bg-brand/10 text-brand text-center",
                GROUP_END,
              )}
            >
              Posle knjiženja
            </th>
            <th rowSpan={2} className={AMOUNT_HEAD}>
              Saldo
            </th>
          </tr>
          <tr className="border-t">
            <th className={cn(HEAD, "text-end")}>Duguje</th>
            <th className={cn(HEAD, "text-end", GROUP_END)}>Potražuje</th>
            <th className={cn(HEAD, "text-end")}>Duguje</th>
            <th className={cn(HEAD, "text-end", GROUP_END)}>Potražuje</th>
            <th className={AMOUNT_HEAD}>Duguje</th>
            <th className={cn(AMOUNT_HEAD, GROUP_END)}>Potražuje</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.konto}
              {...hoverRow(hover, r.konto)}
              className={cn(
                hoverRow(hover, r.konto).className,
                capital(r.konto),
              )}
            >
              <td className="px-2 py-1 font-medium tabular-nums">{r.konto}</td>
              <td className={cn("px-2 py-1", GROUP_END)}>{r.name}</td>
              <td className={AMOUNT}>{formatAmount(r.before_duguje)}</td>
              <td className={cn(AMOUNT, GROUP_END)}>
                {formatAmount(r.before_potrazuje)}
              </td>
              <td className={AMOUNT}>{formatAmount(r.order_duguje)}</td>
              <td className={cn(AMOUNT, GROUP_END)}>
                {formatAmount(r.order_potrazuje)}
              </td>
              <td className={cn(AMOUNT, "bg-brand/5 font-medium")}>
                {formatAmount(r.after_duguje)}
              </td>
              <td className={cn(AMOUNT, "bg-brand/5 font-medium", GROUP_END)}>
                {formatAmount(r.after_potrazuje)}
              </td>
              <td
                className={cn(
                  AMOUNT,
                  "bg-brand/5 font-semibold",
                  r.saldo < 0
                    ? "text-success"
                    : r.saldo > 0
                      ? "text-destructive"
                      : "text-muted-foreground",
                )}
              >
                {formatAmount(r.saldo)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-muted font-semibold">
          <tr className="border-t">
            <td colSpan={2} className={cn("px-2 py-1.5", GROUP_END)}>
              Ukupno
            </td>
            {(
              [
                "before_duguje",
                "before_potrazuje",
                "order_duguje",
                "order_potrazuje",
                "after_duguje",
                "after_potrazuje",
                "saldo",
              ] as const
            ).map((k) => (
              <td
                key={k}
                className={cn(
                  AMOUNT,
                  "py-1.5",
                  k.startsWith("after") || k === "saldo" ? "bg-brand/10" : "",
                  k.endsWith("potrazuje") && GROUP_END,
                )}
              >
                {formatAmount(sum(k))}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
