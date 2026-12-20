import { useState, type ReactNode } from "react";
import { ArrowRight, Check, Loader2, Minus } from "lucide-react";
import { Link } from "react-router";
import { companyUrl, stepUrl } from "@/components/CompanySteps";
import { Pb1ActionButtons, SimulationMark } from "@/components/CompanyTable";
import { formatDateTime } from "@/components/Pb1ReportHistory";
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApi, type CompanyStage, type Stage } from "@/hooks/use-stages";
import { companies as companiesText } from "@/lib/plural";
import { cn } from "@/lib/utils";

const EMPTY: Record<Stage, string> = {
  pre: "Sve firme su završile predzaključne radnje.",
  form: "Još nema firmi u ovoj fazi. Firma prelazi ovde kada se završe njene predzaključne radnje.",
  closing: "Još nema firmi u ovoj fazi. Firma prelazi ovde kada se konačni izveštaj označi kao gotov.",
  done: "Još nema firmi sa predatim izveštajem.",
};

/** A step finished or not, as an icon. */
function Mark({ done }: { done: boolean }) {
  return done ? (
    <Check className="text-success mx-auto size-4" aria-label="Da" />
  ) : (
    <Minus className="text-muted-foreground/50 mx-auto size-4" aria-label="Ne" />
  );
}

type Column = { label: string; className?: string; cell: (c: CompanyStage) => ReactNode };

/**
 * The companies of one stage (user, 2026-12-20), with the columns that matter there. Stage 1 has
 * checkboxes: several companies are finished at once.
 */
