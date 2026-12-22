import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, CheckCircle2, Loader2, Printer, RefreshCw, Search, TriangleAlert, Wand2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AssetBooksDialog, type AssetBooksTarget } from "@/components/AssetBooksDialog";
import { AssetCardDialog } from "@/components/AssetCardDialog";
import { AssetFixDialog } from "@/components/AssetFixDialog";
import { AssetProgramDialog, type AssetProgramTarget } from "@/components/AssetProgramDialog";
import { CopyButton } from "@/components/CopyButton";
import { useAssetsReconciliation, type AssetProblem } from "@/hooks/use-assets-reconciliation";
import { cn } from "@/lib/utils";
import { formatAmount } from "@/components/TimAccounts";
import type { FixedAsset, useTimAssets } from "@/hooks/use-tim-assets";
import { matches, searchText } from "@/lib/search";
import { useReturned, useViewState } from "@/lib/view-state";

type SortKey =
  | "sifra"
  | "naziv"
  | "stopa"
  | "poreska_stopa"
  | "nabavna"
  | "ispravka"
  | "sadasnja"
  | "knjige_nabavna"
  | "knjige_ispravka"
  | "knjige_sadasnja"
  | "razlika"
  | "veza";
type Sort = { key: SortKey; dir: "asc" | "desc" };

/** Written-off assets (with a "datum otpisa") are not shown unless asked for (user, 2026-12-20). */
type Show = "active" | "written_off" | "all";
const FILTERS: { value: Show; label: string }[] = [
  { value: "active", label: "U upotrebi" },
  { value: "written_off", label: "Otpisana" },
  { value: "all", label: "Sva" },
];
const inFilter = (a: FixedAsset, show: Show) => show === "all" || Boolean(a.datum_otpisa) === (show === "written_off");

/** Assets that do not agree with the books first, the largest difference on top (user, 2026-12-20). */
const DEFAULT_SORT: Sort = { key: "veza", dir: "asc" };
const collator = new Intl.Collator("sr-Latn", { numeric: true, sensitivity: "base" });
const KIND_LABELS = { nabavna: "Nabavna vrednost", ispravka: "Ispravka vrednosti" } as const;
const signed = (value: number) => `${value > 0 ? "+" : ""}${formatAmount(value)}`;

/**
 * "Amortizacija do" (user, 2026-12-20): depreciation after this date is left out, in the program and
 * in the books. Saved when a valid date is chosen, or typed and left (Enter / leaving the field).
 */
function UntilField({
  value,
  min,
  max,
  busy,
  onSave,
}: {
  value: string;
  min: string;
  max: string;
  busy: boolean;
  onSave: (until: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const valid = draft >= min && draft <= max;
  const save = () => {
    if (!valid) setDraft(value);
    else if (draft !== value) onSave(draft);
  };
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
      {busy && <Loader2 className="text-muted-foreground size-4 animate-spin" />}
      Amortizacija do
      <Input
        type="date"
        className="h-8 w-40"
        value={draft}
        min={min}
        max={max}
        aria-invalid={valid ? undefined : true}
        title="Amortizacija posle ovog datuma se ne uzima u obzir"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && save()}
      />
    </label>
  );
}

/** A column header that sorts the table by its column; a second click turns the order round. */
function SortHead({
  column,
  label,
  sort,
  onSort,
  align = "start",
  rowSpan,
  className,
}: {
  column: SortKey;
  label: string;
  sort: Sort;
  onSort: (key: SortKey) => void;
  align?: "start" | "center" | "end";
  rowSpan?: number;
  className?: string;
}) {
  const active = sort.key === column;
  const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead
      rowSpan={rowSpan}
      className={className}
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        className={cn("flex w-full cursor-pointer items-center gap-1", align === "end" && "justify-end text-end", align === "center" && "justify-center")}
        onClick={() => onSort(column)}
      >
        {label}
        <Icon className={cn("size-3.5 shrink-0", !active && "text-muted-foreground/60")} />
      </button>
    </TableHead>
  );
}

/** One reason why an asset does not agree with the books, in words (a tooltip). */
function problemText(p: AssetProblem): string {
  const reason =
    p.reason === "no_konto"
      ? "konto nije zadat u programu"
      : p.reason === "no_entries"
        ? `nema stavki na kontu ${p.konto}`
        : `konto ${p.konto}`;
  const elsewhere = p.elsewhere.length
    ? `; stavke na drugim kontima: ${p.elsewhere.map((e) => `${e.konto} (saldo ${formatAmount(e.saldo)})`).join(", ")}`
    : "";
  return `${KIND_LABELS[p.kind]}: ${reason}${p.difference != null ? `, razlika ${signed(p.difference)}` : ""}${elsewhere}`;
}

