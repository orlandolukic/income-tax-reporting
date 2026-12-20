import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { CheckCircle2, Loader2, MinusCircle, PlusCircle, TriangleAlert } from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { CompanyStepHeader, NextStepButton, stepUrl } from "@/components/CompanySteps";
import { Main } from "@/components/layout/Main";
import type { StoredSimulationLine } from "@/components/Pb1Simulation";
import {
  AccountsTable,
  BalanceAlert,
  ClassTiles,
  formatAmount,
  type KontoGroup,
  KontoGroupTabs,
  SearchBox,
  type TimBalanceFinding,
  useTimAccounts,
} from "@/components/TimAccounts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompanyInfo } from "@/hooks/use-company-info";
import { useTimReport } from "@/hooks/use-tim-report";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";
import { useViewState } from "@/lib/view-state";

const logger = getLogger("CompanyBalancePage");

type Report = "preliminary" | "final";
const REPORTS: { value: Report; label: string }[] = [
  { value: "preliminary", label: "Preliminarni izveštaj" },
  { value: "final", label: "Konačni izveštaj" },
];

/**
 * Step 2 of a company year (user, 2026-12-13): a last look at the konto balances before the PB-1 /
 * PPDG-1S form. A konto of class 4 (liabilities) with a debit balance means that some expenses are
 * probably missing (`findings` of GET .../tim-report/synthetic, `balance_findings` in app/tim.py);
 * its balance can be included in the expenses as an entry of the report's simulation (kept per
 * report, `pb1-simulation/lines`; shown in its own section of the simulation popup). The real form
 * values never change here.
 */
