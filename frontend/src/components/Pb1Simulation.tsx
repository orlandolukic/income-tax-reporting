import { useEffect, useRef, useState } from "react";
import { Calculator, Loader2, Plus, RotateCcw, Scale, Trash2 } from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Pb1Report } from "@/hooks/use-pb1";
import { formatAmountDone, formatAmountTyping, formatNumber, parseNumberInput } from "@/lib/excel-format";
import { cn } from "@/lib/utils";
import { getLogger } from "@/logger";

const logger = getLogger("pb1Simulation");

/**
 * Simulation of additional expenses and incomes (user, 2026-12-13): opened by the icon in the
 * Klasa 5 / Klasa 6 fields of Poreski bilans. Lines of additional expenses (added to Klasa 5) and
 * incomes (added to Klasa 6); the backend computes the form's results with them (POST
 * .../pb1-simulation, simulate_pb1: the form's own formulas, tax rate and loss rule) next to the
 * current ones. Nothing is saved and the form doesn't change; the lines are kept while the page
 * of the company is open.
 */

export type SimulationSide = "expense" | "income";
export type SimulationLine = {
  id: number;
  side: SimulationSide;
  text: string;
  amount: string;
  // "balance": taken into the expenses on the balance check page (user, 2026-12-13), with its konto;
  // shown in its own section of the popup.
  origin?: "balance";
  konto?: string;
};
type Line = SimulationLine;
type Figure = { key: string; label: string; current: number; simulated: number };
type Result = { report: string; figures: Figure[]; loss_current: boolean; loss_simulated: boolean };

const DEBOUNCE_MS = 300;
let nextId = 1;

/** A new empty line on one side (the page adds one when the popup is opened from Klasa 5 / 6). */
export function newSimulationLine(side: SimulationSide): SimulationLine {
  return { id: nextId++, side, text: "", amount: "" };
}

/** The lines as stored (user, 2026-12-13: the simulation is kept per report; GET / PUT
 * .../pb1-simulation/lines?report=, app/pb1.py): side, description, amount text and its value. */
export type StoredSimulationLine = {
  side: SimulationSide;
  text: string;
  amount: string;
  value: number;
  origin?: "balance" | null;
  konto?: string | null;
};

export function toStoredLines(lines: SimulationLine[]): StoredSimulationLine[] {
  return lines.map((l) => ({
    side: l.side,
    text: l.text,
    amount: l.amount,
    value: amountOf(l).value,
    ...(l.origin ? { origin: l.origin, konto: l.konto ?? null } : {}),
  }));
}

export function fromStoredLines(lines: StoredSimulationLine[]): SimulationLine[] {
  return lines.map((l) => ({
    ...newSimulationLine(l.side),
    text: l.text ?? "",
    amount: l.amount ?? "",
    ...(l.origin === "balance" ? { origin: "balance" as const, konto: l.konto ?? undefined } : {}),
  }));
}

/** The totals of the lines: additional expenses (Klasa 5) and incomes (Klasa 6), rounded to 0,01. */
export function simulationSums(lines: SimulationLine[]): { expenses: number; income: number } {
  const sum = (side: SimulationSide) =>
    Math.round(lines.filter((l) => l.side === side).reduce((s, l) => s + amountOf(l).value, 0) * 100) / 100;
  return { expenses: sum("expense"), income: sum("income") };
}

function money(value: number): string {
  const text = formatNumber(value, "#,##0.00").text;
  return value < 0 && !text.startsWith("-") ? `-${text}` : text;
}

/** An amount line's number; empty or invalid counts as 0 (marked invalid). */
function amountOf(line: Line): { value: number; invalid: boolean } {
  if (line.amount.trim() === "") return { value: 0, invalid: false };
  const parsed = parseNumberInput(line.amount);
  return typeof parsed === "number" ? { value: parsed, invalid: false } : { value: 0, invalid: true };
}

// Colour of a figure by its meaning: expenses red, income green, results by their sign.
function toneOf(key: string, value: number): string {
  if (key === "klasa5") return "text-destructive";
  if (key === "klasa6") return "text-success";
  if (key === "accounting") return value > 0 ? "text-success" : value < 0 ? "text-destructive" : "";
  return value < 0 ? "text-destructive" : "";
}

// For the change: more tax is bad (red), less is good (green); more profit good. Klasa 5 / 6
// changes are the user's input (neutral).
function changeTone(key: string, diff: number): string {
  if (diff === 0 || key === "klasa5" || key === "klasa6") return "text-muted-foreground";
  const good = key === "accounting" ? diff > 0 : diff < 0;
  return good ? "text-success" : "text-destructive";
}

