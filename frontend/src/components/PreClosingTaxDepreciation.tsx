import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Equal, Loader2, Plus, Printer, RefreshCw, TriangleAlert } from "lucide-react";
import { TaxAssetSheet, type TaxAssetTarget } from "@/components/TaxAssetSheet";
import { formatDateTime } from "@/components/Pb1ReportHistory";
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { FixedAsset } from "@/hooks/use-tim-assets";
import {
  taxFormUrl,
  useTaxDepreciation,
  type TaxDepreciation,
  type TaxForm,
  type TaxGroupOneAsset,
  type TaxNewAsset,
} from "@/hooks/use-tax-depreciation";
import { cn } from "@/lib/utils";

const border = "border-r last:border-r-0";
const amount = cn(border, "text-end tabular-nums");
const FORMS: { form: TaxForm; description: string }[] = [
  { form: "OA", description: "Grupe II do V" },
  { form: "OA-1", description: "I grupa, nekretnine" },
  { form: "POA", description: "Sredstva stečena od 2019." },
];
// The column each form contributes to the recognized total.
const accent = "bg-brand/5 font-semibold";
// Amount columns of the per-asset tables: fixed, room for 9.999.999,99; the name takes the rest (user, 2026-12-20).
const AMOUNT = "w-[7rem]";

/**
 * Predzaključne radnje › Osnovna sredstva › Poreska amortizacija (user, 2026-12-20), after TiM ERP's
 * "Obračuni poreske amortizacije": group I (form OA-1), groups II to V (OA) and the assets acquired from
 * 2019 on (POA), each in a table of its own, the total recognized for tax (OA-1 + OA + POA) on top, and
 * the three forms as PDF files (app/tax_forms_pdf.py), each opened in a new tab. Assets whose book
 * depreciation is larger than the tax one are marked; "Zaključak" compares the two as a whole.
 */