/**
 * Predzaključne radnje, subtab "Pregled sredstava" (user, 2026-12-19): TiM ERP's fixed assets
 * register, stored and read again once a day or on "Preuzmi ponovo" (the hook lives in PreClosingPage);
 * a loading indicator while TiM ERP is read, the assets shown as they come.
 */
export function PreClosingAssets({
  year,
  row,
  data,
  focus,
  refreshing,
  onRefresh,
}: {
  year: number;
  row: number;
  data: ReturnType<typeof useTimAssets>;
  focus: string | null; // the asset to bring into sight and mark
  refreshing: boolean; // the register and the financial state are being read anew
  onRefresh: () => Promise<void>;
}) {
  const { assets, totals, total, loading: reading, error, fetchedAt, fetchedBy, complete } = data;
  // The comparison waits for the financial state too, so it is made once, with both new.
  const loading = reading || refreshing;
  const [query, setQuery] = useViewState("assets-search", "");
  const isFocus = (a: FixedAsset) => focus !== null && a.sifra.trim() === focus.trim();
  // A written-off asset to be shown needs the filter that has it.
  const [show, setShow] = useViewState<Show>("assets-show", () => (assets.some((a) => isFocus(a) && a.datum_otpisa) ? "all" : "active"));
  const [grouped, setGrouped] = useViewState("assets-grouped", true);
  // The assets of the filter; the totals are theirs too.
  const listed = assets.filter((a) => inFilter(a, show));
  const recon = useAssetsReconciliation(year, row, !loading && complete, fetchedAt);
  const books = recon.state?.by_asset ?? {};
  // Brought into sight at once, and again when the comparison has put the rows in their final order.
  const focusRow = useRef<HTMLTableRowElement>(null);
  const placed = useRef(useReturned()); // come back to: the table returns to where it was
  const settled = recon.state !== null && !recon.loading;
  useEffect(() => {
    if (focus === null || placed.current) return;
    focusRow.current?.scrollIntoView({ block: "center" });
    placed.current = settled;
  }, [focus, settled]);
  // The program's values without unbooked calculations (user, 2026-12-19); TIM's own until compared.
  const prog = (a: (typeof assets)[number]) => {
    const b = books[a.sifra];
    return {
      nabavna: b?.program_nabavna ?? a.nabavna_vrednost,
      ispravka: b?.program_ispravka ?? a.ispravka_vrednosti,
      sadasnja: b?.program_sadasnja ?? a.trenutna_vrednost,
      excluded: b?.excluded ?? [],
    };
  };
  const excludedNote = (a: (typeof assets)[number]) =>
    prog(a)
      .excluded.map(
        (e) =>
          `Bez neproknjiženog obračuna ${e.vrsta ?? ""} od ${(e.datum ?? "").split("-").reverse().join(".")}.: ${formatAmount(e.ispravka || e.nabavna)}`,
      )
      .join("\n");
  const [assetCard, setAssetCard] = useState<AssetBooksTarget | null>(null);
  const [programCard, setProgramCard] = useState<AssetProgramTarget | null>(null);
  // The asset's register card and books side by side, for a chosen year (user, 2026-12-22).
  const [yearCard, setYearCard] = useState<FixedAsset | null>(null);
  // Suggested corrections (user, 2026-12-20): of every asset, or opened from one asset's row.
  const [fix, setFix] = useState<{ only: string | null } | null>(null);
  const canFix = recon.state !== null && !loading && !recon.loading && !recon.savingUntil;
  const off = (a: number | null | undefined, b: number | null | undefined) =>
    a != null && b != null && Math.abs(a - b) >= 0.005;
  // Each of the program's three values opens the asset's calculation items (user, 2026-12-20).
  const programAmount = (a: FixedAsset, kind: "nabavna" | "ispravka" | "sadasnja") => (
    <button
      type="button"
      className="cursor-pointer tabular-nums underline-offset-2 hover:underline"
      onClick={() => setProgramCard({ sifra: a.sifra, naziv: a.naziv, items: books[a.sifra]?.items ?? [] })}
    >
      {formatAmount(prog(a)[kind] ?? 0)}
    </button>
  );
  // The asset's balance on its konto (financial books), red when it differs from the program.
  const bookCell = (
    asset: (typeof assets)[number],
    value: number | null | undefined,
    program: number | null | undefined,
    last = false,
  ) => (
    <TableCell
      className={cn(
        "text-end tabular-nums",
        last ? "border-r-4" : "border-r",
        off(value, program) && "bg-destructive/10 text-destructive font-semibold",
      )}
      title={off(value, program) ? `Razlika ${formatAmount((value ?? 0) - (program ?? 0))}` : undefined}
    >
      {value == null ? (
        recon.loading ? (
          <Loader2 className="text-muted-foreground ml-auto size-3.5 animate-spin" />
        ) : (
          <span className="text-muted-foreground">-</span>
        )
      ) : (
        <button
          type="button"
          className="cursor-pointer tabular-nums underline-offset-2 hover:underline"
          title={off(value, program) ? undefined : "Stanje sredstva na kontima"}
          onClick={() =>
            setAssetCard({
              sifra: asset.sifra,
              naziv: asset.naziv,
              kontoNabavna: asset.konta?.nabavna_vrednost ?? null,
              kontoIspravka: asset.konta?.ispravka_vrednosti ?? null,
              nabavna: prog(asset).nabavna,
              ispravka: prog(asset).ispravka,
              sadasnja: prog(asset).sadasnja,
              excludedNote: excludedNote(asset) || null,
            })
          }
        >
          {formatAmount(value)}
        </button>
      )}
    </TableCell>
  );
  // Present value in the books = purchase value - depreciation (known when both are).
  const bookPresent = (sifra: string) => {
    const b = books[sifra];
    return b?.nabavna != null && b?.ispravka != null ? Math.round((b.nabavna - b.ispravka) * 100) / 100 : null;
  };
  // Does the row of the program agree with the books (user, 2026-12-19)? A check, "Ne slaže se" with
  // the reasons as its tooltip, or "-" while the books are not known.
  const linkCell = (a: FixedAsset) => {
    const b = books[a.sifra];
    return (
      <TableCell className="text-center" title={b?.problems.map(problemText).join("\n") || undefined}>
        {b?.status === "off" ? (
          // Opens the suggested correction; a written-off asset has none.
          <button
            type="button"
            className="text-destructive inline-flex items-center gap-1 text-xs font-semibold underline-offset-2 not-disabled:cursor-pointer not-disabled:hover:underline"
            disabled={!canFix || Boolean(a.datum_otpisa)}
            onClick={() => setFix({ only: a.sifra })}
          >
            <TriangleAlert className="size-4" />
            Ne slaže se
          </button>
        ) : b?.status === "ok" ? (
          <CheckCircle2 className="text-success mx-auto size-4" aria-label="Slaže se" />
        ) : recon.loading ? (
          <Loader2 className="text-muted-foreground mx-auto size-3.5 animate-spin" />
        ) : (
          <span className="text-muted-foreground">-</span>
        )}
      </TableCell>
    );
  };
  // Razlika (user, 2026-12-20): books - program of each value that differs. Not one net amount: a
  // purchase value and a depreciation off by the same amount would show 0,00.
  const differences = (a: FixedAsset) =>
    (books[a.sifra]?.problems ?? []).flatMap((p) =>
      p.difference == null ? [] : [{ kind: p.kind, amount: p.difference }],
    );
  const differenceLines = (items: { kind: AssetProblem["kind"]; amount: number }[]) =>
    items.map((d) => (
      <div key={d.kind} className="text-destructive flex flex-wrap justify-between gap-x-2 font-semibold">
        <span className="font-normal">{d.kind === "nabavna" ? "Nabavna" : "Ispravka"}</span>
        <span>{signed(d.amount)}</span>
      </div>
    ));
  const differenceCell = (a: FixedAsset) => {
    const items = differences(a);
    return (
      <TableCell className="border-r text-end tabular-nums">
        {items.length > 0 ? (
          differenceLines(items)
        ) : books[a.sifra]?.status === "ok" ? (
          formatAmount(0)
        ) : (
          <span className="text-muted-foreground">-</span>
        )}
      </TableCell>
    );
  };

  // Both rates are marked when they differ (user, 2026-12-20): golden when the book rate is below the
  // tax rate, red (more severe) when it is above. No rate counts as 0 (land has neither).
  const rateGap = (a: FixedAsset) => {
    const gap = (a.procenat_amortizacije ?? 0) - (a.poreski_procenat ?? 0);
    return Math.abs(gap) < 0.005 ? 0 : gap;
  };
  const rateMark = (a: FixedAsset) =>
    rateGap(a) > 0
      ? "bg-destructive/20 text-destructive font-bold"
      : rateGap(a) < 0 && "bg-brand-accent/25 font-semibold";
  const rateNote = (a: FixedAsset) =>
    rateGap(a) > 0
      ? "Knjigovodstvena stopa je veća od poreske"
      : rateGap(a) < 0
        ? "Knjigovodstvena stopa je manja od poreske"
        : undefined;

  const [sort, setSort] = useViewState<Sort>("assets-sort", DEFAULT_SORT);
  const sortBy = (key: SortKey) =>
    setSort({ key, dir: sort.key === key && sort.dir === "asc" ? "desc" : "asc" });
  const sortValue = (a: FixedAsset): string | number | null => {
    switch (sort.key) {
      case "sifra":
        return a.sifra;
      case "naziv":
        return a.naziv;
      case "stopa":
        return a.procenat_amortizacije ?? null;
      case "poreska_stopa":
        return a.poreski_procenat ?? null;
      case "nabavna":
      case "ispravka":
      case "sadasnja":
        return prog(a)[sort.key] ?? 0;
      case "knjige_nabavna":
        return books[a.sifra]?.nabavna ?? null;
      case "knjige_ispravka":
        return books[a.sifra]?.ispravka ?? null;
      case "knjige_sadasnja":
        return bookPresent(a.sifra);
      case "razlika": {
        // By the size of the difference, whichever its sign.
        const items = differences(a);
        if (!items.length) return books[a.sifra]?.status === "ok" ? 0 : null;
        return items.reduce((sum, d) => sum + Math.abs(d.amount), 0);
      }
      case "veza": {
        // Not agreeing (below 0, the larger difference first), not known, agreeing.
        const b = books[a.sifra];
        if (b?.status === "off") return -1 - b.problems.reduce((sum, p) => sum + Math.abs(p.difference ?? 0), 0);
        return b?.status === "ok" ? 1 : 0;
      }
    }
  };
  const needle = searchText(query);
  const shown = listed
    .filter((a) => !needle || matches(needle, [a.sifra, a.naziv]))
    .map((asset) => ({ asset, value: sortValue(asset) }))
    .sort((x, y) => {
      // Empty values stay last in both orders; equal ones keep the register's order.
      if (x.value == null || y.value == null) return Number(x.value == null) - Number(y.value == null);
      const order =
        typeof x.value === "number" && typeof y.value === "number"
          ? x.value - y.value
          : collator.compare(String(x.value), String(y.value));
      return sort.dir === "asc" ? order : -order;
    })
    .map((entry) => entry.asset);

  // The amount cells of a totals row (a konto's, or the whole filter's): program, books, Razlika.
  const totalCells = (list: FixedAsset[]) => {
    const sum = (value: (a: FixedAsset) => number | null | undefined) =>
      Math.round(list.reduce((s, a) => s + (value(a) ?? 0), 0) * 100) / 100;
    const program = [sum((a) => prog(a).nabavna), sum((a) => prog(a).ispravka), sum((a) => prog(a).sadasnja)];
    const nabavna = sum((a) => books[a.sifra]?.nabavna);
    const ispravka = sum((a) => books[a.sifra]?.ispravka);
    const konta = [nabavna, ispravka, Math.round((nabavna - ispravka) * 100) / 100];
    const razlika = (["nabavna", "ispravka"] as const)
      .map((kind) => ({
        kind,
        amount: sum((a) => differences(a).reduce((s, d) => s + (d.kind === kind ? d.amount : 0), 0)),
      }))
      .filter((d) => d.amount !== 0);
    return (
      <>
        {[...program, ...konta].map((value, i) => (
          <TableCell
            key={i}
            className={cn(
              "text-end font-semibold tabular-nums",
              i % 3 === 2 ? "border-r-4" : "border-r",
              i >= 3 && recon.state && off(value, program[i - 3]) && "text-destructive",
            )}
          >
            {i >= 3 && !recon.state ? "-" : formatAmount(value)}
          </TableCell>
        ))}
        <TableCell className="border-r text-end tabular-nums">{differenceLines(razlika)}</TableCell>
      </>
    );
  };

  // Per konto of the purchase value (user, 2026-12-20), in the konto's order, without a konto last;
  // the chosen order holds inside a group.
  const kontoOf = (a: FixedAsset) => a.konta?.nabavna_vrednost?.trim() ?? "";
  const kontoNames = new Map(recon.state?.rows.filter((r) => r.kind === "nabavna").map((r) => [r.konto, r.name]));
  const groups = grouped
    ? [...new Set(shown.map(kontoOf))]
        .sort((x, y) => (!x || !y ? Number(!x) - Number(!y) : x < y ? -1 : x > y ? 1 : 0))
        .map((konto) => ({ konto, members: shown.filter((a) => kontoOf(a) === konto) }))
    : [{ konto: null, members: shown }];

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            className="h-8 w-64 pl-8"
            placeholder="Pretraga sredstava"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {assets.length > 0 && (
          <Tabs value={show} onValueChange={(v) => setShow(v as Show)}>
            <TabsList className="h-8" aria-label="Prikaz sredstava">
              {FILTERS.map((f) => (
                <TabsTrigger key={f.value} value={f.value} className="text-xs">
                  {f.label}
                  <span className="text-muted-foreground tabular-nums">
                    ({assets.filter((a) => inFilter(a, f.value)).length})
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}
        {assets.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox checked={grouped} onCheckedChange={(v) => setGrouped(v === true)} />
            Grupiši po kontu
          </label>
        )}
        {reading && !refreshing && (
          <span className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Učitavanje osnovnih sredstava iz TiM ERP-a
            {total !== null ? ` (${assets.length} od ${total})` : "…"}
          </span>
        )}
        {!loading && recon.loading && (
          <span className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            {recon.fetching ? `Preuzimanje stanja konta ${recon.fetching} iz finansija…` : "Poređenje sa finansijama…"}
          </span>
        )}
        {fetchedAt && !loading && (
          <span className="text-muted-foreground ml-auto text-xs">
            Preuzeto {new Date(fetchedAt).toLocaleString("sr-Latn-RS", { dateStyle: "short", timeStyle: "short" })}
            {fetchedBy ? ` · ${fetchedBy}` : ""}
            {!complete && " · nepotpuno"}
          </span>
        )}
        <Button
          size="sm"
          variant="outline"
          className={fetchedAt && !loading ? "h-8" : "ml-auto h-8"}
          onClick={() => void onRefresh()}
          title="Ponovo čita osnovna sredstva i finansijsko stanje (sintetiku i kartice konta) iz TiM ERP-a"
          disabled={loading}
        >
          <RefreshCw className={loading ? "animate-spin" : undefined} />
          Preuzmi ponovo
        </Button>
        {canFix && assets.some((a) => !a.datum_otpisa && books[a.sifra]?.status === "off") && (
          <Button size="sm" className="h-8" onClick={() => setFix({ only: null })}>
            <Wand2 />
            Predlozi usklađivanja
          </Button>
        )}
        {/* The table as shown: its order and search (user, 2026-12-20). */}
        {recon.state && !loading && !recon.loading && !recon.savingUntil && assets.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="border-chart-1/40 bg-chart-1/10 text-chart-1 hover:bg-chart-1/20 hover:text-chart-1 h-8"
            asChild
          >
            <a
              href={`/api/reporting-years/${year}/companies/${row}/tim-assets/pdf?${new URLSearchParams({ sort: sort.key, dir: sort.dir, q: query.trim(), show, group: String(grouped) })}`}
              target="_blank"
              rel="noreferrer"
            >
              <Printer />
              Štampaj PDF
            </a>
          </Button>
        )}
        {recon.state && (
          <UntilField
            key={recon.state.amortization_until}
            value={recon.state.amortization_until}
            min={recon.state.until_min}
            max={recon.state.until_max}
            busy={recon.savingUntil}
            onSave={(until) => void recon.setUntil(until)}
          />
        )}
      </div>

      {fix && (
        <AssetFixDialog
          year={year}
          row={row}
          only={fix.only}
          onClose={() => setFix(null)}
          onMade={() => void recon.reload()}
        />
      )}
      {programCard && <AssetProgramDialog target={programCard} onClose={() => setProgramCard(null)} />}
      {yearCard && <AssetCardDialog year={year} row={row} asset={yearCard} onClose={() => setYearCard(null)} />}
      {assetCard && (
        <AssetBooksDialog year={year} row={row} target={assetCard} onClose={() => setAssetCard(null)} />
      )}

      {recon.error && (
        <Alert variant="destructive">
          <AlertDescription>{recon.error}</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading && assets.length === 0 ? (
        <div className="grid gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : assets.length === 0 ? (
        !error && <p className="text-muted-foreground py-8 text-center text-sm">Firma nema osnovnih sredstava.</p>
      ) : (
        <div
          data-scroll="assets"
          className="max-h-[calc(100svh-22rem)] overflow-auto rounded-md border"
          // Scrolled by hand: the marked row is not brought back.
          onWheel={() => (placed.current = true)}
          onTouchMove={() => (placed.current = true)}
        >
          {/* Always as wide as the page, never scrolled sideways (user, 2026-12-20): fixed widths in
              percent, long texts wrap. Only on phones it keeps a readable width. */}
          <table className="w-full table-fixed caption-bottom text-xs max-md:min-w-[60rem] [&_td]:px-1 [&_td]:break-words [&_td]:whitespace-normal [&_th]:px-1 [&_th]:whitespace-normal">
            <colgroup>
              <col className="w-[6.6%]" />
              <col className="w-[10.3%]" />
              <col className="w-[5.1%]" />
              <col className="w-[6.2%]" />
              <col className="w-[8.7%]" />
              <col className="w-[8.7%]" />
              <col className="w-[8.7%]" />
              <col className="w-[8.7%]" />
              <col className="w-[8.7%]" />
              <col className="w-[8.7%]" />
              <col className="w-[11.6%]" />
              <col className="w-[8%]" />
            </colgroup>
            <TableHeader className="bg-muted sticky top-0 z-10">
              {/* Two tables side by side (user, 2026-12-19): the fixed assets program, then the
                  financial books (the asset's konta); a thick line between them. */}
              <TableRow>
                {/* What the asset is stands outside the two groups of values (user, 2026-12-20). */}
                <SortHead column="sifra" label="Šifra" sort={sort} onSort={sortBy} rowSpan={2} className="border-r" />
                <SortHead column="naziv" label="Naziv" sort={sort} onSort={sortBy} rowSpan={2} className="border-r" />
                <SortHead column="stopa" label="Stopa" sort={sort} onSort={sortBy} align="end" rowSpan={2} className="border-r" />
                <SortHead column="poreska_stopa" label="Poreska stopa" sort={sort} onSort={sortBy} align="end" rowSpan={2} className="border-r-4" />
                <TableHead colSpan={3} className="border-r-4 border-b text-center font-semibold">
                  Osnovna sredstva (program)
                </TableHead>
                <TableHead colSpan={3} className="bg-brand/10 text-brand border-r-4 border-b text-center font-semibold">
                  Finansijsko knjigovodstvo (konta)
                </TableHead>
                {/* Outside the two groups (user, 2026-12-20). */}
                <SortHead column="razlika" label="Razlika" sort={sort} onSort={sortBy} align="end" rowSpan={2} className="border-r" />
                <SortHead column="veza" label="Veza" sort={sort} onSort={sortBy} align="center" rowSpan={2} />
              </TableRow>
              <TableRow>
                <SortHead column="nabavna" label="Nabavna vrednost" sort={sort} onSort={sortBy} align="end" className="border-r" />
                <SortHead column="ispravka" label="Ispravka vrednosti" sort={sort} onSort={sortBy} align="end" className="border-r" />
                <SortHead column="sadasnja" label="Sadašnja vrednost" sort={sort} onSort={sortBy} align="end" className="border-r-4" />
                <SortHead column="knjige_nabavna" label="Nabavna vrednost" sort={sort} onSort={sortBy} align="end" className="bg-brand/10 border-r" />
                <SortHead column="knjige_ispravka" label="Ispravka vrednosti" sort={sort} onSort={sortBy} align="end" className="bg-brand/10 border-r" />
                <SortHead column="knjige_sadasnja" label="Sadašnja vrednost" sort={sort} onSort={sortBy} align="end" className="bg-brand/10 border-r-4" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.length === 0 && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={12} className="text-muted-foreground py-8 text-center text-sm">
                    Nema osnovnih sredstava za prikaz.
                  </TableCell>
                </TableRow>
              )}
              {groups.map(({ konto, members }) => (
                <Fragment key={konto ?? "all"}>
                  {konto !== null && (
                    <TableRow className="bg-muted hover:bg-muted border-t-2">
                      <TableCell colSpan={4} className="border-r-4 text-sm font-semibold">
                        {konto ? <span className="font-mono">{konto}</span> : "Bez konta"}
                        {kontoNames.get(konto) && ` · ${kontoNames.get(konto)}`}{" "}
                        <span className="text-muted-foreground font-normal">({members.length})</span>
                      </TableCell>
                      {totalCells(members)}
                      <TableCell className="text-destructive text-center font-semibold">
                        {members.some((a) => books[a.sifra]?.status === "off") &&
                          `Ne slaže se: ${members.filter((a) => books[a.sifra]?.status === "off").length}`}
                      </TableCell>
                    </TableRow>
                  )}
                  {members.map((a, i) => (
                    <TableRow
                      key={`${a.sifra}-${i}`}
                      ref={isFocus(a) ? focusRow : undefined}
                      aria-current={isFocus(a) || undefined}
                      className={cn(
                        "even:bg-muted/40",
                        a.datum_otpisa && "opacity-50",
                        isFocus(a) &&
                          "bg-brand/15 hover:bg-brand/20 even:bg-brand/15 outline-brand opacity-100 outline-3 -outline-offset-3",
                      )}
                    >
                      <TableCell className="border-r px-0.5! text-center font-mono text-lg font-semibold tracking-tighter">
                        <span className="flex items-center justify-center">
                          <button
                            type="button"
                            className="cursor-pointer underline-offset-2 hover:underline"
                            title="Kartica OS i finansijsko stanje"
                            onClick={() => setYearCard(a)}
                          >
                            {a.sifra}
                          </button>
                          <CopyButton value={a.sifra} label="Kopiraj šifru" />
                        </span>
                      </TableCell>
                      <TableCell className="border-r text-sm font-bold whitespace-normal">
                        <button
                          type="button"
                          className="cursor-pointer text-start underline-offset-2 hover:underline"
                          title="Kartica OS i finansijsko stanje"
                          onClick={() => setYearCard(a)}
                        >
                          {a.naziv}
                        </button>
                        {a.datum_otpisa && (
                          <span className="block text-xs font-normal">
                            Otpisano {a.datum_otpisa.slice(0, 10).split("-").reverse().join(".")}.
                          </span>
                        )}
                      </TableCell>
                      <TableCell className={cn("border-r text-end tabular-nums", rateMark(a))} title={rateNote(a)}>
                        {a.procenat_amortizacije != null ? `${formatAmount(a.procenat_amortizacije)} %` : "-"}
                      </TableCell>
                      <TableCell className={cn("border-r-4 text-end tabular-nums", rateMark(a))} title={rateNote(a)}>
                        {a.poreski_procenat != null ? `${formatAmount(a.poreski_procenat)} %` : "-"}
                      </TableCell>
                      <TableCell className="border-r text-end tabular-nums">{programAmount(a, "nabavna")}</TableCell>
                      <TableCell className="border-r text-end tabular-nums" title={excludedNote(a) || undefined}>
                        {/* Unbooked calculations left out (user, 2026-12-19): a mark with the details. */}
                        {prog(a).excluded.length > 0 && (
                          <span className="text-muted-foreground mr-1 align-super text-[10px]">*</span>
                        )}
                        {programAmount(a, "ispravka")}
                      </TableCell>
                      <TableCell className="border-r-4 text-end font-medium tabular-nums">
                        {programAmount(a, "sadasnja")}
                      </TableCell>
                      {bookCell(a, books[a.sifra]?.nabavna, prog(a).nabavna)}
                      {bookCell(a, books[a.sifra]?.ispravka, prog(a).ispravka)}
                      {bookCell(a, bookPresent(a.sifra), prog(a).sadasnja, true)}
                      {differenceCell(a)}
                      {linkCell(a)}
                    </TableRow>
                  ))}
                </Fragment>
              ))}
            </TableBody>
            {totals && !query.trim() && (
              <TableFooter className="bg-muted sticky bottom-0">
                <TableRow>
                  <TableCell colSpan={4} className="border-r-4 font-semibold">
                    Ukupno ({listed.length})
                  </TableCell>
                  {totalCells(listed)}
                  <TableCell />
                </TableRow>
              </TableFooter>
            )}
          </table>
        </div>
      )}
    </div>
  );
}
