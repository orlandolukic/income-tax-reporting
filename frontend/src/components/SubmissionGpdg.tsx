import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Download, Info, Loader2, Printer } from "lucide-react";
import { formatAmount } from "@/components/TimAccounts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getLogger } from "@/logger";
import {
  formatAmountDone,
  formatAmountTyping,
  parseNumberInput,
} from "@/lib/excel-format";
import { cn } from "@/lib/utils";

const logger = getLogger("SubmissionGpdg");

/**
 * Submission step "GPDG" (user, 2026-12-15; PPDG-1S companies only): Godišnji porez na dohodak
 * građana, the business income of the PPDG-1S report combined with the person's other income. The
 * calculation is the backend's (app/gpdg.py); what is typed in is saved by itself.
 */
export type Amounts = { amount: number; tax: number; contributions: number };
export type Field = keyof Amounts;
export type Line = Amounts & {
  key: string;
  point: string;
  label: string;
  has_contributions: boolean;
  computed: boolean;
  net: number;
  error?: string | null;
};
export type Result = {
  income_net: number;
  under_40_reduction: number;
  income: number;
  non_taxable: number;
  taxable_income: number;
  deductions: number;
  deductions_limited: boolean;
  base: number;
  bracket: number;
  tax_lower: number;
  tax_upper: number;
  tax: number;
  credit: number;
  due: number;
};
type Gpdg = {
  average_wage: number | null;
  average_wage_year: number | null; // the year of the official data; null: typed in / not set
  data: {
    lines: Record<string, Amounts>;
    resident: boolean;
    under_40: boolean;
    dependents: number;
    contribution_refund: number;
    fund_investment: number;
  };
  lines: Line[];
  income_net: number;
  result: Result | null;
  report: "preliminary" | "final";
  done: boolean;
  locked: boolean;
};

/** The inputs as typed. */
type Draft = {
  wage: string;
  lines: Record<string, Record<Field, string>>;
  resident: boolean;
  under40: boolean;
  dependents: string;
  refund: string;
  investment: string;
};

export const FIELDS: Field[] = ["amount", "tax", "contributions"];
export const EMPTY = { amount: "", tax: "", contributions: "" };
const SAVE_DELAY_MS = 600;

export const amountText = (value: number | null | undefined) =>
  value ? formatAmountDone(value.toFixed(2).replace(".", ",")) : "";
export const amountValue = (text: string) => parseNumberInput(text) ?? 0;

function draftOf(answer: Gpdg): Draft {
  const { data } = answer;
  return {
    wage: amountText(answer.average_wage),
    lines: Object.fromEntries(
      Object.entries(data.lines).map(([key, v]) => [
        key,
        {
          amount: amountText(v.amount),
          tax: amountText(v.tax),
          contributions: amountText(v.contributions),
        },
      ]),
    ),
    resident: data.resident,
    under40: data.under_40,
    dependents: String(data.dependents),
    refund: amountText(data.contribution_refund),
    investment: amountText(data.fund_investment),
  };
}

function bodyOf(draft: Draft, wageChanged: boolean) {
  return JSON.stringify({
    lines: Object.fromEntries(
      Object.entries(draft.lines).map(([key, v]) => [
        key,
        {
          amount: amountValue(v.amount),
          tax: amountValue(v.tax),
          contributions: amountValue(v.contributions),
        },
      ]),
    ),
    resident: draft.resident,
    under_40: draft.under40,
    dependents: Number(draft.dependents) || 0,
    contribution_refund: amountValue(draft.refund),
    fund_investment: amountValue(draft.investment),
    // Shared by every company of the year: sent only when it was changed here.
    ...(wageChanged ? { average_wage: amountValue(draft.wage) || null } : {}),
  });
}

export async function errorOf(res: Response): Promise<string> {
  const detail = (await res.json().catch(() => null))?.detail;
  return typeof detail === "string"
    ? detail
    : `Greška na serveru (HTTP ${res.status}).`;
}