export function PreClosingTaxDepreciation({
  year,
  row,
  onRead,
  onOpenAsset,
  assets,
}: {
  year: number;
  row: number;
  onRead: () => void;
  assets: FixedAsset[]; // the fixed assets register, for the side panel
  onOpenAsset: (sifra: string) => void; // shows it in Pregled sredstava
}) {
  const { data, error, busy, refresh, make } = useTaxDepreciation(year, row);
  const [asking, setAsking] = useState(false);
  const [onlyHigher, setOnlyHigher] = useState(false);
  // The asset whose name was clicked: its side panel with all its data (user, 2026-12-20).
  const [shown, setShown] = useState<TaxAssetTarget | null>(null);
  const registerAsset = (code: string | null) => (code ? (assets.find((a) => a.sifra.trim() === code) ?? null) : null);
  // The task "Obračunati poresku amortizaciju" follows what was read.
  const readAt = data?.fetched_at;
  const told = useRef(onRead);
  useEffect(() => {
    told.current = onRead;
  }, [onRead]);
  useEffect(() => {
    if (readAt) told.current();
  }, [readAt]);

  const problem = error && (
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );
  if (!data)
    return (
      problem || (
        <p className="text-muted-foreground flex items-center gap-2 py-6">
          <Loader2 className="size-4 animate-spin" />
          Učitavanje poreske amortizacije…
        </p>
      )
    );
  const { book } = data;
  const bookReady = book.until !== null && book.until >= `${year}-12-31` && book.unbooked === 0;
  const refreshButton = (
    <Button variant="outline" onClick={() => void refresh()} disabled={busy !== null}>
      {busy === "refresh" ? <Loader2 className="animate-spin" /> : <RefreshCw />}
      Osveži iz TiM ERP-a
    </Button>
  );
  if (!data.made || !data.totals)
    return (
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold">Poreska amortizacija za {year}. godinu</h3>
          {refreshButton}
        </div>
        {problem}
        <div className="bg-card grid justify-items-center gap-4 rounded-lg border px-4 py-10 text-center">
          <p className="text-muted-foreground">
            {data.stored ? `U TiM ERP-u nema obračuna poreske amortizacije za ${year}. godinu.` : "Obračun još nije preuzet iz TiM ERP-a."}
          </p>
          {data.stored && (
            <Button onClick={() => setAsking(true)} disabled={busy !== null}>
              {busy === "make" ? <Loader2 className="animate-spin" /> : <Plus />}
              Napravi obračun poreske amortizacije
            </Button>
          )}
        </div>
        <AlertDialog open={asking} onOpenChange={setAsking}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Napraviti obračun poreske amortizacije za {year}. godinu?</AlertDialogTitle>
              <AlertDialogDescription>
                Obračun se pravi u TiM ERP-u na osnovu knjigovodstvene amortizacije. Da bi se ponovo napravio, postojeći
                mora najpre da se obriše u TiM ERP-u.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {!bookReady && (
              <Alert variant="destructive">
                <AlertDescription>
                  Knjigovodstvena amortizacija nije obračunata i proknjižena do kraja godine. Najpre završite nju.
                </AlertDescription>
              </Alert>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel>Otkaži</AlertDialogCancel>
              <AlertDialogAction onClick={() => void make()}>Napravi obračun</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    );
  const { totals, sums } = data;
  const higher = data.new_assets.filter((r) => r.not_recognized > 0);
  const shownAssets = onlyHigher && higher.length > 0 ? higher : data.new_assets;

  return (
    <div className="grid gap-4">
      {problem}
      {data.warnings.map((w) => (
        <Alert key={w} variant="destructive">
          <AlertDescription>{w}</AlertDescription>
        </Alert>
      ))}
      {data.outdated.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>
            Knjigovodstvena amortizacija je promenjena posle ovog obračuna. Obrišite ga u TiM ERP-u i napravite ponovo.
            Sredstva: {data.outdated.map((o) => o.name).join("; ")}.
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <h3 className="text-lg font-semibold">Poreska amortizacija za {year}. godinu</h3>
          {data.fetched_at && (
            <p className="text-muted-foreground text-xs">
              Pročitano {formatDateTime(data.fetched_at)} · {data.fetched_by}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
        {refreshButton}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              className="border-chart-1/40 bg-chart-1/10 text-chart-1 hover:bg-chart-1/20 hover:text-chart-1"
            >
              <Printer />
              Štampaj PDF
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {FORMS.map(({ form, description }) => (
              <DropdownMenuItem key={form} asChild>
                <a href={taxFormUrl(year, row, form)} target="_blank" rel="noreferrer" className="grid gap-0">
                  <span className="font-medium">Obrazac {form}</span>
                  <span className="text-muted-foreground text-xs">{description}</span>
                </a>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        </div>
      </div>

      {/* OA-1 + OA + POA = the total recognized for tax. */}
      <dl className="grid items-center gap-2 lg:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1.3fr]">
        <Figure form="OA-1" label="I grupa" value={totals.oa1} />
        <Plus className="text-muted-foreground mx-auto size-4" />
        <Figure form="OA" label="Grupe II do V" value={totals.oa} />
        <Plus className="text-muted-foreground mx-auto size-4" />
        <Figure form="POA" label="Sredstva stečena od 2019." value={totals.poa} />
        <Equal className="text-muted-foreground mx-auto size-4" />
        <div className="border-brand bg-brand/10 rounded-lg border-2 px-4 py-3">
          <dt className="text-sm font-medium">Ukupno priznata poreska amortizacija</dt>
          <dd className="text-brand mt-1 text-2xl font-bold tabular-nums">{formatAmount(totals.total)}</dd>
        </div>
      </dl>

      <Conclusion data={data} />
      <TaxAssetSheet year={year} target={shown} onClose={() => setShown(null)} onOpenAsset={onOpenAsset} />

      <FormTable form="OA-1" title="I amortizaciona grupa, nekretnine" minWidth="min-w-[76rem]">
        <TableHeader className="bg-muted sticky top-0 z-10">
          <TableRow>
            <TableHead className={cn(border, "w-10 text-center")}>#</TableHead>
            <TableHead className={cn(border, "w-20")}>Šifra</TableHead>
            <TableHead className={border}>Naziv</TableHead>
            <Head width={AMOUNT}>Nabavna vrednost</Head>
            <Head width={AMOUNT}>Ispravka na početku</Head>
            <Head width={AMOUNT}>Neotpisana na početku</Head>
            <Head width="w-[4.5rem]">Meseci</Head>
            <Head width="w-[4.5rem]">Stopa %</Head>
            <Head width={AMOUNT} strong>Amortizacija</Head>
            <Head width={AMOUNT}>Ispravka na kraju</Head>
            <Head width={AMOUNT}>Neotpisana na kraju</Head>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.group_one.map((r, i) => (
            <TableRow key={i}>
              <TableCell className={cn(border, "text-muted-foreground text-center tabular-nums")}>{i + 1}</TableCell>
              <CodeCell asset={r} register={data.has_register} onOpen={onOpenAsset} />
              <NameCell name={r.name} onOpen={() => setShown(groupOneTarget(r, registerAsset(r.code)))} />
              <Amount value={r.purchase} />
              <Amount value={r.correction_start} />
              <Amount value={r.net_start} />
              <TableCell className={amount}>{r.months}</TableCell>
              <Amount value={r.rate} />
              <Amount value={r.depreciation} strong />
              <Amount value={r.correction_end} />
              <Amount value={r.net_end} />
            </TableRow>
          ))}
          {data.group_one.length === 0 && <Empty columns={11}>Nema sredstava I amortizacione grupe.</Empty>}
        </TableBody>
        <TableFooter className="bg-muted sticky bottom-0">
          <TableRow>
            <TableCell colSpan={3} className={cn(border, "font-semibold")}>Ukupno ({data.group_one.length})</TableCell>
            <Amount value={sums.group_one.purchase} />
            <Amount value={sums.group_one.correction_start} />
            <Amount value={sums.group_one.net_start} />
            <TableCell className={border} />
            <TableCell className={border} />
            <Amount value={totals.oa1} strong />
            <Amount value={sums.group_one.correction_end} />
            <Amount value={sums.group_one.net_end} />
          </TableRow>
        </TableFooter>
      </FormTable>

      <FormTable form="OA" title="Amortizacione grupe II do V" minWidth="min-w-[56rem]">
        <TableHeader className="bg-muted sticky top-0 z-10">
          <TableRow>
            <TableHead className={cn(border, "w-[10%] text-center")}>Grupa</TableHead>
            <Head>Početni saldo</Head>
            <Head>Pribavljena sredstva</Head>
            <Head>Otuđena sredstva</Head>
            <Head>Neotpisana vrednost</Head>
            <Head width="w-[8%]">Stopa %</Head>
            <Head strong>Amortizacija</Head>
            <Head>Neotpisana na kraju</Head>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.groups.map((r) => (
            <TableRow key={r.group}>
              <TableCell className={cn(border, "text-center font-medium")}>{r.group}</TableCell>
              <Amount value={r.opening} />
              <Amount value={r.acquired} />
              <Amount value={r.disposed} />
              <Amount value={r.net} />
              <Amount value={r.rate} />
              <Amount value={r.depreciation} strong />
              <Amount value={r.net_end} />
            </TableRow>
          ))}
        </TableBody>
        <TableFooter className="bg-muted sticky bottom-0">
          <TableRow>
            <TableCell className={cn(border, "text-center font-semibold")}>Ukupno</TableCell>
            <Amount value={sums.groups.opening} />
            <Amount value={sums.groups.acquired} />
            <Amount value={sums.groups.disposed} />
            <Amount value={sums.groups.net} />
            <TableCell className={border} />
            <Amount value={totals.oa} strong />
            <Amount value={sums.groups.net_end} />
          </TableRow>
        </TableFooter>
      </FormTable>

      <FormTable form="POA" title="Sredstva stečena od 1. januara 2019."
        minWidth="min-w-[88rem]"
        action={
          higher.length > 0 && (
            <button
              type="button"
              aria-pressed={onlyHigher}
              onClick={() => setOnlyHigher((v) => !v)}
              className={cn(
                "border-destructive/40 text-destructive flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm font-medium",
                onlyHigher ? "bg-destructive/20" : "bg-destructive/5 hover:bg-destructive/10",
              )}
            >
              <TriangleAlert className="size-4" />
              Knjigovodstvena veća od poreske: {higher.length}
            </button>
          )
        }
      >
        <TableHeader className="bg-muted sticky top-0 z-10">
          <TableRow>
            <TableHead className={cn(border, "w-10 text-center")}>#</TableHead>
            <TableHead className={cn(border, "w-20")}>Šifra</TableHead>
            <TableHead className={border}>Naziv</TableHead>
            <Head width={AMOUNT}>Nabavna na kraju</Head>
            <Head width="w-14">Dana</Head>
            <Head width="w-[4.5rem]">Stopa %</Head>
            <Head width={AMOUNT}>Poreska amortizacija</Head>
            <Head width={AMOUNT}>Knjigovodstvena amortizacija</Head>
            <Head width={AMOUNT} strong>Priznato</Head>
            <Head width={AMOUNT}>Nepriznato</Head>
            <Head width={AMOUNT}>Priznato ukupno</Head>
            <Head width={AMOUNT}>Neotpisana na kraju</Head>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shownAssets.map((r, i) => (
            <TableRow
              key={i}
              className={cn(r.not_recognized > 0 && "bg-destructive/10 hover:bg-destructive/15")}
            >
              <TableCell className={cn(border, "text-muted-foreground text-center tabular-nums")}>{i + 1}</TableCell>
              <CodeCell asset={r} register={data.has_register} onOpen={onOpenAsset} />
              <NameCell name={r.name} onOpen={() => setShown(newAssetTarget(r, registerAsset(r.code)))} />
              <Amount value={r.purchase} />
              <TableCell className={amount}>{r.days}</TableCell>
              <Amount value={r.rate} />
              <Amount value={r.tax} />
              <Amount value={r.book} />
              <Amount value={r.recognized} strong />
              <NotRecognized value={r.not_recognized} />
              <Amount value={r.recognized_total} />
              <Amount value={r.net_end} />
            </TableRow>
          ))}
          {data.new_assets.length === 0 && <Empty columns={12}>Nema sredstava stečenih od 1. januara 2019.</Empty>}
        </TableBody>
        <TableFooter className="bg-muted sticky bottom-0">
          <TableRow>
            <TableCell colSpan={3} className={cn(border, "font-semibold")}>Ukupno ({data.new_assets.length})</TableCell>
            <Amount value={sums.new_assets.purchase} />
            <TableCell className={border} />
            <TableCell className={border} />
            <Amount value={sums.new_assets.tax} />
            <Amount value={sums.new_assets.book} />
            <Amount value={totals.poa_assets} strong />
            <NotRecognized value={sums.new_assets.not_recognized ?? 0} />
            <Amount value={sums.new_assets.recognized_total} />
            <Amount value={sums.new_assets.net_end} />
          </TableRow>
          {/* Line 2 of POA: only when there is one, then it is part of the total above. */}
          {data.net_difference !== 0 && (
            <TableRow>
              <TableCell colSpan={7} className={cn(border, "whitespace-normal")}>
                Razlika neotpisane poreske i računovodstvene vrednosti (član 3. stav 7.)
              </TableCell>
              <Amount value={data.net_difference} strong />
              <TableCell colSpan={3} />
            </TableRow>
          )}
        </TableFooter>
      </FormTable>
    </div>
  );
}

/** The asset's name: a click opens its side panel with all its data (user, 2026-12-20). */
function NameCell({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <TableCell className={cn(border, "font-medium break-words whitespace-normal")}>
      <button
        type="button"
        title="Prikaži sve podatke o sredstvu"
        onClick={onOpen}
        className="hover:text-brand cursor-pointer text-start underline-offset-2 hover:underline"
      >
        {name}
      </button>
    </TableCell>
  );
}

const groupOneTarget = (r: TaxGroupOneAsset, asset: FixedAsset | null): TaxAssetTarget => ({
  form: "OA-1", name: r.name, code: r.code, candidates: r.candidates, asset: asset as Record<string, unknown> | null,
  lines: [
    { label: "Nabavna vrednost", value: r.purchase },
    { label: "Ispravka na početku", value: r.correction_start },
    { label: "Neotpisana na početku", value: r.net_start },
    { label: "Meseci", value: r.months, kind: "number" },
    { label: "Stopa", value: r.rate, kind: "rate" },
    { label: "Amortizacija", value: r.depreciation, strong: true },
    { label: "Ispravka na kraju", value: r.correction_end },
    { label: "Neotpisana na kraju", value: r.net_end },
  ],
});

const newAssetTarget = (r: TaxNewAsset, asset: FixedAsset | null): TaxAssetTarget => ({
  form: "POA", name: r.name, code: r.code, candidates: r.candidates, asset: asset as Record<string, unknown> | null,
  lines: [
    { label: "Nabavna na kraju", value: r.purchase },
    { label: "Dana", value: r.days, kind: "number" },
    { label: "Stopa", value: r.rate, kind: "rate" },
    { label: "Poreska amortizacija", value: r.tax },
    { label: "Knjigovodstvena amortizacija", value: r.book },
    { label: "Priznato", value: r.recognized, strong: true },
    { label: "Nepriznato", value: r.not_recognized },
    { label: "Priznato ukupno", value: r.recognized_total },
    { label: "Neotpisana na kraju", value: r.net_end },
  ],
});

/** The asset's code in the register; TiM ERP's tax tables give only the name, so the name links them. */
function CodeCell({
  asset,
  register,
  onOpen,
}: {
  asset: { code: string | null; candidates: string[] };
  register: boolean;
  onOpen: (sifra: string) => void;
}) {
  const cell = cn(border, "break-words whitespace-normal tabular-nums");
  const code = asset.code;
  if (code)
    return (
      <TableCell className={cell}>
        <button
          type="button"
          title="Prikaži u pregledu sredstava"
          onClick={() => onOpen(code)}
          className="text-brand cursor-pointer text-start underline-offset-2 hover:underline"
        >
          {code}
        </button>
      </TableCell>
    );
  const why = !register
    ? "Pregled sredstava još nije preuzet."
    : asset.candidates.length > 1
      ? `Naziv odgovara sredstvima ${asset.candidates.join(", ")}; nije jasno koje je.`
      : "U pregledu sredstava nema sredstva sa ovim nazivom.";
  return (
    <TableCell className={cn(cell, register && "text-destructive")} title={why}>
      {register && asset.candidates.length > 1 ? `? (${asset.candidates.join(", ")})` : "-"}
    </TableCell>
  );
}

function Figure({ form, label, value }: { form: TaxForm; label: string; value: number }) {
  return (
    <div className="bg-card rounded-lg border px-4 py-3">
      <dt className="text-sm">
        <span className="font-semibold">{form}</span>
        <span className="text-muted-foreground"> · {label}</span>
      </dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{formatAmount(value)}</dd>
    </div>
  );
}

function FormTable({ form, title, minWidth, action, children }: { form: TaxForm; title: string; minWidth: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="bg-card overflow-hidden rounded-lg border">
      <div className="bg-muted/50 flex items-center gap-3 border-b px-4 py-2.5">
        <Badge className="bg-brand text-brand-foreground">{form}</Badge>
        <h4 className="font-semibold">{title}</h4>
        <div className="ms-auto">{action}</div>
      </div>
      <div data-scroll={`tax-${form}`} className="max-h-[36rem] overflow-auto">
        <table className={cn("w-full table-fixed caption-bottom text-sm", minWidth)}>{children}</table>
      </div>
    </section>
  );
}

function Head({ children, width, strong }: { children: string; width?: string; strong?: boolean }) {
  return (
    <TableHead className={cn(border, "py-2 text-end whitespace-normal", width ?? "w-[10%]", strong && "text-brand bg-brand/10")}>
      {children}
    </TableHead>
  );
}

function Amount({ value, strong }: { value: number | null; strong?: boolean }) {
  return <TableCell className={cn(amount, strong && accent)}>{value === null ? "-" : formatAmount(value)}</TableCell>;
}

function Empty({ columns, children }: { columns: number; children: string }) {
  return (
    <TableRow>
      <TableCell colSpan={columns} className="text-muted-foreground py-6 text-center">
        {children}
      </TableCell>
    </TableRow>
  );
}

/** The part of the book depreciation that is not recognized for tax (the book one is larger). */
function NotRecognized({ value }: { value: number }) {
  return (
    <TableCell className={cn(amount, value > 0 && "text-destructive font-semibold")}>{formatAmount(value)}</TableCell>
  );
}

const ROWS = { old: "Grupe I do V", new: "Sredstva stečena od 2019.", total: "Ukupno" };

/** The end of the depreciation (user, 2026-12-20): book against recognized, and what it does to the tax base. */
function Conclusion({ data }: { data: TaxDepreciation }) {
  const total = data.comparison.find((c) => c.key === "total");
  if (!total) return null;
  const raises = total.difference > 0;
  const ready = data.book.unbooked === 0 && data.outdated.length === 0;
  return (
    <section className="bg-card overflow-hidden rounded-lg border">
      <div className="bg-muted/50 flex flex-wrap items-center gap-3 border-b px-4 py-2.5">
        <h4 className="font-semibold">Zaključak amortizacije</h4>
        {!ready && <Badge variant="destructive">Nije konačno</Badge>}
        <span className={cn("ms-auto text-sm font-semibold", raises ? "text-destructive" : "text-success")}>
          {total.difference === 0
            ? "Poreska osnovica se ne menja"
            : `Poreska osnovica se ${raises ? "povećava" : "smanjuje"} za ${formatAmount(Math.abs(total.difference))}`}
        </span>
      </div>
      <div className="overflow-auto">
        <table className="w-full min-w-[44rem] table-fixed text-sm">
          <TableHeader className="bg-muted">
            <TableRow>
              <TableHead className={border} />
              <Head width="w-[20%]">{`Knjigovodstvena (red ${data.book_line})`}</Head>
              <Head width="w-[18%]">Poreska</Head>
              <Head width="w-[20%]" strong>{`Poreski priznata (red ${data.book_line + 1})`}</Head>
              <Head width="w-[18%]">Razlika</Head>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.comparison.map((c) => (
              <TableRow key={c.key} className={cn(c.key === "total" && "bg-muted font-semibold")}>
                <TableCell className={cn(border, "font-medium")}>{ROWS[c.key]}</TableCell>
                <Amount value={c.book} />
                <Amount value={c.tax} />
                <Amount value={c.recognized} strong />
                <TableCell className={cn(amount, c.difference > 0 && "bg-destructive/10 text-destructive font-semibold")}>
                  {formatAmount(c.difference)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </table>
      </div>
    </section>
  );
}
