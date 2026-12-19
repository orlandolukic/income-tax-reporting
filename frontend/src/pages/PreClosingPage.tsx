import { useState } from "react";
import { useParams } from "react-router";
import { ClipboardCheck, List, Loader2, Package, TrendingDown } from "lucide-react";
import { CompanyStepHeader, NextStepButton, stepUrl } from "@/components/CompanySteps";
import { Main } from "@/components/layout/Main";
import { PreClosingAssets } from "@/components/PreClosingAssets";
import { PreClosingDepreciation } from "@/components/PreClosingDepreciation";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCompanyInfo } from "@/hooks/use-company-info";
import { useTimAssets } from "@/hooks/use-tim-assets";
import { useTimReport } from "@/hooks/use-tim-report";

/**
 * Step 1 of a company year (user, 2026-12-19): "Predzaključne radnje", the work done in TiM ERP
 * before the synthetic report is fetched. One tab per action; the first is the booked depreciation
 * (Knjigovodstvena amortizacija). Further actions are added as tabs here when the user defines them.
 */
export default function PreClosingPage() {
  const params = useParams();
  const year = Number(params.year);
  const row = Number(params.row);
  const { info } = useCompanyInfo(year, row);
  const tim = useTimReport(year, row);
  // The fixed assets are read from TiM ERP as soon as the page is shown (user, 2026-12-19).
  const assets = useTimAssets(year, row);
  const [subtab, setSubtab] = useState("registar");

  return (
    <Main className="pt-1">
      <CompanyStepHeader year={year} row={row} active="predzakljucne" info={info} fetched={tim.fetched} />

      {/* Centred, narrower than the window (user, 2026-12-19). */}
      {/* The register (many columns) uses the whole width (user, 2026-12-19). */}
      <div className={`mx-auto mt-6 grid w-full gap-6 ${subtab === "registar" ? "max-w-none" : "max-w-5xl"}`}>
        <div className="flex items-start gap-4">
          <div className="bg-brand text-brand-foreground flex size-12 shrink-0 items-center justify-center rounded-2xl">
            <ClipboardCheck className="size-6" />
          </div>
          <div className="grid gap-1">
            <h2 className="text-2xl font-bold tracking-tight">Predzaključne radnje</h2>
            <p className="text-muted-foreground">
              Radnje u TiM ERP-u pre preuzimanja izveštaja za {year}. godinu. Posle njih sledi preuzimanje stanja u
              poslovnim knjigama.
            </p>
          </div>
        </div>

        {/* Groups of actions (top tabs); Osnovna sredstva holds the register and the booked
            depreciation as its subgroups (user, 2026-12-19). */}
        <Tabs defaultValue="sredstva" className="gap-4">
          <TabsList>
            <TabsTrigger value="sredstva">
              {assets.loading ? <Loader2 className="animate-spin" /> : <Package />}
              Osnovna sredstva
              {assets.total !== null && <span className="text-muted-foreground tabular-nums">({assets.total})</span>}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="sredstva">
            <Tabs value={subtab} onValueChange={setSubtab} className="gap-4 rounded-xl border p-4">
              <TabsList>
                <TabsTrigger value="registar">
                  {assets.loading ? <Loader2 className="animate-spin" /> : <List />}
                  Pregled sredstava
                </TabsTrigger>
                <TabsTrigger value="amortizacija">
                  <TrendingDown />
                  Knjigovodstvena amortizacija
                </TabsTrigger>
              </TabsList>
              <TabsContent value="registar">
                <PreClosingAssets year={year} row={row} data={assets} />
              </TabsContent>
              <TabsContent value="amortizacija">
                <PreClosingDepreciation year={year} row={row} />
              </TabsContent>
            </Tabs>
          </TabsContent>
        </Tabs>

        <div className="flex justify-end border-t pt-4">
          <NextStepButton to={stepUrl(year, row, "preuzimanje")} label="Dalje: Preuzimanje" />
        </div>
      </div>
    </Main>
  );
}
