import { companies, ofCompanies } from "@/lib/plural";
import { useEffect, useState } from "react";
import { AddCompanyDialog } from "@/components/AddCompanyDialog";
import { DeleteCompaniesDialog } from "@/components/DeleteCompaniesDialog";
import { CompanyTable, CompanyTableSkeleton } from "@/components/CompanyTable";
import { HeaderSearch } from "@/components/HeaderSearch";
import { ReportingYearSelect } from "@/components/ReportingYearSelect";
import { SaveStatus } from "@/components/SaveStatus";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useViewState } from "@/lib/view-state";
import { useGfiEditor } from "@/hooks/use-gfi-editor";

/** Page body of Edit Company Data (Home has its own since 2026-12-20): heading, save status, year selector and the table. */
export function GfiTableView({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  const { years, selectedYear, loading, error, table, autosave, onCommit } = useGfiEditor();
  // Companies shown: those matching the search in the header (name, PIB, referent, office).
  const [query, setQuery] = useViewState("search", "");
  const [shown, setShown] = useState<number | null>(null);
  // A company just added (Edit Company Data): once the table is reloaded, its last row is
  // scrolled into sight.
  const [added, setAdded] = useState<number | null>(null);
  useEffect(() => {
    if (added === null || !table.data?.rows.some((r) => r.row === added)) return;
    const rows = document.querySelectorAll("main table tbody tr");
    rows[rows.length - 1]?.scrollIntoView({ block: "center", behavior: "smooth" });
    setAdded(null);
  }, [added, table.data]);
  const count = table.data
    ? query.trim() && shown !== null
      ? `${shown} od ${ofCompanies(table.data.rows.length)}`
      : companies(table.data.rows.length)
    : null;

  return (
    <>
      <HeaderSearch value={query} onChange={setQuery} placeholder="Pretraga firmi" />
      {/* User, 2026-11-25: the table starts as high as the PB-1 report
          switch (204 px from the top of the window): the year selector and save status stay right of
          the heading instead of wrapping below it, the description in small text. */}
      <div className="flex flex-wrap items-center justify-between gap-4 md:flex-nowrap md:items-start">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          {description && <p className="text-muted-foreground text-sm">{description}</p>}
          {count && <p className="text-muted-foreground text-sm">{count}</p>}
        </div>
        {/* Level with the first line of the description (user, 2026-11-25). */}
        <div className="flex flex-wrap items-center gap-4 md:mt-6 md:flex-nowrap">
          <SaveStatus status={autosave.status} pendingCount={autosave.pendingCount} onRetry={autosave.retry} />
          {/* A new company at the end of the year's table (user, 2026-11-25). */}
          {selectedYear !== null && (
            <AddCompanyDialog
              year={selectedYear}
              onAdded={(row) => {
                setAdded(row);
                table.reload();
              }}
            />
          )}
          {/* Deleting companies without data, one or more at once (user, 2026-11-25). */}
          {selectedYear !== null && (
            <DeleteCompaniesDialog year={selectedYear} onDeleted={() => table.reload()} />
          )}
          <ReportingYearSelect />
        </div>
      </div>
      <div className="mt-6">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {!loading && !error && years.length === 0 && (
          <p className="text-muted-foreground text-sm">Još nema nijedne godine u bazi.</p>
        )}
        {table.error && (
          <Alert variant="destructive">
            <AlertDescription>{table.error}</AlertDescription>
          </Alert>
        )}
        {table.loading && !table.data && <CompanyTableSkeleton />}
        {table.data && selectedYear !== null && (
          <div className={table.loading ? "pointer-events-none opacity-60 transition-opacity" : undefined}>
            <CompanyTable
              data={table.data}
              onCommit={onCommit}
              year={selectedYear}
              variant="registry"
              query={query}
              onShown={setShown}
              onTypeChanged={table.reload}
            />
          </div>
        )}
      </div>
    </>
  );
}