export function StageTable({
  year,
  stage,
  companies,
  tasksTotal,
  filtered,
  onChanged,
}: {
  year: number;
  stage: Stage;
  companies: CompanyStage[]; // of the stage, after the search and the type filter
  tasksTotal: number;
  filtered: boolean; // a search or the type filter is on
  onChanged: () => Promise<void>;
}) {
  const api = useApi();
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = (to: string, label: string) => (
    <Button variant="outline" size="sm" className="h-6 px-2 text-xs" asChild>
      <Link to={to}>
        {label}
        <ArrowRight />
      </Link>
    </Button>
  );
  const center = "text-center";
  const columns: Record<Stage, Column[]> = {
    pre: [
      {
        label: "Zadaci",
        className: "w-56",
        cell: (c) => (
          <div className="flex items-center gap-2">
            <div className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full" aria-hidden>
              <div
                className="bg-success h-full rounded-full"
                style={{ width: `${tasksTotal ? Math.min(100, (c.tasks_finished / tasksTotal) * 100) : 0}%` }}
              />
            </div>
            <span className="text-xs whitespace-nowrap tabular-nums">
              {c.tasks_finished} od {tasksTotal}
            </span>
          </div>
        ),
      },
      {
        label: "Problemi",
        className: cn(center, "w-24"),
        cell: (c) =>
          c.tasks_problem > 0 ? (
            <span className="text-destructive font-semibold tabular-nums">{c.tasks_problem}</span>
          ) : (
            <Minus className="text-muted-foreground/50 mx-auto size-4" aria-label="Nema" />
          ),
      },
      { label: "Akcije", cell: (c) => open(stepUrl(year, c.row, "predzakljucne"), "Otvori") },
    ],
    form: [
      { label: "Preliminarni", className: center, cell: (c) => <Mark done={c.preliminary_done} /> },
      { label: "GFI", className: center, cell: (c) => <Mark done={c.gfi_done} /> },
      { label: "Konačni napravljen", className: center, cell: (c) => <Mark done={c.final_created} /> },
      {
        label: "Akcije",
        cell: (c) => (
          <div className="flex gap-1">
            <Pb1ActionButtons year={year} row={c.row} />
            {c.simulations.length > 0 && <SimulationMark year={year} row={c.row} reports={c.simulations} />}
            {!c.preliminary_done && open(stepUrl(year, c.row, "predzakljucne"), "Predzaključne")}
          </div>
        ),
      },
    ],
    closing: [
      { label: "Pregled", className: center, cell: (c) => <Mark done={c.overview_done} /> },
      {
        label: "GPDG",
        className: center,
        cell: (c) => (c.type === "PPDG-1S" ? <Mark done={c.gpdg_done} /> : null),
      },
      {
        label: "Ukupna obaveza",
        className: center,
        cell: (c) => (c.type === "PPDG-1S" ? <Mark done={c.tax_total_done} /> : null),
      },
      {
        label: "Akcije",
        cell: (c) => (
          <div className="flex gap-1">
            {open(`/companies/${year}/${c.row}/predaja`, "Nastavi")}
            {open(`/companies/${year}/${c.row}/pb1?report=final`, "Obrazac")}
          </div>
        ),
      },
    ],
    done: [
      { label: "Predato", className: "tabular-nums", cell: (c) => (c.submitted_at ? formatDateTime(c.submitted_at) : "-") },
      { label: "Predao korisnik", cell: (c) => c.submitted_by ?? "-" },
      {
        label: "Akcije",
        cell: (c) => (
          <div className="flex gap-1">
            {open(`/companies/${year}/${c.row}/predaja`, "Otvori")}
            {open(`/companies/${year}/${c.row}/pb1?report=final`, "Obrazac")}
          </div>
        ),
      },
    ],
  };
  const shown: Column[] = [
    { label: "#", className: "text-muted-foreground w-10 text-end text-xs tabular-nums", cell: (c) => c.number },
    {
      label: "Naziv (PIB)",
      cell: (c) => (
        <>
          <Link
            to={companyUrl(year, c.row, stage)}
            className="focus-visible:ring-ring/50 block rounded-sm font-medium break-words underline-offset-4 outline-none hover:underline focus-visible:ring-[3px]"
          >
            {c.name}
          </Link>
          <span className="text-muted-foreground block text-xs tabular-nums">{c.pib ? `(${c.pib})` : "-"}</span>
        </>
      ),
    },
    { label: "Referent", cell: (c) => c.referent ?? "-" },
    { label: "Kancelarija", cell: (c) => c.office ?? "-" },
    { label: "Tip", cell: (c) => c.type },
    ...columns[stage],
  ];

  // Only companies in sight are finished: what a search hides is not chosen.
  const picked = companies.filter((c) => chosen.has(c.row));
  const unfinished = picked.filter((c) => c.tasks_finished + c.tasks_problem < tasksTotal);
  const problems = picked.filter((c) => c.tasks_problem > 0);
  const toggle = (rows: number[], on: boolean) =>
    setChosen((now) => {
      const next = new Set(now);
      rows.forEach((r) => (on ? next.add(r) : next.delete(r)));
      return next;
    });
  const finish = async () => {
    setAsking(false);
    setBusy(true);
    setError(null);
    try {
      await api(`/api/reporting-years/${year}/stages/preclosing-done`, "POST", { rows: picked.map((c) => c.row) });
      setChosen(new Set());
    } catch (err) {
      setError((err as Error).message);
    }
    await onChanged();
    setBusy(false);
  };

  return (
    <div className="grid gap-2">
      {stage === "pre" && (picked.length > 0 || error) && (
        <div className="border-brand/40 bg-brand/5 flex flex-wrap items-center gap-3 rounded-md border px-3 py-1.5 text-sm">
          <span className="font-medium">Izabrano: {companiesText(picked.length)}</span>
          <Button size="sm" className="h-7" disabled={busy || picked.length === 0} onClick={() => setAsking(true)}>
            {busy ? <Loader2 className="animate-spin" /> : <Check />}
            Završi predzaključne radnje
          </Button>
          <Button variant="ghost" size="sm" className="h-7" disabled={busy} onClick={() => setChosen(new Set())}>
            Poništi izbor
          </Button>
          {error && <span className="text-destructive">{error}</span>}
        </div>
      )}
      <div data-scroll="companies" className="max-h-[calc(100svh-8.25rem)] overflow-auto rounded-md border">
        <table className="w-full caption-bottom text-sm">
          <TableHeader className="bg-muted sticky top-0 z-20 shadow-[inset_0_-1px_0_var(--border)]">
            <TableRow className="hover:bg-transparent">
              {stage === "pre" && (
                <TableHead className="w-9 px-2">
                  <Checkbox
                    aria-label="Izaberi sve firme"
                    disabled={busy || companies.length === 0}
                    checked={
                      picked.length === 0 ? false : picked.length === companies.length ? true : "indeterminate"
                    }
                    onCheckedChange={() =>
                      toggle(
                        companies.map((c) => c.row),
                        picked.length < companies.length,
                      )
                    }
                  />
                </TableHead>
              )}
              {shown.map((col) => (
                <TableHead key={col.label} className={cn("h-9 border-r px-2 last:border-r-0", col.className)}>
                  {col.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {companies.map((c) => (
              <TableRow key={c.row} className={cn(chosen.has(c.row) && "bg-brand/5")}>
                {stage === "pre" && (
                  <TableCell className="px-2 py-1">
                    <Checkbox
                      aria-label={`Izaberi firmu ${c.name}`}
                      disabled={busy}
                      checked={chosen.has(c.row)}
                      onCheckedChange={(v) => toggle([c.row], v === true)}
                    />
                  </TableCell>
                )}
                {shown.map((col) => (
                  <TableCell key={col.label} className={cn("border-r px-2 py-1 whitespace-normal last:border-r-0", col.className)}>
                    {col.cell(c)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
            {companies.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={shown.length + 1} className="text-muted-foreground py-8 text-center whitespace-normal">
                  {filtered ? "Nijedna firma ne odgovara pretrazi." : EMPTY[stage]}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </table>
      </div>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Završiti predzaključne radnje?</AlertDialogTitle>
            <AlertDialogDescription>
              Izabrano: {companiesText(picked.length)}. Prelaze u fazu PB-1 / PPDG-1S i njihovi obrasci mogu da se
              popunjavaju.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {(unfinished.length > 0 || problems.length > 0) && (
            <div className="grid gap-1 text-sm">
              {problems.length > 0 && (
                <p className="text-destructive">
                  Sa problemima ({problems.length}): {problems.slice(0, 5).map((c) => c.name).join(", ")}
                  {problems.length > 5 && "…"}
                </p>
              )}
              {unfinished.length > 0 && (
                <p>
                  Sa otvorenim zadacima ({unfinished.length}): {unfinished.slice(0, 5).map((c) => c.name).join(", ")}
                  {unfinished.length > 5 && "…"}
                </p>
              )}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Otkaži</AlertDialogCancel>
            <AlertDialogAction onClick={() => void finish()}>Završi</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
