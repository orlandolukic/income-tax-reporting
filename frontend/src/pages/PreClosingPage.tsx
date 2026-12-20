import { useCallback, useRef, useState } from "react";
import { useParams } from "react-router";
import { ClipboardCheck, List, ListChecks, Loader2, Package, Percent, TrendingDown } from "lucide-react";
import { CompanyStepHeader, NextStepButton, stepUrl } from "@/components/CompanySteps";
import { Main } from "@/components/layout/Main";
import { MissingAnalytics } from "@/components/MissingAnalytics";
import { PreClosingAssets } from "@/components/PreClosingAssets";
import { PreClosingDepreciation } from "@/components/PreClosingDepreciation";
import { PreClosingTaxDepreciation } from "@/components/PreClosingTaxDepreciation";
import { FinishPreClosing, PreClosingTasks } from "@/components/PreClosingTasks";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCompanyInfo } from "@/hooks/use-company-info";
import { OPEN_TASK, useCompanyTasks } from "@/hooks/use-stages";
import { useTimAssets } from "@/hooks/use-tim-assets";
import { useTimReport } from "@/hooks/use-tim-report";
import { useViewParams } from "@/lib/view-state";

/**
 * Step 1 of a company year (user, 2026-12-19): "Predzaključne radnje", the work done in TiM ERP
 * before the synthetic report is fetched. One tab per action; the first is the booked depreciation
 * (Knjigovodstvena amortizacija). Further actions are added as tabs here when the user defines them.
 * The first tab is the checklist "Zadaci", and the stage is finished at the bottom (user, 2026-12-20).
 */
export default function PreClosingPage() {
  const { year, row } = useParams();
  // A page of its own per company: what is still being read for one never lands on another.
  return <PreClosing key={`${year}/${row}`} year={Number(year)} row={Number(row)} />;
}

/**
 * Reads the fixed assets, then the synthetic report (the backend reads the cards of the konta fetched
 * before again with it) from TiM ERP: on "Preuzmi ponovo" and after a depreciation calculation is
 * booked (user, 2026-12-20). Asked for while it runs, it runs once more afterwards.
 */
function useRefreshAll(readAssets: () => Promise<void>, readReport: () => Promise<boolean>) {
  const [step, setStep] = useState<"assets" | "report" | null>(null);
  const queue = useRef({ running: false, again: false });
  const refresh = useCallback(async () => {
    const q = queue.current;
    q.again = true;
    if (q.running) return;
    q.running = true;
    while (q.again) {
      q.again = false;
      setStep("assets");
      await readAssets();
      setStep("report");
      await readReport();
    }
    q.running = false;
    setStep(null);
  }, [readAssets, readReport]);
  return { step, refresh };
}

