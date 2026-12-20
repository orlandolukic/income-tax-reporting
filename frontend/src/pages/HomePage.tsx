import { useEffect, useMemo } from "react";
import { companyUrl } from "@/components/CompanySteps";
import { CompanyTable, CompanyTableSkeleton } from "@/components/CompanyTable";
import { HeaderSearch } from "@/components/HeaderSearch";
import { Main } from "@/components/layout/Main";
import { ReportingYearSelect } from "@/components/ReportingYearSelect";
import { StageTable } from "@/components/StageTable";
import { TaskMatrix } from "@/components/TaskMatrix";
import { TypeFilterButton, type TypeFilter } from "@/components/TypeFilterButton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useReportingYear } from "@/context/ReportingYearProvider";
import { useGfiEditor } from "@/hooks/use-gfi-editor";
import { useLoaded, type Stage, type Stages } from "@/hooks/use-stages";
import { companies as companiesText, ofCompanies } from "@/lib/plural";
import { matches, searchText } from "@/lib/search";
import { useViewParams, useViewState } from "@/lib/view-state";

type View = Stage | "all";
const VIEWS: { value: View; label: string }[] = [
  { value: "pre", label: "Predzaključne radnje" },
  { value: "form", label: "PB-1 / PPDG-1S" },
  { value: "closing", label: "Zaključne radnje" },
  { value: "done", label: "Završeno" },
  { value: "all", label: "Sve firme" },
];
// The tab is part of the address (?view=, ?by=tasks), so "Nazad" returns to it; Home opened without it
// (sidebar) shows the last one chosen (until the browser tab is closed).
const VIEW_KEY = "home-view";
const storedView = (): View => VIEWS.find((v) => v.value === sessionStorage.getItem(VIEW_KEY))?.value ?? "pre";

/** Every company with all its statuses, as Home was before the stages; view only (user, 2026-11-17). */
function AllCompanies({ query, typeFilter, stages }: { query: string; typeFilter: TypeFilter; stages: Stages | null }) {
  const { selectedYear, table, onCommit } = useGfiEditor();
  const hrefs = useMemo(
    () => new Map((stages?.companies ?? []).map((c) => [c.row, companyUrl(selectedYear ?? 0, c.row, c.stage)])),
    [stages, selectedYear],
  );
  if (table.error)
    return (
      <Alert variant="destructive">
        <AlertDescription>{table.error}</AlertDescription>
      </Alert>
    );
  if (!table.data || selectedYear === null) return <CompanyTableSkeleton />;
  return (
    <div className={table.loading ? "pointer-events-none opacity-60 transition-opacity" : undefined}>
      <CompanyTable data={table.data} onCommit={onCommit} year={selectedYear} variant="home" query={query} typeFilter={typeFilter} hrefs={hrefs} />
    </div>
  );
}

/**
 * Home (user, 2026-12-20): the companies of the year by stage, a tab each with its count: Predzaključne
 * radnje -> PB-1 / PPDG-1S -> Zaključne radnje -> Završeno, and "Sve firme". A company moves on by itself
 * when its stage is finished (app/stages.py). The search and the type filter hold for every tab.
 */
export default function HomePage() {
  const { years, selectedYear, loading, error: yearsError } = useReportingYear();
  const { data, error, reload } = useLoaded<Stages>(
    selectedYear === null ? null : `/api/reporting-years/${selectedYear}/stages`,
  );
  const [params, go] = useViewParams();
  const asked = VIEWS.find((v) => v.value === params.get("view"))?.value;
  const view = asked ?? storedView();
  useEffect(() => {
    if (!asked) go({ view }, true);
    else sessionStorage.setItem(VIEW_KEY, asked);
  }, [asked, view, go]);
  const byTask = params.get("by") === "tasks";
  const [query, setQuery] = useViewState("search", "");
  const [typeFilter, setTypeFilter] = useViewState<TypeFilter>("type", null);

  const wanted = searchText(query);
  const inView = (data?.companies ?? []).filter((c) => view === "all" || c.stage === view);
  const shown = inView.filter(
    (c) =>
      (!typeFilter || c.type === typeFilter) &&
      (!wanted || matches(wanted, [c.name, c.pib, c.referent, c.office])),
  );
  const filtered = Boolean(wanted || typeFilter);
  const problem = yearsError ?? error;

  return (
    <Main>
      <HeaderSearch
        value={query}
        onChange={setQuery}
        placeholder="Pretraga firmi"
        leading={<TypeFilterButton value={typeFilter} onChange={setTypeFilter} />}
      />
      <div className="flex flex-wrap items-center justify-between gap-4 md:flex-nowrap md:items-start">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-3">
            <h1 className="text-2xl font-bold tracking-tight">Početna</h1>
            {data && (
              <span className="text-muted-foreground text-sm">
                {filtered ? `${shown.length} od ${ofCompanies(inView.length)}` : companiesText(inView.length)}
              </span>
            )}
          </div>
          <p className="text-muted-foreground text-sm">
            Firme po fazama rada. Firma prelazi u sledeću fazu kada se prethodna završi.
          </p>
        </div>
        <ReportingYearSelect />
      </div>
      {/* Stays in sight under the page header while the page scrolls, as the statistics strip did. */}
      <div className="bg-background flex flex-wrap items-center gap-3 pt-4 pb-3 sm:sticky sm:top-16 sm:z-30">
        <Tabs
          value={view}
          onValueChange={(v) => go({ view: v })}
          className="max-w-full overflow-x-auto overflow-y-hidden"
        >
          <TabsList>
            {VIEWS.map((v) => (
              <TabsTrigger key={v.value} value={v.value}>
                {v.label}
                {data && (
                  <span className="text-muted-foreground tabular-nums">
                    ({v.value === "all" ? data.companies.length : data.companies.filter((c) => c.stage === v.value).length})
                  </span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {view === "pre" && (
          <Tabs value={byTask ? "tasks" : "companies"} onValueChange={(v) => go({ by: v === "tasks" ? v : null })} className="ml-auto">
            <TabsList aria-label="Prikaz">
              <TabsTrigger value="companies">Po firmama</TabsTrigger>
              <TabsTrigger value="tasks">Po zadacima</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </div>
      {problem && (
        <Alert variant="destructive">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      {!loading && !problem && years.length === 0 && (
        <p className="text-muted-foreground text-sm">Još nema nijedne godine u bazi.</p>
      )}
      {selectedYear !== null &&
        (view === "all" ? (
          <AllCompanies query={query} typeFilter={typeFilter} stages={data} />
        ) : !data ? (
          !problem && <CompanyTableSkeleton />
        ) : view === "pre" && byTask && shown.length > 0 ? (
          <TaskMatrix key={selectedYear} year={selectedYear} companies={shown} onChanged={() => void reload()} />
        ) : (
          <StageTable
            key={`${selectedYear}-${view}`}
            year={selectedYear}
            stage={view}
            companies={shown}
            tasksTotal={data.tasks_total}
            filtered={filtered}
            onChanged={reload}
          />
        ))}
    </Main>
  );
}