function LineEditor({
  lines,
  side,
  title,
  addLabel,
  onChange,
  focusSide,
}: {
  lines: Line[];
  side: SimulationSide;
  title: string;
  addLabel: string;
  onChange: (lines: Line[]) => void;
  focusSide: SimulationSide | null;
}) {
  const mine = lines.filter((l) => l.side === side && !l.origin);
  const total = mine.reduce((s, l) => s + amountOf(l).value, 0);
  const update = (id: number, patch: Partial<Line>) => onChange(lines.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  return (
    <div className={cn("grid content-start gap-2 rounded-lg border p-3", side === "expense" ? "border-destructive/30" : "border-success/30")}>
      <div className="flex items-center justify-between gap-2">
        <span className={cn("text-sm font-semibold", side === "expense" ? "text-destructive" : "text-success")}>{title}</span>
        <span className="text-muted-foreground text-sm tabular-nums">Ukupno: {money(Math.round(total * 100) / 100)}</span>
      </div>
      {mine.map((line, index) => {
        const invalid = amountOf(line).invalid;
        return (
          <div key={line.id} className="flex items-center gap-2">
            <Input
              value={line.text}
              placeholder="Opis (npr. nabavka opreme)"
              aria-label="Opis"
              className="min-w-0 flex-1"
              onChange={(e) => update(line.id, { text: e.target.value })}
            />
            <Input
              value={line.amount}
              placeholder="0,00"
              inputMode="decimal"
              aria-label="Iznos"
              aria-invalid={invalid || undefined}
              title={invalid ? "Unesite broj, npr. 1.234,56" : undefined}
              autoFocus={focusSide === side && index === mine.length - 1}
              className="w-40 text-end tabular-nums"
              // Formatted while typed and when left (user, 2026-12-13): XX.XXX,XX.
              onChange={(e) => update(line.id, { amount: formatAmountTyping(e.target.value, line.amount) })}
              onBlur={() => update(line.id, { amount: formatAmountDone(line.amount) })}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label="Ukloni stavku"
              title="Ukloni stavku"
              onClick={() => onChange(lines.filter((l) => l.id !== line.id))}
            >
              <Trash2 />
            </Button>
          </div>
        );
      })}
      <Button
        variant="outline"
        size="sm"
        className="justify-self-start"
        onClick={() => onChange([...lines, newSimulationLine(side)])}
      >
        <Plus />
        {addLabel}
      </Button>
    </div>
  );
}

/** The expenses taken from the balance check (user, 2026-12-13): konta of class 4 with a debit
 * balance; added on the "Provera salda" page, removed there or here. */
function BalanceLines({ lines, onChange }: { lines: Line[]; onChange: (lines: Line[]) => void }) {
  const mine = lines.filter((l) => l.origin === "balance");
  const total = mine.reduce((s, l) => s + amountOf(l).value, 0);
  return (
    <div className="border-brand-accent/60 bg-brand-accent/5 grid content-start gap-2 rounded-lg border p-3 md:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <Scale className="size-4" />
          Rashodi iz provere salda (Klasa 5)
        </span>
        <span className="text-muted-foreground text-sm tabular-nums">Ukupno: {money(Math.round(total * 100) / 100)}</span>
      </div>
      {mine.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nema stavki. Na stranici „Provera salda“ obaveze sa dugovnim saldom mogu se uključiti u rashode.
        </p>
      ) : (
        mine.map((line) => (
          <div key={line.id} className="flex items-center gap-2 text-sm">
            <span className="w-16 shrink-0 font-medium tabular-nums">{line.konto}</span>
            <span className="min-w-0 flex-1">{line.text}</span>
            <span className="w-40 text-end tabular-nums">{line.amount}</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Ukloni stavku"
              title="Ukloni stavku"
              onClick={() => onChange(lines.filter((l) => l.id !== line.id))}
            >
              <Trash2 />
            </Button>
          </div>
        ))
      )}
    </div>
  );
}