function PreClosing({ year, row }: { year: number; row: number }) {
  const { info } = useCompanyInfo(year, row);
  const tim = useTimReport(year, row);
  // The fixed assets are read from TiM ERP as soon as the page is shown (user, 2026-12-19).
  const assets = useTimAssets(year, row);
  const { step, refresh } = useRefreshAll(assets.fetchAgain, tim.fetchReport);
  // Changes when the report or the register was read again.
  const readAt = `${tim.state?.fetched_parts.find((p) => p.part === "synthetic")?.fetched_at}|${assets.fetchedAt}`;
  const failedCards = tim.state?.analytic_failed ?? [];
  const tasks = useCompanyTasks(year, row);
  // The tabs are part of the address, so "Nazad" returns to the one before (user, 2026-12-20).
  const [view, go] = useViewParams();
  const tab = view.get("tab") === "sredstva" ? "sredstva" : "zadaci";
  const chosen = view.get("subtab");
  const subtab = chosen === "amortizacija" || chosen === "poreska" ? chosen : "registar";
  // The asset clicked on Knjigovodstvena amortizacija: shown and marked in Pregled sredstava (user, 2026-12-20).
  const focus = view.get("asset");
  const openAsset = (sifra: string) => go({ subtab: null, asset: sifra });
  const finishedTasks =
    tasks.data?.tasks.filter((t) => ["done", "na"].includes((tasks.data?.states[t.id] ?? OPEN_TASK).status)).length ?? 0;

  return (
    <Main className="pt-1">
      <CompanyStepHeader year={year} row={row} active="predzakljucne" info={info} fetched={tim.fetched} />

      {/* Every tab uses the whole width, so nothing jumps between them (user, 2026-12-20). */}
      <div className="mt-6 grid w-full gap-6">
        <div className="flex items-start gap-4">
          <div className="bg-brand text-brand-foreground flex size-12 shrink-0 items-center justify-center rounded-2xl">
            <ClipboardCheck className="size-6" />
          </div>
          <div className="grid gap-1">
            <h2 className="text-2xl font-bold tracking-tight">Predzaključne radnje</h2>
            <p className="text-muted-foreground">
              Zadaci i radnje u TiM ERP-u za {year}. godinu. Obrazac {info?.form_label ?? "PB-1"} može da se popunjava kada
              ih završite.
            </p>
          </div>
        </div>

        {/* Groups of actions (top tabs); Osnovna sredstva holds the register and the booked
            depreciation as its subgroups (user, 2026-12-19). */}
        <Tabs value={tab} onValueChange={(v) => go({ tab: v, asset: null })} className="gap-4">
          {/* Finishing the stage: here and at the bottom of the page (user, 2026-12-20). */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList>
              <TabsTrigger value="zadaci">
                <ListChecks />
                Zadaci
                {tasks.data && (
                  <span className="text-muted-foreground tabular-nums">
                    ({finishedTasks} od {tasks.data.tasks.length})
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="sredstva">
                {assets.loading ? <Loader2 className="animate-spin" /> : <Package />}
                Osnovna sredstva
                {assets.total !== null && <span className="text-muted-foreground tabular-nums">({assets.total})</span>}
              </TabsTrigger>
            </TabsList>
            <FinishPreClosing tasks={tasks} />
          </div>
          <TabsContent value="zadaci">
            <PreClosingTasks tasks={tasks} onOpen={(v) => go({ tab: "sredstva", subtab: v, asset: null })} />
          </TabsContent>
          <TabsContent value="sredstva">
            <Tabs
              value={subtab}
              onValueChange={(v) => go({ subtab: v, asset: null })}
              className="gap-4 rounded-xl border p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
              <TabsList className="max-sm:h-auto! max-sm:flex-wrap max-sm:justify-start">
                <TabsTrigger value="registar">
                  {assets.loading ? <Loader2 className="animate-spin" /> : <List />}
                  Pregled sredstava
                </TabsTrigger>
                <TabsTrigger value="amortizacija">
                  <TrendingDown />
                  Knjigovodstvena amortizacija
                </TabsTrigger>
                <TabsTrigger value="poreska">
                  <Percent />
                  Poreska amortizacija
                </TabsTrigger>
              </TabsList>
                {step && (
                  <span className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
                    <Loader2 className="size-4 animate-spin" />
                    Osvežavanje iz TiM ERP-a: {step === "assets" ? "osnovna sredstva (1 od 2)" : "finansijsko stanje (2 od 2)"}…
                  </span>
                )}
              </div>
              {!step && (tim.error || failedCards.length > 0) && (
                <Alert variant="destructive">
                  <AlertDescription>
                    {tim.error
                      ? `Finansijsko stanje nije osveženo: ${tim.error}`
                      : `Stanje nije osveženo za konta: ${failedCards.join(", ")}.`}
                  </AlertDescription>
                </Alert>
              )}
              {!step && <MissingAnalytics year={year} row={row} version={readAt} />}
              <TabsContent value="registar">
                <PreClosingAssets year={year} row={row} data={assets} focus={focus} refreshing={step !== null} onRefresh={refresh} />
              </TabsContent>
              <TabsContent value="amortizacija">
                <PreClosingDepreciation
                  year={year}
                  row={row}
                  assetsReading={assets.loading}
                  assetsFetchedAt={assets.fetchedAt}
                  hasAsset={(sifra) => assets.assets.some((a) => a.sifra.trim() === sifra.trim())}
                  onOpenAsset={openAsset}
                  onBooked={() => void refresh()}
                  onRead={() => void tasks.refresh()}
                />
              </TabsContent>
              <TabsContent value="poreska">
                <PreClosingTaxDepreciation year={year} row={row} onRead={() => void tasks.refresh()} onOpenAsset={openAsset} assets={assets.assets} />
              </TabsContent>
            </Tabs>
          </TabsContent>
        </Tabs>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <FinishPreClosing tasks={tasks} />
          <NextStepButton to={stepUrl(year, row, "preuzimanje")} label="Dalje: Preuzimanje" />
        </div>
      </div>
    </Main>
  );
}
