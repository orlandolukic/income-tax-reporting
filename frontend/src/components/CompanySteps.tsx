import { ArrowRight, Check, ClipboardCheck, CloudDownload, FileText, Scale } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { BackButton } from "@/components/BackButton";
import { Button } from "@/components/ui/button";
import type { CompanyInfo } from "@/hooks/use-company-info";
import type { Stage } from "@/hooks/use-stages";
import { cn } from "@/lib/utils";

/**
 * The work steps of a company year (user, 2026-12-13; step 1 added 2026-12-19): 1. "Predzaključne
 * radnje" (work in TiM ERP before the report, e.g. the booked depreciation; always open),
 * 2. "Preuzimanje" (fetching the report from TIM automatizacija, with the specification of the
 * konta), 3. "Provera salda" (a last look at the konto balances; amounts can be taken into the
 * simulation), 4. the PB-1 / PPDG-1S form. Each step is a page; this bar links them.
 */
export type CompanyStep = "predzakljucne" | "preuzimanje" | "salda" | "obrazac";

export function stepUrl(year: number, row: number, step: CompanyStep): string {
  if (step === "predzakljucne") return `/companies/${year}/${row}/predzakljucne`;
  if (step === "preuzimanje") return `/companies/${year}/${row}/preuzimanje`;
  if (step === "salda") return `/companies/${year}/${row}/salda`;
  return `/companies/${year}/${row}/pb1`;
}

/** Where a click on a company's name leads (user, 2026-12-20): the page of the stage it is in. */
export function companyUrl(year: number, row: number, stage: Stage): string {
  if (stage === "pre") return stepUrl(year, row, "predzakljucne");
  if (stage === "form") return stepUrl(year, row, "obrazac");
  return `/companies/${year}/${row}/predaja`;
}

export function CompanySteps({
  year,
  row,
  active,
  formLabel,
  fetched,
  preClosed,
  onLeave,
  className,
}: {
  year: number;
  row: number;
  active: CompanyStep;
  formLabel: string; // "PB-1" / "PPDG-1S"
  fetched: boolean; // the report is fetched: Provera salda and the form can be opened
  preClosed: boolean; // Predzaključne radnje are finished (user, 2026-12-20): only then step 1 has its check
  // Leaving the page (the form saves first): the link's target; default plain navigation.
  onLeave?: (to: string) => void;
  className?: string;
}) {
  const steps: { key: CompanyStep; label: string; icon: typeof Scale }[] = [
    { key: "predzakljucne", label: "Predzaključne radnje", icon: ClipboardCheck },
    { key: "preuzimanje", label: "Preuzimanje", icon: CloudDownload },
    { key: "salda", label: "Provera salda", icon: Scale },
    { key: "obrazac", label: formLabel, icon: FileText },
  ];
  const index = steps.findIndex((s) => s.key === active);
  return (
    <nav aria-label="Koraci rada" className={cn("flex items-center gap-1", className)}>
      {steps.map((step, i) => {
        const to = stepUrl(year, row, step.key);
        const current = step.key === active;
        const disabled = !fetched && step.key !== "preuzimanje" && step.key !== "predzakljucne";
        const Icon = (i === 0 ? preClosed && !current : i < index) ? Check : step.icon;
        const content = (
          <>
            <span
              className={cn(
                "flex size-5 items-center justify-center rounded-full text-[11px] font-semibold",
                current ? "bg-brand text-brand-foreground" : "bg-muted text-muted-foreground",
              )}
            >
              {i + 1}
            </span>
            <Icon className="size-3.5" />
            {step.label}
          </>
        );
        return (
          <span key={step.key} className="flex items-center gap-1">
            {i > 0 && <span className="bg-border h-px w-3" aria-hidden />}
            {disabled || current ? (
              <span
                aria-current={current ? "step" : undefined}
                aria-disabled={disabled || undefined}
                title={disabled ? "Prvo preuzmite izveštaj iz TIM automatizacije." : undefined}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-medium",
                  current && "border-brand/50 bg-brand/10 text-brand",
                  disabled && "text-muted-foreground cursor-not-allowed opacity-60",
                )}
              >
                {content}
              </span>
            ) : (
              <Link
                to={to}
                onClick={(e) => {
                  if (!onLeave) return;
                  e.preventDefault();
                  onLeave(to);
                }}
                className="hover:bg-accent flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-medium"
              >
                {content}
              </Link>
            )}
          </span>
        );
      })}
    </nav>
  );
}

/** The header of the step pages before the form: Back, the company, its type, the steps. */
export function CompanyStepHeader({
  year,
  row,
  active,
  info,
  fetched,
  children,
}: {
  year: number;
  row: number;
  active: CompanyStep;
  info: CompanyInfo | null;
  fetched: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        <BackButton />
        <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
          {info?.name ?? "Firma"}
          <YearBadge year={year} />
        </h1>
        <p className="text-muted-foreground text-sm">
          {info?.form_label ?? "PB-1"}
          {info?.pib && ` · PIB ${info.pib}`}
        </p>
        {children}
      </div>
      <CompanySteps year={year} row={row} active={active} formLabel={info?.form_label ?? "PB-1"} fetched={fetched} preClosed={info?.preclosing_done ?? false} />
    </div>
  );
}

/** "Dalje": the next step, at the end of a step page. */
export function NextStepButton({ to, label, disabled }: { to: string; label: string; disabled?: boolean }) {
  if (disabled)
    return (
      <Button disabled>
        {label}
        <ArrowRight />
      </Button>
    );
  return (
    <Button asChild>
      <Link to={to}>
        {label}
        <ArrowRight />
      </Link>
    </Button>
  );
}

/** The year right after the company's name, emphasized (user, 2026-12-14). */
export function YearBadge({ year }: { year: number }) {
  return (
    <span className="border-brand/40 bg-brand/10 text-brand rounded-md border px-2 py-0.5 text-base font-semibold tabular-nums">
      {year}
    </span>
  );
}