export function Pb1Simulation({
  year,
  row,
  report,
  openSide,
  onClose,
  lines,
  onLinesChange,
}: {
  year: number;
  row: number;
  report: Pb1Report;
  openSide: SimulationSide | null; // which icon opened it (null: closed)
  onClose: () => void;
  // The lines are the page's (user, 2026-12-13): the form shows the simulation while it has any.
  lines: SimulationLine[];
  onLinesChange: (lines: SimulationLine[]) => void;
}) {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  const setLines = onLinesChange;
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // A new company / report: the old results go.
  useEffect(() => {
    setResult(null);
  }, [year, row, report]);

  const { expenses, income } = simulationSums(lines);

  useEffect(() => {
    if (!openSide) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setBusy(true);
      try {
        const res = await fetch(`/api/reporting-years/${year}/companies/${row}/pb1-simulation?report=${report}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expenses, income }),
        });
        if (res.status === 401) {
          expired.current();
          return;
        }
        if (!res.ok) {
          const detail = (await res.json().catch(() => null))?.detail;
          throw new Error(typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`);
        }
        const body = (await res.json()) as Result;
        if (!cancelled) {
          setResult(body);
          setError(null);
        }
      } catch (err) {
        logger.warning(`Simulation failed for ${year}, row ${row}`, err);
        if (!cancelled) setError(err instanceof Error ? err.message : "Simulacija nije uspela.");
      } finally {
        if (!cancelled) setBusy(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [openSide, year, row, report, expenses, income]);

  return (
    <Dialog open={openSide !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Calculator className="text-brand size-5" />
            Simulacija rashoda i prihoda
          </DialogTitle>
          <DialogDescription>
            Dodajte rashode (uvećavaju Klasu 5) i prihode (uvećavaju Klasu 6) i pogledajte kakvi bi bili rezultati.
            Dok simulacija ima stavke, obrazac prikazuje Klasu 5 i Klasu 6 sa njima i sve što iz njih sledi. Simulacija
            se čuva i nastavlja se kada se izveštaj ponovo otvori; ostala polja obrasca možete menjati i ona se čuvaju ({report === "final" ? "konačni" : "preliminarni"} izveštaj).
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 md:grid-cols-2">
          <LineEditor
            lines={lines}
            side="expense"
            title="Dodatni rashodi (Klasa 5)"
            addLabel="Dodaj rashod"
            onChange={setLines}
            focusSide={openSide}
          />
          <LineEditor
            lines={lines}
            side="income"
            title="Dodatni prihodi (Klasa 6)"
            addLabel="Dodaj prihod"
            onChange={setLines}
            focusSide={openSide}
          />
          <BalanceLines lines={lines} onChange={setLines} />
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="overflow-auto rounded-md border">
          <table className="w-full caption-bottom text-sm">
            <TableHeader className="bg-muted">
              <TableRow className="hover:bg-transparent">
                <TableHead>Rezultat</TableHead>
                <TableHead className="text-end">Trenutno</TableHead>
                <TableHead className="text-end">Simulacija</TableHead>
                <TableHead className="text-end">Razlika</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className={cn(busy && "opacity-60 transition-opacity")}>
              {!result && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={4} className="text-muted-foreground py-6 text-center">
                    <Loader2 className="me-2 inline size-4 animate-spin" />
                    Računanje…
                  </TableCell>
                </TableRow>
              )}
              {result?.figures.map((f) => {
                const diff = Math.round((f.simulated - f.current) * 100) / 100;
                return (
                  <TableRow
                    key={f.key}
                    className={cn("hover:bg-transparent", (f.key === "accounting" || f.key === "tax") && "bg-muted/40 font-semibold hover:bg-muted/40")}
                  >
                    <TableCell>{f.label}</TableCell>
                    <TableCell className={cn("text-end tabular-nums", toneOf(f.key, f.current))}>{money(f.current)}</TableCell>
                    <TableCell className={cn("text-end tabular-nums", toneOf(f.key, f.simulated))}>{money(f.simulated)}</TableCell>
                    <TableCell className={cn("text-end tabular-nums", changeTone(f.key, diff))}>
                      {diff === 0 ? "–" : `${diff > 0 ? "+" : ""}${money(diff)}`}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </table>
        </div>
        {result && result.loss_simulated !== result.loss_current && (
          <p className="text-sm">
            {result.loss_simulated
              ? "Sa ovim izmenama poreska osnovica postaje negativna (poreski gubitak): porez i mesečna akontacija su 0."
              : "Sa ovim izmenama poreska osnovica više nije negativna."}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-xs">
            Računa se po formulama obrasca: Klasa 6 utiče i na priznate iznose redova sa limitom, a poreska
            osnovica se računa iz prekoračenja.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={lines.length === 0} onClick={() => setLines([])}>
              <RotateCcw />
              Završi simulaciju
            </Button>
            <Button size="sm" onClick={onClose}>
              Prikaži na obrascu
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The very visible mark of a running simulation (user, 2026-12-13): a bar fixed at the bottom of
 * the window (always in sight, however far the page is scrolled), in the golden accent colour,
 * with the additions, "Izmeni simulaciju" and "Završi simulaciju". The page also frames the form
 * in the same colour and marks Klasa 5 / 6.
 */
export function SimulationBanner({
  expenses,
  income,
  onEdit,
  onEnd,
}: {
  expenses: number;
  income: number;
  onEdit: () => void;
  onEnd: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="border-brand-accent bg-background fixed inset-x-3 bottom-3 z-50 mx-auto max-w-4xl rounded-xl border-4 shadow-2xl"
    >
      <div className="bg-brand-accent/25 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg px-4 py-3">
        <span className="flex items-center gap-2 text-base font-extrabold tracking-wide uppercase">
          <span className="relative flex size-3">
            <span className="bg-brand-accent absolute inline-flex size-full animate-ping rounded-full opacity-75" />
            <span className="bg-brand-accent relative inline-flex size-3 rounded-full" />
          </span>
          <Calculator className="size-5" />
          Simulacija u toku
        </span>
        <span className="text-sm">
          Rashodi (Klasa 5): <span className="text-destructive font-semibold tabular-nums">+{money(expenses)}</span>
          <span className="text-muted-foreground mx-2">·</span>
          Prihodi (Klasa 6): <span className="text-success font-semibold tabular-nums">+{money(income)}</span>
        </span>
        <span className="text-muted-foreground w-full text-xs sm:w-auto">
          Klasa 5 i 6 su simulirane i ne čuvaju se; ostala polja možete menjati i ona se čuvaju.
        </span>
        <span className="ms-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={onEdit}>
            Izmeni simulaciju
          </Button>
          <Button size="sm" onClick={onEnd}>
            <RotateCcw />
            Završi simulaciju
          </Button>
        </span>
      </div>
    </div>
  );
}
