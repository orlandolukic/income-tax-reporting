import { type ReactNode, useEffect, useState } from "react";
import { CloudDownload, Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { TimReport, TimReportParts } from "@/hooks/use-tim-report";
import { cn } from "@/lib/utils";

// What is fetched (user, 2026-12-13): the synthetic report only; analytic cards per konto, on demand.
const PARTS: {
  key: keyof TimReportParts;
  label: string;
  description: string;
}[] = [
  {
    key: "synthetic",
    label: "Sintetika",
    description: "Ceo sintetički izveštaj",
  },
];

/**
 * The PB-1 form stays disabled until the company's state in the business books is fetched from
 * TIM automatizacija (user, 2026-12-12; once per company year, PDP and PPDG-1S alike): the form
 * is shown blurred and inert under a dark backdrop with a popup, centred in the visible part below
 * the report switch (a sticky box as tall as that part, so it stays centred while scrolling).
 * The popup: "Preuzimanje stanja u poslovnim knjigama", the checkboxes Sintetika (default) and
 * Analitika (at least one), the "Preuzmi izveštaj" button; while fetching a spinner and a loading
 * line. The page above (Back, the report switch) stays usable.
 */
export function TimReportGate({
  year,
  tim,
  onFetched,
  children,
}: {
  year: number;
  tim: TimReport;
  onFetched: () => void;
  children: ReactNode;
}) {
  if (tim.fetched) return <>{children}</>;

  return (
    <div className="relative min-h-[calc(100svh-12rem)]">
      {/* The form behind the popup: visible, but nothing in it can be reached or edited. */}
      <div
        inert
        aria-hidden
        className="pointer-events-none blur-[2px] select-none"
      >
        {children}
      </div>
      {/* A dark backdrop over the locked part (user, 2026-12-12: black or darker), as the
          shadcn dialog overlay (bg-black/..., the same in light and dark). */}
      <div className="absolute inset-0 z-40 rounded-lg bg-black/70 px-4">
        {/* Centred (user, 2026-12-12): a box as tall as the visible part below the report switch,
            stuck under the page header while scrolling; the popup in its middle. */}
        <div className="sticky top-16 flex h-[calc(100svh-12rem)] items-center justify-center">
          <TimFetchCard
            year={year}
            tim={tim}
            onFetched={onFetched}
            className="w-full max-w-2xl gap-6 py-8 shadow-2xl"
          />
        </div>
      </div>
    </div>
  );
}

const PART_LABELS: Record<keyof TimReportParts, string> = {
  synthetic: "sintetika",
  analytic: "analitika",
};

/** The re-fetch tooltip: what is fetched again, and what is stored (rows, when, by whom). */
function refetchTitle(tim: TimReport): string {
  const which = PARTS.filter((p) => tim.parts[p.key])
    .map((p) => PART_LABELS[p.key])
    .join(" i ");
  const stored = (tim.state?.fetched_parts ?? []).map((p) => {
    const at = new Date(p.fetched_at).toLocaleString("sr-Latn-RS", {
      dateStyle: "short",
      timeStyle: "short",
    });
    return `${PART_LABELS[p.part]}: ${p.rows} redova, ${at}, ${p.fetched_by}`;
  });
  const firm = tim.state?.tim_company
    ? ` Firma u TIM-u: ${tim.state.tim_company}.`
    : "";
  return (
    `Ponovo preuzmi stanje iz TIM automatizacije (${which}); Klasa 5, Klasa 6 i polja Ostvarenih iznosa sa kontima se ponovo upisuju iz sintetike, ostale ručno unete vrednosti ostaju.${firm}` +
    (stored.length ? ` Preuzeto: ${stored.join("; ")}.` : "")
  );
}

const REPORT_NAMES: Record<string, string> = { preliminary: "preliminarni", final: "konačni" };

/** After a fetch: which reports kept their Klasa 5 / 6 because they are locked (done). A final
 * report that doesn't exist yet is not mentioned. */
function skippedNote(tim: TimReport): string | null {
  const filled = tim.state?.filled ?? [];
  if (!filled.some((f) => f.filled)) return null;
  const locked = filled.filter((f) => !f.filled && !f.reason?.includes("još nije napravljen"));
  if (!locked.length) return null;
  return `Vrednosti iz sintetike nisu upisane u zaključan ${locked.map((f) => REPORT_NAMES[f.report] ?? f.report).join(" i ")} izveštaj.`;
}

/** "Ponovo preuzmi": fetch the TIM report again (the reports chosen last time); Klasa 5 / 6 are
 * written again from the synthetic report (backend), the other values typed by hand are kept. */
export function TimRefetchButton({
  tim,
  onFetched,
}: {
  tim: TimReport;
  onFetched: () => void;
}) {
  if (!tim.fetched) return null;
  return (
    <span className="flex items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        title={refetchTitle(tim)}
        className={cn(
          "border-brand/40 bg-brand/10 text-brand hover:bg-brand/20 hover:text-brand",
        )}
        disabled={tim.fetching}
        onClick={() => void tim.fetchReport().then((ok) => ok && onFetched())}
      >
        <RefreshCw className={cn(tim.fetching && "animate-spin")} />
        {tim.fetching ? "Preuzimanje…" : "Ponovo preuzmi"}
      </Button>
      {tim.error && (
        <span className="text-destructive text-sm">{tim.error}</span>
      )}
      {!tim.error && skippedNote(tim) && (
        <span className="text-muted-foreground text-sm">{skippedNote(tim)}</span>
      )}
    </span>
  );
}

/**
 * Fetching the company year's report from TIM automatizacija (user, 2026-12-12 / 13): the
 * checkboxes Sintetika (default) and Analitika, "Preuzmi izveštaj", a spinner while fetching.
 * Used on the step 1 page "Preuzimanje" (and by the gate).
 */
export function TimFetchCard({
  year,
  tim,
  onFetched,
  className,
}: {
  year: number;
  tim: TimReport;
  onFetched: () => void;
  className?: string;
}) {
  const [parts, setParts] = useState<TimReportParts>(tim.parts);
  useEffect(() => setParts(tim.parts), [tim.parts]);
  const nothingChosen = !parts.synthetic && !parts.analytic;
  const onFetch = async () => {
    if (await tim.fetchReport(parts)) onFetched();
  };
  return (
    <Card
      role="region"
      aria-labelledby="tim-report-title"
      aria-busy={tim.fetching}
      className={className}
    >
      <CardHeader className="gap-4 px-8">
        <div className="bg-brand/10 text-brand flex size-14 items-center justify-center rounded-xl">
          <CloudDownload className="size-7" />
        </div>
        <CardTitle id="tim-report-title" className="text-2xl">
          Preuzimanje stanja u poslovnim knjigama
        </CardTitle>
        <CardDescription className="text-base">
          Pre rada na obrascu preuzmite stanje firme za {year}. godinu iz
          TIM automatizacije. Izaberite koje izveštaje preuzimate; obrazac
          se otključava kada se preuzmu. Iz sintetike se automatski upisuju
          Klasa 5, Klasa 6 i polja Ostvarenih iznosa koja imaju konta; ručno
          unete vrednosti ostalih polja ostaju.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 px-8">
        {tim.loading ? (
          <p
            role="status"
            className="text-muted-foreground flex items-center justify-center gap-2 py-6 text-base"
          >
            <Loader2 className="size-5 animate-spin" /> Provera stanja
            izveštaja…
          </p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {PARTS.map((part) => (
                <Label
                  key={part.key}
                  htmlFor={`tim-${part.key}`}
                  className={cn(
                    "hover:bg-accent/50 flex cursor-pointer items-start gap-3 rounded-lg border p-4",
                    parts[part.key] && "border-brand/50 bg-brand/5",
                    tim.fetching && "pointer-events-none opacity-60",
                  )}
                >
                  <Checkbox
                    id={`tim-${part.key}`}
                    className="mt-0.5"
                    checked={parts[part.key]}
                    disabled={tim.fetching}
                    onCheckedChange={(checked) =>
                      setParts((p) => ({
                        ...p,
                        [part.key]: checked === true,
                      }))
                    }
                  />
                  <span className="grid gap-1">
                    <span className="text-base font-semibold">
                      {part.label}
                    </span>
                    <span className="text-muted-foreground text-sm font-normal">
                      {part.description}
                    </span>
                  </span>
                </Label>
              ))}
            </div>
            {nothingChosen && (
              <p className="text-destructive text-sm">
                Izaberite bar jedan izveštaj.
              </p>
            )}
            {tim.error && (
              <Alert variant="destructive">
                <AlertDescription>{tim.error}</AlertDescription>
              </Alert>
            )}
            <Button
              size="lg"
              className="h-12 w-full text-base"
              disabled={tim.fetching || nothingChosen}
              onClick={() => void onFetch()}
            >
              {tim.fetching ? (
                <Loader2 className="animate-spin" />
              ) : (
                <CloudDownload />
              )}
              {tim.fetching
                ? "Preuzimanje izveštaja…"
                : tim.fetched
                  ? "Preuzmi ponovo"
                  : "Preuzmi izveštaj"}
            </Button>
            {tim.fetching && (
              <p
                role="status"
                className="text-muted-foreground text-center text-sm"
              >
                Izveštaj se preuzima iz TiM ERP-a; ovo može potrajati i
                nekoliko minuta.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