export default function CompanyBalancePage() {
  const params = useParams();
  const year = Number(params.year);
  const row = Number(params.row);
  const { markSessionExpired } = useAuth();
  const tim = useTimReport(year, row);
  const { info } = useCompanyInfo(year, row);
  const syntheticAt = tim.state?.fetched_parts.find((p) => p.part === "synthetic")?.fetched_at ?? null;
  const accounts = useTimAccounts(year, row, syntheticAt);
  // The report whose simulation gets the entries: the preliminary one until it is done.
  const [chosen, setChosen] = useViewState<Report | null>("report", null);
  const report: Report = chosen ?? (info?.preliminary_done ? "final" : "preliminary");
  const url = `/api/reporting-years/${year}/companies/${row}/pb1-simulation/lines?report=${report}`;
  const [lines, setLines] = useState<StoredSimulationLine[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [group, setGroup] = useViewState<KontoGroup>("group", "pasiva");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLines(null);
    (async () => {
      try {
        const res = await fetch(url);
        if (res.status === 401) {
          markSessionExpired();
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { lines?: StoredSimulationLine[] };
        if (!cancelled) setLines(body.lines ?? []);
      } catch (err) {
        logger.error(`Loading the simulation failed (${url})`, err);
        if (!cancelled) {
          setLines([]);
          setError("Simulacija nije mogla da se učita.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, markSessionExpired]);

  const included = useMemo(
    () => new Set((lines ?? []).filter((l) => l.origin === "balance" && l.konto).map((l) => l.konto as string)),
    [lines],
  );

  const store = useCallback(
    async (next: StoredSimulationLine[], konto: string) => {
      setBusy(konto);
      setError(null);
      try {
        const res = await fetch(url, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lines: next }),
        });
        if (res.status === 401) {
          markSessionExpired();
          return;
        }
        if (!res.ok) {
          const detail = (await res.json().catch(() => null))?.detail;
          throw new Error(typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`);
        }
        const body = (await res.json()) as { lines?: StoredSimulationLine[] };
        setLines(body.lines ?? []);
      } catch (err) {
        logger.error(`Storing the simulation failed (${url})`, err);
        setError(err instanceof Error ? err.message : "Simulacija nije sačuvana.");
      } finally {
        setBusy(null);
      }
    },
    [url, markSessionExpired],
  );

  const include = (f: TimBalanceFinding) =>
    void store(
      [
        ...(lines ?? []),
        { side: "expense", text: f.name, amount: formatAmount(f.amount), value: f.amount, origin: "balance", konto: f.konto },
      ],
      f.konto,
    );
  const exclude = (konto: string) =>
    void store((lines ?? []).filter((l) => !(l.origin === "balance" && l.konto === konto)), konto);

  const findings = accounts.data?.findings ?? [];
  const includedTotal = findings.filter((f) => included.has(f.konto)).reduce((s, f) => s + f.amount, 0);
  const formLabel = info?.form_label ?? "PB-1";

  return (
    <Main className="pt-1">
      <CompanyStepHeader year={year} row={row} active="salda" info={info} fetched={tim.fetched} />
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Provera salda konta</h2>
          <p className="text-muted-foreground text-sm">
            Poslednji pregled konta pre obrasca. Obaveze (klasa 4) sa dugovnim saldom ukazuju na rashode koji verovatno
            nedostaju; mogu se uključiti u rashode kao stavka simulacije.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={report} onValueChange={(v) => setChosen(v as Report)}>
            <SelectTrigger className="w-52" aria-label="Izveštaj simulacije">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REPORTS.map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <NextStepButton to={`${stepUrl(year, row, "obrazac")}?report=${report}`} label={`Dalje: ${formLabel}`} />
        </div>
      </div>

      {!tim.loading && !tim.fetched && (
        <Alert className="mt-4">
          <AlertDescription>Prvo preuzmite izveštaj iz TIM automatizacije (korak 1).</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive" className="mt-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {accounts.error && (
        <Alert variant="destructive" className="mt-4">
          <AlertDescription>{accounts.error}</AlertDescription>
        </Alert>
      )}
      {syntheticAt && !accounts.data && !accounts.error && <Skeleton className="mt-4 h-64 w-full" />}

      {accounts.data && (
        <div className="mt-4 grid gap-4">
          <BalanceAlert data={accounts.data} />
          <Specification data={accounts.data} group={group} onGroup={setGroup} />
          <Card className="gap-3 py-4">
            <CardHeader className="px-4">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <TriangleAlert className="text-destructive size-4" />
                Obaveze sa dugovnim saldom
                <Badge variant="outline">{findings.length}</Badge>
              </CardTitle>
              <CardDescription>
                Uključen iznos ide u simulaciju ({REPORTS.find((r) => r.value === report)?.label.toLowerCase()}) kao
                dodatni rashod (Klasa 5). Stvarne vrednosti obrasca se ne menjaju.
                {included.size > 0 && ` Uključeno: ${formatAmount(Math.round(includedTotal * 100) / 100)}.`}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-4">
              {findings.length === 0 ? (
                <p className="text-muted-foreground flex items-center gap-2 text-sm">
                  <CheckCircle2 className="text-success size-4" />
                  Nijedna obaveza nema dugovni saldo.
                </p>
              ) : (
                <div className="overflow-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted">
                      <tr className="text-muted-foreground text-left">
                        <th className="px-3 py-2 font-medium">Konto</th>
                        <th className="px-3 py-2 font-medium">Naziv</th>
                        <th className="px-3 py-2 text-end font-medium">Dugovni saldo</th>
                        <th className="px-3 py-2 font-medium">Napomena</th>
                        <th className="px-3 py-2 text-end font-medium">Rashodi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {findings.map((f) => {
                        const on = included.has(f.konto);
                        return (
                          <tr key={f.konto} className={cn("border-t", on && "bg-brand-accent/10")}>
                            <td className="px-3 py-2 font-medium tabular-nums">{f.konto}</td>
                            <td className="px-3 py-2">{f.name}</td>
                            <td className="px-3 py-2 text-end tabular-nums">{formatAmount(f.saldo)}</td>
                            <td className="text-muted-foreground px-3 py-2">{f.message}</td>
                            <td className="px-3 py-2 text-end whitespace-nowrap">
                              <Button
                                size="sm"
                                variant={on ? "outline" : "default"}
                                disabled={lines === null || busy !== null}
                                onClick={() => (on ? exclude(f.konto) : include(f))}
                              >
                                {busy === f.konto ? (
                                  <Loader2 className="animate-spin" />
                                ) : on ? (
                                  <MinusCircle />
                                ) : (
                                  <PlusCircle />
                                )}
                                {on ? "Ukloni iz rashoda" : "Uključi u rashode"}
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
          <BalanceOverview data={accounts.data} group={group} onGroup={setGroup} analyticFor={{ year, row }} />
        </div>
      )}
    </Main>
  );
}

type Accounts = NonNullable<ReturnType<typeof useTimAccounts>["data"]>;

const GROUP_TONES: Record<string, string> = {
  aktiva: "border-l-chart-1",
  kapital: "border-l-chart-3",
  pasiva: "border-l-chart-2",
  rashodi: "border-l-destructive",
  prihodi: "border-l-success",
};

/** The specification of the synthetic report (user, 2026-12-13): totals per Aktiva, Kapital,
 * Pasiva, Rashodi, Prihodi per TIM amount column, and Klasa 5 / 6; a card opens its konta below. */
function Specification({
  data,
  group,
  onGroup,
}: {
  data: Accounts;
  group: KontoGroup;
  onGroup: (group: KontoGroup) => void;
}) {
  return (
    <section className="grid gap-3" aria-labelledby="spec-title">
      <div>
        <h3 id="spec-title" className="text-base font-semibold">
          Specifikacija sintetike
        </h3>
        <p className="text-muted-foreground text-sm">Zbirovi po grupama konta; klik na grupu prikazuje njena konta ispod.</p>
      </div>
      <ClassTiles data={data} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {(data.groups ?? []).map((g) => (
          <button
            key={g.key}
            type="button"
            onClick={() => onGroup(g.key as KontoGroup)}
            className={cn(
              "bg-card hover:bg-accent/50 rounded-lg border border-l-4 p-3 text-start",
              GROUP_TONES[g.key],
              group === g.key && "ring-ring ring-2",
            )}
          >
            <span className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">{g.label}</span>
              <span className="text-muted-foreground text-xs">
                {g.konta} {g.konta === 1 ? "konto" : "konta"}
              </span>
            </span>
            <dl className="mt-2 grid gap-0.5 text-sm">
              {data.columns.map((c) => (
                <div key={c} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{c}</dt>
                  <dd
                    className={cn(
                      "tabular-nums",
                      c === "Saldo" && "font-semibold",
                      (g.sums[c] ?? 0) < 0 && "text-destructive",
                    )}
                  >
                    {formatAmount(g.sums[c] ?? 0)}
                  </dd>
                </div>
              ))}
            </dl>
          </button>
        ))}
      </div>
    </section>
  );
}

/** All konta with their balances (Pasiva first), for a last look. */
function BalanceOverview({
  data,
  group,
  onGroup: setGroup,
  analyticFor,
}: {
  data: Accounts;
  group: KontoGroup;
  onGroup: (group: KontoGroup) => void;
  analyticFor: { year: number; row: number };
}) {
  const [query, setQuery] = useViewState("search", "");
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-base">Salda konta</CardTitle>
        <CardDescription>
          Saldo: pozitivan je dugovni, negativan potražni. Klik na iznos konta otvara njegovu analitičku karticu.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 px-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <KontoGroupTabs value={group} onChange={setGroup} />
          <div className="w-full sm:w-72">
            <SearchBox value={query} onChange={setQuery} />
          </div>
        </div>
        <AccountsTable data={data} query={query} group={group} analyticFor={analyticFor} className="max-h-[70svh] flex-none" />
      </CardContent>
    </Card>
  );
}
