import { useParams } from "react-router";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  CircleDashed,
  CloudDownload,
  FileSpreadsheet,
  Layers,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { Link } from "react-router";
import { CompanyStepHeader, stepUrl } from "@/components/CompanySteps";
import { Main } from "@/components/layout/Main";
import { MissingAnalytics } from "@/components/MissingAnalytics";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompanyInfo } from "@/hooks/use-company-info";
import { useTimReport } from "@/hooks/use-tim-report";
import { formatAmount } from "@/components/TimAccounts";
import { cn } from "@/lib/utils";

const REPORT_NAMES: Record<string, string> = { preliminary: "Preliminarni", final: "Konačni" };

const when = (at: string) =>
  new Date(at).toLocaleString("sr-Latn-RS", { dateStyle: "short", timeStyle: "short" });

/**
 * Step 1 of a company year (user, 2026-12-13: only the download of the report): fetching the
 * company's books from TIM automatizacija. One centred panel: what is stored (parts, rows, when,
 * by whom, the company in TIM), the parts to fetch, the fetch button with its progress, what the
 * fetch wrote into the form, and the way on to step 2.
 */
export default function CompanyFetchPage() {
  const params = useParams();
  const year = Number(params.year);
  const row = Number(params.row);
  const tim = useTimReport(year, row);
  const { info } = useCompanyInfo(year, row);
  const synthetic = tim.state?.fetched_parts.find((p) => p.part === "synthetic");
  const konta = tim.state?.analytic_konta ?? [];
  const refetched = tim.state?.analytic_refetched ?? [];
  const failed = tim.state?.analytic_failed ?? [];
  const filled = tim.state?.filled ?? [];

  return (
    <Main className="pt-1">
      <CompanyStepHeader year={year} row={row} active="preuzimanje" info={info} fetched={tim.fetched} />

      <div className="mx-auto mt-8 grid w-full max-w-3xl gap-6">
        <div className="flex items-start gap-4">
          <div className="bg-brand text-brand-foreground flex size-14 shrink-0 items-center justify-center rounded-2xl">
            <CloudDownload className="size-7" />
          </div>
          <div className="grid gap-1">
            <h2 className="text-2xl font-bold tracking-tight">Preuzimanje stanja u poslovnim knjigama</h2>
            <p className="text-muted-foreground">
              Stanje firme za {year}. godinu preuzima se iz TIM automatizacije. Posle preuzimanja slede provera salda
              konta i obrazac.
            </p>
          </div>
        </div>

        {!tim.fetching && <MissingAnalytics year={year} row={row} version={synthetic?.fetched_at ?? ""} />}

        <section className="bg-card overflow-hidden rounded-xl border">
          {/* What is stored */}
          <div
            className={cn(
              "flex flex-wrap items-center gap-x-6 gap-y-2 border-b px-6 py-4",
              tim.fetched ? "bg-success/10" : "bg-muted/50",
            )}
          >
            {tim.loading ? (
              <Skeleton className="h-5 w-64" />
            ) : tim.fetched ? (
              <>
                <span className="text-success flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="size-5" />
                  Izveštaj je preuzet
                </span>
                {tim.state?.tim_company && (
                  <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
                    <Building2 className="size-4" />
                    {tim.state.tim_company}
                  </span>
                )}
              </>
            ) : (
              <span className="text-muted-foreground flex items-center gap-2 font-medium">
                <CircleDashed className="size-5" />
                Izveštaj još nije preuzet
              </span>
            )}
          </div>

          <div className="grid gap-6 p-6">
            {/* What is fetched (user, 2026-12-13: the synthetic report only; the analytic card of a
                konto is fetched when the konto is opened, and the konta fetched are fetched again). */}
            <div className="grid gap-3">
              <div className="flex items-start gap-3 rounded-lg border p-4">
                <Layers className="text-brand mt-0.5 size-5" />
                <span className="grid flex-1 gap-1">
                  <span className="text-base font-semibold">Sintetika</span>
                  <span className="text-muted-foreground text-sm">
                    Konta sa zbirovima; iz nje se popunjava obrazac.
                  </span>
                  <span className="text-xs">
                    {synthetic ? (
                      <span className="text-success">
                        Preuzeto {when(synthetic.fetched_at)} · {synthetic.fetched_by} · {synthetic.rows} redova
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Nije preuzeto</span>
                    )}
                  </span>
                </span>
              </div>
              <div className="flex items-start gap-3 rounded-lg border border-dashed p-4">
                <FileSpreadsheet className="text-muted-foreground mt-0.5 size-5" />
                <span className="grid flex-1 gap-1">
                  <span className="text-base font-semibold">Analitičke kartice konta</span>
                  <span className="text-muted-foreground text-sm">
                    Preuzimaju se pojedinačno, klikom na iznos konta u tabeli konta. Već preuzete kartice preuzimaju
                    se ponovo sa izveštajem.
                  </span>
                  <span className="text-xs">
                    {konta.length ? (
                      <span>
                        Preuzete kartice ({konta.length}): <span className="font-medium tabular-nums">{konta.join(", ")}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Nijedna kartica još nije preuzeta.</span>
                    )}
                  </span>
                  {(refetched.length > 0 || failed.length > 0) && (
                    <span className="text-xs">
                      {refetched.length > 0 && <span className="text-success">Ponovo preuzete: {refetched.join(", ")}. </span>}
                      {failed.length > 0 && <span className="text-destructive">Nisu preuzete: {failed.join(", ")}.</span>}
                    </span>
                  )}
                </span>
              </div>
            </div>

            {tim.error && (
              <Alert variant="destructive">
                <AlertDescription>{tim.error}</AlertDescription>
              </Alert>
            )}

            <div className="grid gap-3">
              <Button
                size="lg"
                className="h-12 w-full text-base"
                variant={tim.fetched ? "outline" : "default"}
                disabled={tim.fetching || tim.loading}
                onClick={() => void tim.fetchReport()}
              >
                {tim.fetching ? <Loader2 className="animate-spin" /> : tim.fetched ? <RefreshCw /> : <CloudDownload />}
                {tim.fetching ? "Preuzimanje izveštaja…" : tim.fetched ? "Preuzmi ponovo" : "Preuzmi izveštaj"}
              </Button>
              {tim.fetching && (
                <div role="status" className="grid gap-2">
                  <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                    <div className="bg-brand h-full w-1/3 animate-pulse rounded-full" />
                  </div>
                  <p className="text-muted-foreground text-center text-sm">
                    Izveštaj se preuzima iz TiM ERP-a; ovo može potrajati i nekoliko minuta.
                  </p>
                </div>
              )}
              {tim.fetched && !tim.fetching && (
                <p className="text-muted-foreground text-center text-xs">
                  Ponovno preuzimanje upisuje Klasu 5, Klasu 6 i polja Ostvarenih iznosa koja imaju konta; ručno unete
                  vrednosti ostalih polja ostaju.
                </p>
              )}
            </div>

            {/* What the fetch wrote into the form */}
            {filled.length > 0 && (
              <div className="grid gap-2 rounded-lg border p-4">
                <span className="text-sm font-medium">Upisano u obrazac</span>
                {filled.map((f) => (
                  <div key={f.report} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{REPORT_NAMES[f.report] ?? f.report} izveštaj</span>
                    {f.filled ? (
                      <span className="text-muted-foreground tabular-nums">
                        Klasa 5 <span className="text-destructive">{formatAmount(f.klasa5)}</span> · Klasa 6{" "}
                        <span className="text-success">{formatAmount(f.klasa6)}</span>
                        {f.fields ? ` · ${f.fields} polja` : ""}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{f.reason ?? "Nije upisano."}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-3 border-t px-6 py-4">
            <span className="text-muted-foreground text-sm">Sledeći korak: provera salda konta</span>
            {tim.fetched ? (
              <Button asChild>
                <Link to={stepUrl(year, row, "salda")}>
                  Dalje: Provera salda
                  <ArrowRight />
                </Link>
              </Button>
            ) : (
              <Button disabled>
                Dalje: Provera salda
                <ArrowRight />
              </Button>
            )}
          </div>
        </section>
      </div>
    </Main>
  );
}
