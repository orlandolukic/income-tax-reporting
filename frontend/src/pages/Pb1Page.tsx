import { Lock } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { BackButton } from "@/components/BackButton";
import { CompanySteps, stepUrl, YearBadge } from "@/components/CompanySteps";
import { useCompanyInfo } from "@/hooks/use-company-info";
import { useAuth } from "@/auth/AuthContext";
import { CompanyTableSkeleton } from "@/components/CompanyTable";
import { Pb1CompanyActions } from "@/components/Pb1CompanyActions";
import { Main } from "@/components/layout/Main";
import { HeaderSearch } from "@/components/HeaderSearch";
import { Pb1Strip, Pb1Table } from "@/components/Pb1Table";
import { Pb1CreateFinal, Pb1ReportSwitch } from "@/components/Pb1ReportSwitch";
import { Pb1ComparisonTable, Pb1PreliminaryView } from "@/components/Pb1Styled";
import { SaveStatus } from "@/components/SaveStatus";
import { TimRefetchButton } from "@/components/TimReportGate";
import {
  Pb1Simulation,
  SimulationBanner,
  type SimulationLine,
  type SimulationSide,
  type StoredSimulationLine,
  fromStoredLines,
  newSimulationLine,
  simulationSums,
  toStoredLines,
} from "@/components/Pb1Simulation";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";
import { TimAccountsPreview, TimKontoPicker, type TimPickTarget, useTimAccounts } from "@/components/TimAccounts";
import { useTimReport } from "@/hooks/use-tim-report";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DEFAULT_PB1_TAB, PB1_TABS, type Pb1Report, usePb1 } from "@/hooks/use-pb1";
import { usePb1Depreciation } from "@/hooks/use-pb1-depreciation";
import { type DepreciationPart, Pb1DepreciationDialog } from "@/components/Pb1DepreciationDialog";
import { matches, searchText } from "@/lib/search";
import { useViewState } from "@/lib/view-state";

// Tab titles before the first response (the API sends the exact sheet names).
const FALLBACK_TITLES: Record<string, string> = {
  "poreski-bilans": "Poreski bilans",
  uporedo: "Uporedo",
  preliminarni: "Preliminarni rezultat",
};

/**
 * PB-1 form of one company from the GFI table, with the three tabs of the PB-1 workbook
 * (Poreski bilans, Uporedo, Preliminarni rezultat). The tab is part of the URL:
 * /companies/:year/:row/pb1/:tab (default Poreski bilans), the report its query
 * (?report=preliminary | final; default: final once the preliminary report is done).
 */
const logger = getLogger("Pb1Page");