export function AmountInput({
  value,
  onChange,
  disabled,
  label,
  id,
  invalid,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  label?: string;
  id?: string;
  invalid?: boolean;
}) {
  return (
    <Input
      id={id}
      aria-label={label}
      aria-invalid={invalid || undefined}
      inputMode="decimal"
      placeholder="0,00"
      className="h-8 min-w-32 text-end tabular-nums"
      value={value}
      disabled={disabled}
      onChange={(e) =>
        onChange(formatAmountTyping(e.target.value, value).replace("-", ""))
      }
      onBlur={() => onChange(formatAmountDone(value))}
    />
  );
}

export function GpdgStep({
  year,
  row,
  finishRef,
  onBusy,
  titleSlot,
}: {
  year: number;
  row: number;
  /** "Sledeći korak" calls it: saves, marks the step as finished; false when it can't be. */
  finishRef: RefObject<(() => Promise<boolean>) | null>;
  onBusy: (source: string, label: string | null) => void;
  titleSlot: HTMLDivElement | null; // the step's title row: its controls
}) {
  const base = `/api/reporting-years/${year}/companies/${row}/pb1-submission/gpdg`;
  const [answer, setAnswer] = useState<Gpdg | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const draftRef = useRef<Draft | null>(null);
  const wageChanged = useRef(false);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));

  // The official average wage (RZS; user, 2026-12-15): fetched when the step opens while none is
  // set or the previous year's is used, and on the button. A failure leaves the form as it is.
  const [wageError, setWageError] = useState<string | null>(null);
  const [fetchingWage, setFetchingWage] = useState(false);
  const fetchWage = useCallback(
    async (auto: boolean) => {
      setFetchingWage(true);
      onBusy("gpdg-wage", "Preuzimanje prosečne zarade…");
      try {
        const res = await fetch(`${base}/average-wage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ auto }),
        });
        if (!res.ok) {
          setWageError(await errorOf(res));
          return;
        }
        const updated = (await res.json()) as Gpdg;
        setWageError(null);
        if (wageChanged.current) return; // typed in meanwhile: that one is saved
        setAnswer(updated);
        if (draftRef.current) {
          draftRef.current = {
            ...draftRef.current,
            wage: amountText(updated.average_wage),
          };
          setDraft(draftRef.current);
        }
      } catch (err) {
        logger.error("Fetching the average wage failed", err);
        setWageError("Nema veze sa serverom. Pokušajte ponovo.");
      } finally {
        setFetchingWage(false);
        onBusy("gpdg-wage", null);
      }
    },
    [base, onBusy],
  );

  const load = useCallback(async () => {
    setLoadFailed(false);
    setError(null);
    onBusy("gpdg", "Učitavanje godišnjeg poreza…");
    try {
      const res = await fetch(base);
      if (!res.ok) {
        setError(await errorOf(res));
        setLoadFailed(true);
        return;
      }
      const loaded = (await res.json()) as Gpdg;
      setAnswer(loaded);
      draftRef.current = draftOf(loaded);
      setDraft(draftRef.current);
      if (
        !loaded.locked &&
        (loaded.average_wage == null ||
          (loaded.average_wage_year != null &&
            loaded.average_wage_year !== year))
      )
        void fetchWage(true);
    } catch (err) {
      logger.error("Loading GPDG failed", err);
      setError("Nema veze sa serverom. Pokušajte ponovo.");
      setLoadFailed(true);
    } finally {
      onBusy("gpdg", null);
    }
  }, [base, onBusy, fetchWage, year]);
  useEffect(() => {
    void load();
  }, [load]);

  // One save at a time, always of the latest input, so an older one can't overwrite it.
  const save = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current);
    saving.current = saving.current.then(async () => {
      if (!dirty.current || !draftRef.current) return true;
      dirty.current = false;
      const withWage = wageChanged.current;
      wageChanged.current = false;
      const failed = (message: string) => {
        dirty.current = true;
        wageChanged.current = wageChanged.current || withWage;
        setError(message);
        return false;
      };
      onBusy("gpdg", "Čuvanje i računanje godišnjeg poreza…");
      try {
        const res = await fetch(base, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: bodyOf(draftRef.current, withWage),
          keepalive: true, // also when the step is left right after typing
        });
        if (!res.ok) return failed(await errorOf(res));
        setAnswer((await res.json()) as Gpdg);
        setError(null);
        return true;
      } catch (err) {
        logger.error("Saving GPDG failed", err);
        return failed("Izmene nisu sačuvane: nema veze sa serverom.");
      } finally {
        onBusy("gpdg", null);
      }
    });
    return saving.current;
  }, [base, onBusy]);

  useEffect(
    () => () => {
      void save(); // leaving the step: what was typed last
    },
    [save],
  );

  const change = (patch: Partial<Draft>) => {
    if (!draftRef.current) return;
    const next = { ...draftRef.current, ...patch };
    // Leaving a field only formats it: nothing to save when the amounts are the same.
    const same =
      bodyOf(next, true) === bodyOf(draftRef.current, true) && !dirty.current;
    if ("wage" in patch && !same) wageChanged.current = true;
    draftRef.current = next;
    setDraft(next);
    if (same) return;
    dirty.current = true;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), SAVE_DELAY_MS);
  };
  const changeLine = (key: string, field: Field, value: string) => {
    const lines = draftRef.current?.lines ?? {};
    change({
      lines: { ...lines, [key]: { ...(lines[key] ?? EMPTY), [field]: value } },
    });
  };

  useEffect(() => {
    finishRef.current = async () => {
      if (!(await save())) return false;
      try {
        const res = await fetch(`${base}/done`, { method: "POST" });
        if (!res.ok) {
          setError(await errorOf(res));
          return false;
        }
        setError(null);
        return true;
      } catch (err) {
        logger.error("Finishing GPDG failed", err);
        setError("Nema veze sa serverom. Pokušajte ponovo.");
        return false;
      }
    };
    return () => {
      finishRef.current = null;
    };
  }, [base, finishRef, save]);

  // The PDF in a new browser tab (user, 2026-12-15): opened inside the click (else blocked as a
  // pop-up), shown once the last changes are saved.
  const [printing, setPrinting] = useState(false);
  const print = async () => {
    const tab = window.open("", "_blank");
    if (!tab) {
      setError(
        "Pregledač je blokirao novu karticu. Dozvolite iskačuće prozore za ovu stranicu.",
      );
      return;
    }
    tab.document.title = "GPDG";
    tab.document.body.textContent = "PDF se pravi…";
    setPrinting(true);
    if (await save()) tab.location.href = `${base}/pdf`;
    else tab.close(); // the step shows why it wasn't saved
    setPrinting(false);
  };

  const alert = error && (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-wrap items-center gap-3">
        {error}
        {(loadFailed || dirty.current) && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void (loadFailed ? load() : save())}
          >
            Pokušaj ponovo
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
  if (!answer || !draft)
    return (
      alert || (
        <div className="text-muted-foreground flex items-center gap-2 py-12 text-sm">
          <Loader2 className="size-4 animate-spin" />
          Učitavanje…
        </div>
      )
    );

  const { locked, result, lines } = answer;
  const reportName = answer.report === "final" ? "konačnog" : "preliminarnog";
  const sum = (field: Field) => lines.reduce((s, l) => s + l[field], 0);

  return (
    <div className="flex flex-col gap-5">
      <div className="border-brand/30 bg-brand/5 flex gap-3 rounded-lg border p-4 text-sm">
        <Info className="text-brand mt-0.5 size-5 shrink-0" />
        <p>
          Godišnji porez na dohodak građana plaća fizičko lice čiji je ukupan
          dohodak u {year}. godini veći od tri prosečne godišnje zarade. Prihod
          od samostalne delatnosti i porez na njega preuzeti su iz {reportName}{" "}
          PPDG-1S izveštaja; ostale prihode tog lica unesite u tabelu.
        </p>
      </div>
      {locked && (
        <Alert>
          <AlertDescription>
            Izveštaj je predat: podaci se više ne menjaju.
          </AlertDescription>
        </Alert>
      )}
      {alert}
      {titleSlot &&
        result &&
        createPortal(
          <Button
            variant="outline"
            size="sm"
            className="border-chart-1/40 bg-chart-1/10 text-chart-1 hover:bg-chart-1/20 hover:text-chart-1"
            disabled={printing}
            onClick={() => void print()}
          >
            {printing ? <Loader2 className="animate-spin" /> : <Printer />}
            Štampaj PDF
          </Button>,
          titleSlot,
        )}
      {result && <GpdgTiles result={result} />}

      <section className="grid gap-4 rounded-lg border p-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="grid content-start gap-2">
          <Label htmlFor="gpdg-wage">Prosečna godišnja zarada (RSD)</Label>
          <AmountInput
            id="gpdg-wage"
            value={draft.wage}
            onChange={(wage) => change({ wage })}
            disabled={locked}
          />
          <p className="text-muted-foreground text-xs">
            {answer.average_wage == null
              ? "Godišnji, ne mesečni bruto iznos po zaposlenom u Republici."
              : answer.average_wage_year == null
                ? "Uneto ručno."
                : `Republički zavod za statistiku, ${answer.average_wage_year}. godina: prosečna bruto zarada ${formatAmount(answer.average_wage / 12)} × 12.`}{" "}
            Važi za sve firme.
          </p>
          {answer.average_wage_year != null &&
            answer.average_wage_year !== year && (
              <p className="border-brand-accent/60 bg-brand-accent/15 rounded-md border px-2 py-1 text-xs font-medium">
                Podatak za {year}. godinu još nije objavljen: koristi se{" "}
                {answer.average_wage_year}. godina, pa je obračun privremen.
                {!locked &&
                  " Novi podatak se preuzima sam kada bude objavljen."}
              </p>
            )}
          {wageError && <p className="text-destructive text-xs">{wageError}</p>}
          {!locked && (
            <Button
              variant="outline"
              size="sm"
              className="justify-self-start"
              disabled={fetchingWage}
              onClick={() =>
                void save().then((saved) => {
                  if (saved) void fetchWage(false);
                })
              }
            >
              {fetchingWage ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Download />
              )}
              Preuzmi zvaničan podatak
            </Button>
          )}
        </div>
        <div className="grid content-start gap-2">
          <Label htmlFor="gpdg-dependents">Izdržavani članovi porodice</Label>
          <Input
            id="gpdg-dependents"
            inputMode="numeric"
            className="h-8 text-end tabular-nums"
            value={draft.dependents}
            disabled={locked}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
              if (Number(digits) <= 30) change({ dependents: digits });
            }}
            onBlur={() =>
              change({ dependents: String(Number(draft.dependents) || 0) })
            }
          />
          <p className="text-muted-foreground text-xs">
            Ako je više članova porodice obveznik, odbitak za izdržavane članove
            koristi samo jedan.
          </p>
        </div>
        <div className="flex items-start gap-2">
          <Checkbox
            id="gpdg-under-40"
            className="mt-0.5"
            checked={draft.under40}
            disabled={locked}
            onCheckedChange={(v) => change({ under40: v === true })}
          />
          <Label
            htmlFor="gpdg-under-40"
            className="flex-col items-start leading-snug"
          >
            Mlađi od 40 godina
            <span className="text-muted-foreground text-xs font-normal">
              Na dan 31.12.{year}. nema navršenih 40 godina.
            </span>
          </Label>
        </div>
        <div className="flex items-start gap-2">
          <Checkbox
            id="gpdg-resident"
            className="mt-0.5"
            checked={draft.resident}
            disabled={locked}
            onCheckedChange={(v) => change({ resident: v === true })}
          />
          <Label
            htmlFor="gpdg-resident"
            className="flex-col items-start leading-snug"
          >
            Rezident
            <span className="text-muted-foreground text-xs font-normal">
              Nerezident se oporezuje samo za dohodak ostvaren u Republici.
            </span>
          </Label>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Prihodi fizičkog lica</h3>
        <div className="overflow-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted">
              <tr className="[&_th]:border-r [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium [&_th:last-child]:border-r-0">
                <th className="text-center" title="Tačka člana 87. stav 2.">
                  Tačka
                </th>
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
                  <td className="text-muted-foreground text-center">
                    {line.point}
                  </td>
                  <td>
                    {line.label}
                    {line.error && (
                      <span className="text-destructive block text-xs">
                        {line.error}
                      </span>
                    )}
                  </td>
                  {FIELDS.map((field) =>
                    field === "contributions" && !line.has_contributions ? (
                      <td
                        key={field}
                        className="text-muted-foreground text-end"
                        title="Doprinosi se ne odbijaju od ovog prihoda"
                      >
                        —
                      </td>
                    ) : line.computed ? (
                      <td
                        key={field}
                        className="bg-locked text-end tabular-nums"
                      >
                        {formatAmount(line[field])}
                      </td>
                    ) : (
                      <td key={field}>
                        <AmountInput
                          label={`${line.label}: ${field === "amount" ? "prihod" : field === "tax" ? "plaćen porez" : "plaćeni doprinosi"}`}
                          value={draft.lines[line.key]?.[field] ?? ""}
                          onChange={(v) => changeLine(line.key, field, v)}
                          disabled={locked}
                          invalid={Boolean(line.error)}
                        />
                      </td>
                    ),
                  )}
                  <td className="bg-brand/5 text-end font-medium tabular-nums">
                    {formatAmount(line.net)}
                  </td>
                </tr>
              ))}
              <tr className="bg-muted/60 border-t font-semibold">
                <td />
                <td>Ukupno</td>
                {FIELDS.map((field) => (
                  <td key={field} className="text-end tabular-nums">
                    {formatAmount(sum(field))}
                  </td>
                ))}
                <td className="text-end tabular-nums">
                  {formatAmount(answer.income_net)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="grid gap-4 pt-2 md:grid-cols-2">
          <div className="grid content-start gap-2">
            <Label htmlFor="gpdg-refund">Povraćaj doprinosa</Label>
            <AmountInput
              id="gpdg-refund"
              value={draft.refund}
              onChange={(refund) => change({ refund })}
              disabled={locked}
            />
            <p className="text-muted-foreground text-xs">
              Doprinosi za socijalno osiguranje vraćeni u {year}. godini:
              uvećavaju dohodak.
            </p>
          </div>
          <div className="grid content-start gap-2">
            <Label htmlFor="gpdg-investment">
              Ulaganje u alternativni investicioni fond
            </Label>
            <AmountInput
              id="gpdg-investment"
              value={draft.investment}
              onChange={(investment) => change({ investment })}
              disabled={locked}
            />
            <p className="text-muted-foreground text-xs">
              Poreski kredit: 50% uplaćenog ulaganja, a najviše 50% poreza.
            </p>
          </div>
        </div>
      </section>

      {result ? (
        <ResultTable
          result={result}
          under40={answer.data.under_40}
          dependents={answer.data.dependents}
          refund={answer.data.contribution_refund}
        />
      ) : (
        <Alert>
          <AlertDescription>
            Unesite prosečnu godišnju zaradu da bi se porez izračunao.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

/** The four key figures of the calculation (the GPDG step and the calculator). */
export function GpdgTiles({ result }: { result: Result }) {
  return (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: "Dohodak", value: result.income },
            {
              label: "Neoporezivi iznos",
              value: result.non_taxable,
              hint: "Tri prosečne godišnje zarade",
            },
            { label: "Poreska osnovica", value: result.base },
            {
              label: "Godišnji porez za plaćanje",
              value: result.due,
              strong: true,
            },
          ].map((t) => (
            <div
              key={t.label}
              className={cn(
                "flex flex-col gap-1 rounded-lg border p-4",
                t.strong ? "border-brand/50 bg-brand/10" : "bg-muted/40",
              )}
            >
              <span className="text-muted-foreground text-xs font-medium">
                {t.label}
              </span>
              <span
                className={cn(
                  "text-2xl font-semibold tabular-nums",
                  t.strong && "text-brand",
                )}
              >
                {formatAmount(t.value)}
              </span>
              <span className="text-muted-foreground h-4 text-xs">
                {t.hint}
              </span>
            </div>
          ))}
        </div>
  );
}

/** The calculation, line by line (čl. 87-89a), ending with the tax to pay. */
export function ResultTable({
  result: r,
  under40,
  dependents,
  refund,
}: {
  result: Result;
  under40: boolean;
  dependents: number;
  refund: number;
}) {
  const rows: {
    label: string;
    value: number;
    note?: string;
    strong?: boolean;
  }[] = [
    { label: "Zbir neto prihoda", value: r.income_net },
    ...(under40
      ? [
          {
            label: "Umanjenje za mlađe od 40 godina",
            value: -r.under_40_reduction,
            note: "Tri prosečne godišnje zarade, najviše do zbira prihoda iz tačaka 1–3 i 6b",
          },
        ]
      : []),
    ...(refund ? [{ label: "Povraćaj doprinosa", value: refund }] : []),
    { label: "Dohodak", value: r.income, strong: true },
    {
      label: "Neoporezivi iznos",
      value: -r.non_taxable,
      note: "Tri prosečne godišnje zarade",
    },
    { label: "Dohodak za oporezivanje", value: r.taxable_income, strong: true },
    {
      label: "Lični odbici",
      value: -r.deductions,
      note: r.deductions_limited
        ? "Ograničeno na 50% dohotka za oporezivanje"
        : `40% prosečne godišnje zarade za obveznika${dependents ? ` + 15% × ${dependents} za izdržavane članove` : ""}`,
    },
    { label: "Poreska osnovica", value: r.base, strong: true },
    {
      label: "Porez 10%",
      value: r.tax_lower,
      note: `Na osnovicu do šest prosečnih godišnjih zarada (${formatAmount(r.bracket)})`,
    },
    {
      label: "Porez 15%",
      value: r.tax_upper,
      note: "Na deo osnovice preko tog iznosa",
    },
    ...(r.credit
      ? [
          {
            label: "Poreski kredit",
            value: -r.credit,
            note: "Ulaganje u alternativni investicioni fond",
          },
        ]
      : []),
  ];
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-semibold">Obračun godišnjeg poreza</h3>
      <div className="overflow-auto rounded-md border">
        <table className="w-full text-sm">
          <tbody className="[&_td]:px-3 [&_td]:py-2">
            {rows.map((line) => (
              <tr
                key={line.label}
                className={cn(
                  "border-b",
                  line.strong && "bg-muted/60 font-semibold",
                )}
              >
                <td>
                  {line.label}
                  {line.note && (
                    <span className="text-muted-foreground block text-xs font-normal">
                      {line.note}
                    </span>
                  )}
                </td>
                <td className="text-end tabular-nums">
                  {formatAmount(line.value || 0)}
                </td>
              </tr>
            ))}
            <tr className="bg-brand/10 text-brand text-base font-bold">
              <td>Godišnji porez za plaćanje</td>
              <td className="text-end tabular-nums">{formatAmount(r.due)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {r.taxable_income === 0 && (
        <p className="text-muted-foreground text-sm">
          Dohodak nije veći od neoporezivog iznosa: godišnji porez na dohodak
          građana se ne plaća.
        </p>
      )}
    </section>
  );
}
