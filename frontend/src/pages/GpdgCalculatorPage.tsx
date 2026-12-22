import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Eraser, Info, Loader2, Printer } from "lucide-react";
import { Main } from "@/components/layout/Main";
import {
  AmountInput,
  EMPTY,
  FIELDS,
  GpdgTiles,
  ResultTable,
  amountText,
  amountValue,
  errorOf,
  type Field,
  type Line,
  type Result,
} from "@/components/SubmissionGpdg";
import { formatAmount } from "@/components/TimAccounts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getLogger } from "@/logger";
import { useViewState } from "@/lib/view-state";

const logger = getLogger("GpdgCalculator");

/**
 * GPDG kalkulator (user, 2026-12-22): the yearly personal income tax for any person and year, outside
 * the PPDG-1S submission steps. The calculation is the backend's (app/gpdg_calculator.py, the same as
 * the step "GPDG"); every income, also the one from self-employment, is typed in. Nothing is stored:
 * the inputs are kept while the user moves around the app (`useViewState`).
 */
type Answer = {
  average_wage: number | null;
  average_wage_year: number | null;
  lines: Line[];
  income_net: number;
  result: Result | null;
};

type Draft = {
  year: number;
  name: string;
  wage: string;
  wageYear: number | null; // the year of the official data; null: typed in by hand
  lines: Record<string, Record<Field, string>>;
  resident: boolean;
  under40: boolean;
  dependents: string;
  refund: string;
  investment: string;
};

const FIRST_YEAR = 2020;
const CALC_DELAY_MS = 300;

const thisYear = new Date().getFullYear();
const YEARS = Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, i) => thisYear - i);

const emptyDraft = (year: number): Draft => ({
  year,
  name: "",
  wage: "",
  wageYear: null,
  lines: {},
  resident: true,
  under40: false,
  dependents: "0",
  refund: "",
  investment: "",
});

function bodyOf(d: Draft) {
  return JSON.stringify({
    year: d.year,
    name: d.name,
    average_wage: amountValue(d.wage) || null,
    average_wage_year: d.wageYear,
    lines: Object.fromEntries(
      Object.entries(d.lines).map(([key, v]) => [
        key,
        { amount: amountValue(v.amount), tax: amountValue(v.tax), contributions: amountValue(v.contributions) },
      ]),
    ),
    resident: d.resident,
    under_40: d.under40,
    dependents: Number(d.dependents) || 0,
    contribution_refund: amountValue(d.refund),
    fund_investment: amountValue(d.investment),
  });
}