export default function Pb1Page() {
  const params = useParams();
  const navigate = useNavigate();
  const year = Number(params.year);
  const row = Number(params.row);
  const tab = params.tab ?? DEFAULT_PB1_TAB;
  const [search] = useSearchParams();
  const asked = search.get("report");
  const requested: Pb1Report | undefined = asked === "preliminary" || asked === "final" ? asked : undefined;
  const { markSessionExpired } = useAuth();
  // The simulation (user, 2026-12-13): its lines are the report's, kept in the database (below);
  // while they add something, the form (tab and strip) is loaded with them (debounced).
  const [simLines, setSimLines] = useState<SimulationLine[]>([]);
  const simSums = simulationSums(simLines);
  const simOn = simSums.expenses !== 0 || simSums.income !== 0;
  const [simShown, setSimShown] = useState<{ expenses: number; income: number } | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSimShown(simOn ? simSums : null), 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simOn, simSums.expenses, simSums.income]);
  const { data, loading, error, onCommit, autosave, reload } = usePb1(
    year, row, tab, requested, markSessionExpired, true, simShown,
  );
  // The Poreski bilans strip is shown on all three tabs (user, 2026-11-25): on the other two its
  // data is loaded beside the tab's own (same report).
  const onBalance = tab === "poreski-bilans";
  const balance = usePb1(year, row, "poreski-bilans", requested, markSessionExpired, !onBalance, simShown);
  const stripData = onBalance ? data : balance.data;
  const stripCommit = onBalance ? onCommit : balance.onCommit;
  const report: Pb1Report = data?.report ?? requested ?? "preliminary";
  const pageOf = (to: { tab?: string; report?: Pb1Report }) =>
    `/companies/${year}/${row}/pb1/${to.tab ?? tab}?report=${to.report ?? report}`;
  const finalMissing = data?.report === "final" && !data.final_created;
  // The company's report from TIM automatizacija, once per company year (user, 2026-12-12).
  const tim = useTimReport(year, row);
  // The fetched synthetic report as konta (user, 2026-12-13): "Pregled konta" (popup) and the
  // konto picker in the fields of "Ostvareni iznosi". Reloaded when it is fetched again.
  const { info: companyInfo } = useCompanyInfo(year, row);
  const formLabel = companyInfo?.form_label ?? "PB-1";
  const syntheticAt = tim.state?.fetched_parts.find((p) => p.part === "synthetic")?.fetched_at ?? null;
  const accounts = useTimAccounts(year, row, syntheticAt);
  const [pickTarget, setPickTarget] = useState<TimPickTarget | null>(null);
  // The simulation of additional expenses / incomes (icons in Klasa 5 / 6; user, 2026-12-13).
  const [simulating, setSimulating] = useState<SimulationSide | null>(null);
  // Opened from Klasa 5 / 6: an empty line on that side to type into.
  const openSimulation = (side: SimulationSide) => {
    setSimLines((now) =>
      now.some((l) => l.side === side && l.amount.trim() === "") ? now : [...now, newSimulationLine(side)],
    );
    setSimulating(side);
  };
  // The kept simulation (user, 2026-12-13): loaded when the report is open (its stored lines), and
  // every change stored again (debounced; at once when the page closes), so it goes on where it
  // was left. `simKey` is the report the lines belong to; null while they are loading.
  // The report shown once the form is loaded (data.report is left out of the answer when it is
  // the default, "preliminary": `report` resolves it).
  const loadedReport = data ? report : undefined;
  const simUrl = loadedReport
    ? `/api/reporting-years/${year}/companies/${row}/pb1-simulation/lines?report=${loadedReport}`
    : null;
  const [simKey, setSimKey] = useState<string | null>(null);
  const simSaved = useRef<string>("[]");
  useEffect(() => {
    setSimKey(null);
    setSimLines([]);
    setSimulating(null);
    if (!simUrl) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(simUrl);
        if (res.status === 401) {
          markSessionExpired();
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { lines: StoredSimulationLine[] };
        if (cancelled) return;
        simSaved.current = JSON.stringify(body.lines ?? []);
        setSimLines(fromStoredLines(body.lines ?? []));
        setSimKey(simUrl);
      } catch (err) {
        logger.error(`Loading the kept simulation failed (${simUrl})`, err);
        if (!cancelled) setSimKey(simUrl);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [simUrl, markSessionExpired]);
  const storeSimulation = useCallback(
    (url: string, lines: SimulationLine[], keepalive = false) => {
      const stored = toStoredLines(lines.filter((l) => l.text.trim() !== "" || l.amount.trim() !== ""));
      const body = JSON.stringify(stored);
      if (body === simSaved.current) return;
      simSaved.current = body;
      fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lines: stored }),
        keepalive,
      })
        .then((res) => {
          if (res.status === 401) markSessionExpired();
          else if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          simSaved.current = "";
          logger.error(`Keeping the simulation failed (${url})`, err);
        });
    },
    [markSessionExpired],
  );
  const latestSim = useRef<{ url: string | null; lines: SimulationLine[] }>({ url: null, lines: [] });
  useEffect(() => {
    latestSim.current = { url: simKey, lines: simLines };
    if (!simKey) return;
    const timer = setTimeout(() => storeSimulation(simKey, simLines), 600);
    return () => clearTimeout(timer);
  }, [simKey, simLines, storeSimulation]);
  // Leaving the report (another company / report, or the page): store what is not stored yet.
  useEffect(
    () => () => {
      const { url, lines } = latestSim.current;
      if (url) storeSimulation(url, lines, true);
    },
    [simKey, storeSimulation],
  );
  const pickColumn =
    syntheticAt && data?.tab === "poreski-bilans"
      ? data.columns.find((c) => c.header?.trim().toLowerCase() === "ostvareni iznosi")?.key
      : undefined;
  // The depreciation lines are filled from Predzaključne radnje; a click on them shows where the
  // amounts come from (user, 2026-12-20; app/pb1_depreciation.py).
  const depreciation = usePb1Depreciation(year, row, onBalance);
  const [depreciationPart, setDepreciationPart] = useState<DepreciationPart | null>(null);
  const linked =
    depreciation.data && data?.tab === "poreski-bilans"
      ? {
          column: "D",
          rows: {
            [depreciation.data.book.row]: "Knjigovodstvena amortizacija iz predzaključnih radnji: klik za pregled",
            [depreciation.data.tax.row]: "Poreski priznata amortizacija iz predzaključnih radnji: klik za pregled",
          },
          onOpen: (clicked: number) => setDepreciationPart(clicked === depreciation.data?.book.row ? "book" : "tax"),
        }
      : undefined;
  const reloadAll = () => {
    reload();
    if (!onBalance) balance.reload();
    depreciation.reload();
  };

  // Fields the synthetic report fills that are still empty (a report fetched before the automatic
  // fill, a type change) are filled when the form is opened (user, 2026-12-13); once per company.
  const reloadRef = useRef(reloadAll);
  reloadRef.current = reloadAll;
  useEffect(() => {
    if (!syntheticAt) return;
    let cancelled = false;
    fetch(`/api/reporting-years/${year}/companies/${row}/tim-report/fill-missing`, { method: "POST" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { written?: number };
        if (!cancelled && body.written) {
          logger.info(`${body.written} empty fields filled from the synthetic report (row ${row}, ${year})`);
          reloadRef.current();
        }
      })
      .catch((err) => logger.error(`Filling the empty fields failed (row ${row}, ${year})`, err));
    return () => {
      cancelled = true;
    };
  }, [year, row, syntheticAt]);

  // Search (header field, Poreski bilans only; user, 2026-11-17): the rows whose line number,
  // description or konto contain it are marked; Enter / the arrows step through them.
  const [query, setQuery] = useViewState("search", "");
  const [current, setCurrent] = useState(0);
  const searchable = data?.tab === "poreski-bilans" && !finalMissing;
  const found = useMemo(() => {
    const wanted = searchText(query);
    if (!searchable || !data || !wanted) return [];
    return [...data.rows, ...(data.summary ?? [])]
      .filter((r) => matches(wanted, [r.cells.A?.value, r.cells.B?.value, r.cells.G?.value]))
      .map((r) => r.row);
  }, [searchable, data, query]);
  useEffect(() => setCurrent(0), [query]);
  const focus = found.length ? found[Math.min(current, found.length - 1)] : null;
  useEffect(() => {
    if (focus === null) return;
    document.querySelector(`[data-pb1-row="${focus}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus]);
  const step = (by: number) => setCurrent((c) => (found.length ? (c + by + found.length) % found.length : 0));
  const tabs = data?.tabs ?? PB1_TABS.map((key) => ({ key, title: FALLBACK_TITLES[key] }));

  // Changes are saved after each field; save once more before leaving the tab or the page.
  const leaveTo = async (to: string) => {
    await autosave.flush();
    // A tab reports its choice twice (mouse down, focus): one step in the history.
    if (to !== window.location.pathname + window.location.search) navigate(to);
  };

  const tabsList = (
    <Tabs value={tab} onValueChange={(next) => void leaveTo(pageOf({ tab: next }))}>
      {/* Compact (user, 2026-11-25): narrow and taller, each title on two lines, as high as the
          head table beside them. */}
      <TabsList className="h-12 border">
        {tabs.map((t) => (
          <TabsTrigger
            key={t.key}
            value={t.key}
            // A line round every tab (user, 2026-11-25: more visible), stronger on the chosen one.
            className="border-border h-full w-22 px-1.5 text-xs leading-tight whitespace-normal data-[state=active]:border-foreground/25"
          >
            {t.title}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );

  // Before the report is fetched the form can't be used (user, 2026-12-12): its first step, the
  // page "Preuzimanje", fetches it (user, 2026-12-13: a page of its own before the form).
  if (!tim.loading && !tim.fetched && !tim.error) return <Navigate to={stepUrl(year, row, "preuzimanje")} replace />;

  return (
    // Less top padding (user, 2026-11-25: everything above the form as compact as it can be).
    // While the simulation banner is shown (fixed at the bottom, user 2026-12-13): room under the
    // page and shorter table boxes (--sim-reserve), so the last rows scroll into view above it.
    <Main className={cn("pt-1", simOn && simulating === null && "pb-32 [--sim-reserve:7rem]")}>
      {searchable && (
        <HeaderSearch
          value={query}
          onChange={setQuery}
          placeholder="Pretraga obrasca"
          emptyText="Nema"
          steps={{ current: Math.min(current, Math.max(found.length - 1, 0)), total: found.length, onPrevious: () => step(-1), onNext: () => step(1) }}
        />
      )}
      {/* Compact (user, 2026-11-25: room for the strip and the table): Back, the company name, its
          line and the save status in one row; the report switch, its steps, the actions and History
          in the next; a line; then the strip (with the tabs) on all three tabs. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <BackButton before={autosave.flush} />
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            {data?.company.name ?? "PB-1"}
            <YearBadge year={year} />
          </h1>
          <p className="text-muted-foreground text-sm">
            {formLabel} · {data?.sheet ?? FALLBACK_TITLES[tab] ?? tab}
            {data?.company.pib && ` · PIB ${data.company.pib}`}
          </p>
        </div>
        <div className="flex h-7 flex-wrap items-center gap-4">
          {/* The work steps (user, 2026-12-13): back to Preuzimanje / Provera salda; saves first. */}
          <CompanySteps
            preClosed={companyInfo?.preclosing_done ?? false}
            year={year}
            row={row}
            active="obrazac"
            formLabel={formLabel}
            fetched={tim.fetched}
            onLeave={(to) => void leaveTo(to)}
          />
          <SaveStatus status={autosave.status} pendingCount={autosave.pendingCount} onRetry={autosave.retry} />
        </div>
      </div>

      {data && (
        // The company's two reports (user, 2026-11-17): Preliminary / Final.
        <div className="mt-1">
          <Pb1ReportSwitch
            year={year}
            row={row}
            report={report}
            preliminaryDone={Boolean(data.preliminary_done)}
            finalCreated={Boolean(data.final_created)}
            gfiDone={Boolean(data.gfi_done)}
            finalDone={Boolean(data.final_done)}
            stageLocked={companyInfo?.preclosing_done === false}
            submittedAt={data.submitted_at}
            flush={autosave.flush}
            onSelect={(next) => void leaveTo(pageOf({ report: next }))}
            onChanged={reload}
            // In the same line (user, 2026-11-17): the actions for the whole company form (all
            // three tabs of the report shown); none while the final report doesn't exist.
            actions={
              finalMissing ? undefined : (
                <div className="flex flex-wrap items-center gap-2">
                  {syntheticAt && <TimAccountsPreview accounts={accounts} analyticFor={{ year, row }} />}
                  <TimRefetchButton tim={tim} onFetched={reloadAll} />
                  <Pb1CompanyActions year={year} row={row} report={report} flush={autosave.flush} />
                </div>
              )
            }
          />
        </div>
      )}
      {/* Read-only until the first stage is finished (user, 2026-12-20). */}
      {companyInfo?.preclosing_done === false && (
        <div className="border-brand-accent bg-brand-accent/15 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-1.5 text-sm">
          <Lock className="size-4" />
          Obrazac može samo da se gleda dok se predzaključne radnje firme ne završe.
          <Button variant="outline" size="sm" className="h-7" onClick={() => void leaveTo(stepUrl(year, row, "predzakljucne"))}>
            Predzaključne radnje
          </Button>
        </div>
      )}
      {/* The strip and the form stay disabled until the TIM report is fetched (user, 2026-12-12). */}
      <>
        {/* A simulation shown on the form: framed in its golden colour (user, 2026-12-13); the
            outline takes no room, so the strip and the table keep their places. */}
        <div className={cn(simShown && "outline-brand-accent rounded-lg outline-4 outline-offset-4")}>
        {data && !finalMissing ? (
          <Pb1Strip
            data={stripData}
            onCommit={stripCommit}
            tabs={tabsList}
            marks={onBalance ? { rows: new Set(found), current: focus } : undefined}
            onSimulate={openSimulation}
          />
        ) : (
          <div className="mt-3">{tabsList}</div>
        )}

        <div>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {loading && !data && <CompanyTableSkeleton />}
          {data && finalMissing && (
            <Pb1CreateFinal year={year} row={row} gfiDone={Boolean(data.gfi_done)} onChanged={reload} />
          )}
          {data && !finalMissing && (
            <div className={loading ? "pointer-events-none opacity-60 transition-opacity" : undefined}>
              {data.tab === "poreski-bilans" ? (
                // The form over the full width, as the other two tabs; its global comments pop up
                // at the mouse over their rows (edited on the Global Settings page).
                <Pb1Table
                  data={data}
                  onCommit={onCommit}
                  marks={{ rows: new Set(found), current: focus }}
                  linked={linked}
                  pick={
                    pickColumn
                      ? {
                          column: pickColumn,
                          onPick: (picked, column) => {
                            const value = picked.cells[column]?.value;
                            const label = [picked.cells.A?.value, picked.cells.B?.value]
                              .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
                              .join(" · ");
                            setPickTarget({
                              row: picked.row,
                              column,
                              label,
                              current: typeof value === "number" ? value : null,
                            });
                          },
                        }
                      : undefined
                  }
                />
              ) : data.tab === "uporedo" ? (
                // Styled views (same fields, same editing): the two years side by side.
                <Pb1ComparisonTable data={data} onCommit={onCommit} />
              ) : data.tab === "preliminarni" ? (
                // The sheet's two tables and the sections below as cards.
                <Pb1PreliminaryView data={data} onCommit={onCommit} />
              ) : (
                <Pb1Table data={data} onCommit={onCommit} />
              )}
            </div>
          )}
        </div>
        </div>
      </>
      {depreciation.data && (
        <Pb1DepreciationDialog
          year={year}
          row={row}
          data={depreciation.data}
          part={depreciationPart}
          onClose={() => setDepreciationPart(null)}
        />
      )}
      <Pb1Simulation
        year={year}
        row={row}
        report={report}
        openSide={simulating}
        onClose={() => setSimulating(null)}
        lines={simLines}
        onLinesChange={setSimLines}
      />
      {simOn && simulating === null && (
        <SimulationBanner
          expenses={simSums.expenses}
          income={simSums.income}
          onEdit={() => setSimulating(simLines[0]?.side ?? "expense")}
          onEnd={() => setSimLines([])}
        />
      )}
      <TimKontoPicker
        year={year}
        row={row}
        accounts={accounts}
        target={pickTarget}
        onClose={() => setPickTarget(null)}
        onWrite={(value) => {
          if (pickTarget) onCommit(pickTarget.row, pickTarget.column, value);
          setPickTarget(null);
        }}
      />
    </Main>
  );
}