export default function GpdgCalculatorPage() {
  const [draft, setDraft] = useViewState<Draft>("gpdg-calculator", () => emptyDraft(thisYear - 1));
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const change = (patch: Partial<Draft>) => setDraft({ ...draftRef.current, ...patch });
  const changeLine = (key: string, field: Field, value: string) => {
    const lines = draftRef.current.lines;
    change({ lines: { ...lines, [key]: { ...(lines[key] ?? EMPTY), [field]: value } } });
  };

  // The calculation of the latest input (an older answer arriving late is dropped).
  const body = bodyOf(draft);
  const asked = useRef(0);
  useEffect(() => {
    const id = ++asked.current;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/gpdg-calculator", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
        if (id !== asked.current) return;
        if (!res.ok) {
          setError(await errorOf(res));
          return;
        }
        setAnswer((await res.json()) as Answer);
        setError(null);
      } catch (err) {
        logger.error("Calculating GPDG failed", err);
        if (id === asked.current) setError("Nema veze sa serverom. Pokušajte ponovo.");
      }
    }, CALC_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [body]);

  // The average wage of the chosen year: the one kept for the reporting year, else the official one
  // (RZS). Read when a year is chosen and none is typed for it, and on the button.
  const [wageError, setWageError] = useState<string | null>(null);
  const [fetchingWage, setFetchingWage] = useState(false);
  const fetchWage = useCallback(
    async (year: number, refresh: boolean) => {
      setFetchingWage(true);
      try {
        const res = await fetch(`/api/gpdg-calculator/average-wage?year=${year}&refresh=${refresh}`);
        if (!res.ok) {
          setWageError(await errorOf(res));
          return;
        }
        const wage = (await res.json()) as { average_wage: number; average_wage_year: number | null };
        setWageError(null);
        if (draftRef.current.year !== year) return; // another year chosen meanwhile
        setDraft({ ...draftRef.current, wage: amountText(wage.average_wage), wageYear: wage.average_wage_year });
      } catch (err) {
        logger.error("Fetching the average wage failed", err);
        setWageError("Nema veze sa serverom. Pokušajte ponovo.");
      } finally {
        setFetchingWage(false);
      }
    },
    [setDraft],
  );
  useEffect(() => {
    if (!draftRef.current.wage) void fetchWage(draft.year, false);
  }, [draft.year, fetchWage]);

  // The PDF in a new browser tab, opened inside the click (else blocked as a pop-up).
  const [printing, setPrinting] = useState(false);
  const print = async () => {
    const tab = window.open("", "_blank");
    if (!tab) {
      setError("Pregledač je blokirao novu karticu. Dozvolite iskačuće prozore za ovu stranicu.");
      return;
    }
    tab.document.title = "GPDG";
    tab.document.body.textContent = "PDF se pravi…";
    setPrinting(true);
    try {
      const res = await fetch("/api/gpdg-calculator/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyOf(draftRef.current),
      });
      if (!res.ok) {
        tab.close();
        setError(await errorOf(res));
        return;
      }
      tab.location.href = URL.createObjectURL(await res.blob());
    } catch (err) {
      logger.error("GPDG calculator PDF failed", err);
      tab.close();
      setError("Nema veze sa serverom. Pokušajte ponovo.");
    } finally {
      setPrinting(false);
    }
  };

  const result = answer?.result ?? null;
  const lines = answer?.lines ?? [];
  const sum = (field: Field) => lines.reduce((s, l) => s + l[field], 0);
  const wage = amountValue(draft.wage);

  return (
    <Main className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">GPDG kalkulator</h1>
          <p className="text-muted-foreground text-sm">
            Godišnji porez na dohodak građana za bilo koje fizičko lice i godinu. Ništa se ne čuva.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setDraft({ ...emptyDraft(draft.year), wage: draft.wage, wageYear: draft.wageYear });
            }}
          >
            <Eraser />
            Novi obračun
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="border-chart-1/40 bg-chart-1/10 text-chart-1 hover:bg-chart-1/20 hover:text-chart-1"
            disabled={printing || !result}
            onClick={() => void print()}
          >
            {printing ? <Loader2 className="animate-spin" /> : <Printer />}
            Štampaj PDF
          </Button>
        </div>
      </div>

      <div className="border-brand/30 bg-brand/5 flex gap-3 rounded-lg border p-4 text-sm">
        <Info className="text-brand mt-0.5 size-5 shrink-0" />
        <p>
          Godišnji porez plaća fizičko lice čiji je ukupan dohodak u {draft.year}. godini veći od tri prosečne
          godišnje zarade. Unesite sve prihode tog lica, i prihod od samostalne delatnosti (oporezivu dobit) sa
          porezom plaćenim na njega.
        </p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {result && <GpdgTiles result={result} />}

      <section className="grid gap-4 rounded-lg border p-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="grid content-start gap-2">
          <Label htmlFor="calc-year">Godina</Label>
          <Select
            value={String(draft.year)}
            onValueChange={(v) => {
              setDraft({ ...draftRef.current, year: Number(v), wage: "", wageYear: null });
            }}
          >
            <SelectTrigger id="calc-year" className="h-8 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {YEARS.map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}.
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Label htmlFor="calc-name" className="pt-2">
            Ime i prezime
          </Label>
          <Input
            id="calc-name"
            className="h-8"
            placeholder="Za naslov PDF-a (nije obavezno)"
            maxLength={200}
            value={draft.name}
            onChange={(e) => change({ name: e.target.value })}
          />
        </div>
        <div className="grid content-start gap-2">
          <Label htmlFor="calc-wage">Prosečna godišnja zarada (RSD)</Label>
          <AmountInput
            id="calc-wage"
            value={draft.wage}
            onChange={(w) => change({ wage: w, wageYear: amountValue(w) === wage ? draftRef.current.wageYear : null })}
            disabled={false}
          />
          <p className="text-muted-foreground text-xs">
            {!wage
              ? "Godišnji, ne mesečni bruto iznos po zaposlenom u Republici."
              : draft.wageYear == null
                ? "Uneto ručno."
                : `Republički zavod za statistiku, ${draft.wageYear}. godina: prosečna bruto zarada ${formatAmount(wage / 12)} × 12.`}
          </p>
          {draft.wageYear != null && draft.wageYear !== draft.year && (
            <p className="border-brand-accent/60 bg-brand-accent/15 rounded-md border px-2 py-1 text-xs font-medium">
              Podatak za {draft.year}. godinu još nije objavljen: koristi se {draft.wageYear}. godina, pa je obračun
              privremen.
            </p>
          )}
          {wageError && <p className="text-destructive text-xs">{wageError}</p>}
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            disabled={fetchingWage}
            onClick={() => void fetchWage(draft.year, true)}
          >
            {fetchingWage ? <Loader2 className="animate-spin" /> : <Download />}
            Preuzmi zvaničan podatak
          </Button>
        </div>
        <div className="grid content-start gap-2">
          <Label htmlFor="calc-dependents">Izdržavani članovi porodice</Label>
          <Input
            id="calc-dependents"
            inputMode="numeric"
            className="h-8 text-end tabular-nums"
            value={draft.dependents}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
              if (Number(digits) <= 30) change({ dependents: digits });
            }}
            onBlur={() => change({ dependents: String(Number(draft.dependents) || 0) })}
          />
          <p className="text-muted-foreground text-xs">
            Ako je više članova porodice obveznik, odbitak za izdržavane članove koristi samo jedan.
          </p>
        </div>
        <div className="grid content-start gap-4">
          <div className="flex items-start gap-2">
            <Checkbox
              id="calc-under-40"
              className="mt-0.5"
              checked={draft.under40}
              onCheckedChange={(v) => change({ under40: v === true })}
            />
            <Label htmlFor="calc-under-40" className="flex-col items-start leading-snug">
              Mlađi od 40 godina
              <span className="text-muted-foreground text-xs font-normal">
                Na dan 31.12.{draft.year}. nema navršenih 40 godina.
              </span>
            </Label>
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id="calc-resident"
              className="mt-0.5"
              checked={draft.resident}
              onCheckedChange={(v) => change({ resident: v === true })}
            />
            <Label htmlFor="calc-resident" className="flex-col items-start leading-snug">
              Rezident
              <span className="text-muted-foreground text-xs font-normal">
                Nerezident se oporezuje samo za dohodak ostvaren u Republici.
              </span>
            </Label>
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Prihodi fizičkog lica</h3>
        <div className="overflow-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted">
              <tr className="[&_th]:border-r [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium [&_th:last-child]:border-r-0">
                <th className="text-center">Tačka</th>
                <th className="text-start">Vrsta prihoda</th>
                <th className="text-end">Prihod</th>
                <th className="text-end">Plaćen porez</th>
                <th className="text-end">Plaćeni doprinosi</th>
                <th className="bg-brand/10 text-brand text-end">Neto</th>
              </tr>
            </thead>
            <tbody className="[&_td]:border-r [&_td]:px-3 [&_td]:py-1.5 [&_td:last-child]:border-r-0">
              {lines.map((line) => (
                <tr key={line.key} className="border-t">
                  <td className="text-muted-foreground text-center">{line.point}</td>
                  <td>
                    {line.label}
                    {line.error && <span className="text-destructive block text-xs">{line.error}</span>}
                  </td>
                  {FIELDS.map((field) =>
                    field === "contributions" && !line.has_contributions ? (
                      <td key={field} className="text-muted-foreground text-end">
                        —
                      </td>
                    ) : (
                      <td key={field}>
                        <AmountInput
                          label={`${line.label}: ${field === "amount" ? "prihod" : field === "tax" ? "plaćen porez" : "plaćeni doprinosi"}`}
                          value={draft.lines[line.key]?.[field] ?? ""}
                          onChange={(v) => changeLine(line.key, field, v)}
                          disabled={false}
                          invalid={Boolean(line.error)}
                        />
                      </td>
                    ),
                  )}
                  <td className="bg-brand/5 text-end font-medium tabular-nums">{formatAmount(line.net)}</td>
                </tr>
              ))}
              {answer && (
                <tr className="bg-muted/60 border-t font-semibold">
                  <td />
                  <td>Ukupno</td>
                  {FIELDS.map((field) => (
                    <td key={field} className="text-end tabular-nums">
                      {formatAmount(sum(field))}
                    </td>
                  ))}
                  <td className="text-end tabular-nums">{formatAmount(answer.income_net)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="grid gap-4 pt-2 md:grid-cols-2">
          <div className="grid content-start gap-2">
            <Label htmlFor="calc-refund">Povraćaj doprinosa</Label>
            <AmountInput id="calc-refund" value={draft.refund} onChange={(refund) => change({ refund })} disabled={false} />
            <p className="text-muted-foreground text-xs">
              Doprinosi za socijalno osiguranje vraćeni u {draft.year}. godini: uvećavaju dohodak.
            </p>
          </div>
          <div className="grid content-start gap-2">
            <Label htmlFor="calc-investment">Ulaganje u alternativni investicioni fond</Label>
            <AmountInput
              id="calc-investment"
              value={draft.investment}
              onChange={(investment) => change({ investment })}
              disabled={false}
            />
            <p className="text-muted-foreground text-xs">Poreski kredit: 50% uplaćenog ulaganja, a najviše 50% poreza.</p>
          </div>
        </div>
      </section>

      {result ? (
        <ResultTable
          result={result}
          under40={draft.under40}
          dependents={Number(draft.dependents) || 0}
          refund={amountValue(draft.refund)}
        />
      ) : (
        answer && (
          <Alert>
            <AlertDescription>Unesite prosečnu godišnju zaradu da bi se porez izračunao.</AlertDescription>
          </Alert>
        )
      )}
    </Main>
  );
}
