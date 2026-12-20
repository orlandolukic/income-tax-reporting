import { useEffect, useRef } from "react";
import { AlertTriangle, Check, ListPlus, Loader2 } from "lucide-react";
import { formatAmount } from "@/components/TimAccounts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLoaded } from "@/hooks/use-stages";
import { cn } from "@/lib/utils";
import { useViewState } from "@/lib/view-state";

type Status = "ok" | "missing" | "less" | "more" | "extra" | "no_rate" | "none";
type Reason = "depreciated" | "land" | "written_off" | "later" | "no_value" | "not_in_register";
type CheckRow = {
  sifra: string;
  naziv: string;
  activated: string | null;
  written_off: string | null;
  rate: number | null;
  months: number;
  remaining: number;
  expected: number;
  tim: number;
  difference: number;
  status: Status;
  reason: Reason | null;
};
type CheckData = {
  ready: boolean;
  until: string;
  last_calculation: string | null;
  last_booked: boolean;
  rows: CheckRow[];
  expected: number;
  tim: number;
  tim_unbooked: number;
  rest_of_year: number;
};

const LABELS: Record<Status, string> = {
  ok: "Slaže se",
  missing: "Nedostaje",
  less: "Manje",
  more: "Više",
  extra: "Višak",
  no_rate: "Nema stopu",
  none: "Ne amortizuje se",
};
const REASONS: Record<Reason, string> = {
  depreciated: "Potpuno amortizovano",
  land: "Zemljište",
  written_off: "Otpisano",
  later: "Amortizacija počinje kasnije",
  no_value: "Nema vrednost",
  not_in_register: "Nije u registru osnovnih sredstava",
};
const MONTHS = [
  "januara", "februara", "marta", "aprila", "maja", "juna", "jula", "avgusta", "septembra", "oktobra", "novembra", "decembra",
];

type Filter = "off" | "ok" | "none";
const groupOf = (r: CheckRow): Filter => (r.status === "ok" || r.status === "none" ? r.status : "off");
const formatDate = (iso: string | null) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}.` : "-");

/** A row of an asset: a click shows the asset in Pregled sredstava (user, 2026-12-20). */
export const assetRow = (sifra: string, hasAsset: (sifra: string) => boolean, onOpen: (sifra: string) => void) =>
  hasAsset(sifra)
    ? { className: "group cursor-pointer", title: "Prikaži u pregledu sredstava", onClick: () => onOpen(sifra) }
    : {};

/** The asset's code; a button for the keyboard, its click is the row's. */
export function AssetCode({ sifra, known }: { sifra: string; known: boolean }) {
  if (!known) return <>{sifra}</>;
  return (
    <button type="button" className="text-brand cursor-pointer text-start underline-offset-2 group-hover:underline">
      {sifra}
    </button>
  );
}

/**
 * What should be depreciated against what is in TiM ERP (user, 2026-12-20), asset by asset: the fixed
 * assets register (value, rate, activation) gives the amount the year should have, the calculations what
 * TiM ERP holds. Computed by the backend (app/amortization_check.py) from what was read last.
 * When the year's last calculation does not contain every asset, one more is added in TiM ERP for the
 * same date, its items made automatically; the existing ones stay as they are (user, 2026-12-20).
 */
export function DepreciationCheck({
  year,
  row,
  version,
  assetsReading,
  disabled,
  adding,
  onAddMissing,
  hasAsset,
  onOpenAsset,
}: {
  year: number;
  row: number;
  version: string; // changes when the register or the calculations were read again
  assetsReading: boolean; // the register is being read from TiM ERP
  disabled: boolean; // something is under way in TiM ERP
  adding: boolean;
  onAddMissing: () => Promise<boolean>;
  hasAsset: (sifra: string) => boolean;
  onOpenAsset: (sifra: string) => void;
}) {
  const [month, setMonth] = useViewState<number | null>("check-month", null); // null = the last calculation's month
  const [filter, setFilter] = useViewState<Filter | null>("check-filter", null); // null = what needs attention first
  const { data, error, reload } = useLoaded<CheckData>(
    `/api/reporting-years/${year}/companies/${row}/tim-amortization/check${month ? `?month=${month}` : ""}`,
  );
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    void reload();
  }, [version, reload]);

  if (error)
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!data || (!data.ready && assetsReading))
    return (
      <div className="grid gap-2">
        {assetsReading && <p className="text-muted-foreground text-sm">Osnovna sredstva se čitaju iz TiM ERP-a…</p>}
        <Skeleton className="h-48 w-full" />
      </div>
    );
  if (!data.ready)
    return (
      <p className="text-muted-foreground text-sm">
        Poređenje sa osnovnim sredstvima nije moguće dok se cela evidencija ne pročita iz TiM ERP-a.
      </p>
    );

  const count = (f: Filter) => data.rows.filter((r) => groupOf(r) === f).length;
  const shownFilter = filter ?? (count("off") > 0 ? "off" : "ok");
  // The largest difference first; what agrees or isn't depreciated keeps the register's order.
  const rows = data.rows
    .filter((r) => groupOf(r) === shownFilter)
    .sort((a, b) => (shownFilter === "off" ? Math.abs(b.difference) - Math.abs(a.difference) : 0));
  const sum = (key: "expected" | "tim" | "difference") => rows.reduce((total, r) => total + r[key], 0);
  const difference = data.tim - data.expected;
  const agrees = count("off") === 0;
  const currentMonth = Number(data.until.slice(5, 7));
  const border = "border-r last:border-r-0";
  const short = data.rows.filter((r) => r.status === "missing" || r.status === "less");
  const sameMonth = data.last_calculation?.slice(0, 7) === data.until.slice(0, 7);
  const canAdd = short.length > 0 && sameMonth;
  const hint =
    short.length === 0 || canAdd
      ? null
      : !data.last_calculation
        ? "Za ovu godinu još nema obračuna amortizacije."
        : data.last_calculation < data.until
          ? `Poslednji obračun je od ${formatDate(data.last_calculation)} Za ostatak perioda napravite novu amortizaciju.`
          : null;

  return (
    <section className="bg-card overflow-hidden rounded-lg border">
      <div className="bg-muted/50 flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3">
        <span className="flex items-center gap-2 font-semibold">
          {agrees ? <Check className="text-success size-4" /> : <AlertTriangle className="text-destructive size-4" />}
          Poređenje sa osnovnim sredstvima
        </span>
        <label className="ml-auto flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Do kraja</span>
          <Select value={String(currentMonth)} onValueChange={(v) => setMonth(Number(v))}>
            <SelectTrigger size="sm" className="w-36" aria-label="Do kraja meseca">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MONTHS.map((m, i) => (
                <SelectItem key={m} value={String(i + 1)}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </div>

      <dl className="grid divide-y border-b sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <Figure label="Treba da se amortizuje" value={data.expected}>
          {data.rest_of_year >= 0.005 && `Do kraja godine još ${formatAmount(data.rest_of_year)}`}
        </Figure>
        <Figure label="Amortizovano u TiM ERP-u" value={data.tim}>
          {data.tim_unbooked >= 0.005 && `Od toga nije proknjiženo ${formatAmount(data.tim_unbooked)}`}
        </Figure>
        <Figure label="Razlika" value={difference} tone={Math.abs(difference) < 0.05 && agrees ? "ok" : "off"}>
          {!agrees && `Sredstava za proveru: ${count("off")}`}
        </Figure>
      </dl>

      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Tabs value={shownFilter} onValueChange={(v) => setFilter(v as Filter)}>
          <TabsList>
            <TabsTrigger value="off">Ne slaže se ({count("off")})</TabsTrigger>
            <TabsTrigger value="ok">Slaže se ({count("ok")})</TabsTrigger>
            <TabsTrigger value="none">Ne amortizuje se ({count("none")})</TabsTrigger>
          </TabsList>
        </Tabs>
        {shownFilter === "off" && hint && <p className="text-muted-foreground min-w-60 flex-1 text-sm">{hint}</p>}
        {(canAdd || adding) && (
          <Button size="sm" className="ml-auto" disabled={disabled || assetsReading} onClick={() => void onAddMissing()}>
            {adding ? <Loader2 className="animate-spin" /> : <ListPlus />}
            {adding
              ? "Dodaje se obračun u TiM ERP-u…"
              : `Dodaj obračun od ${formatDate(data.last_calculation)} za ostala sredstva (${short.length})`}
          </Button>
        )}
      </div>

      <div data-scroll="check" className="max-h-[28rem] overflow-auto border-t">
        <table className="w-full table-fixed caption-bottom text-sm">
          <TableHeader className="bg-muted sticky top-0 z-10">
            <TableRow>
              <TableHead className={cn(border, "w-[8%]")}>Šifra</TableHead>
              <TableHead className={border}>Naziv</TableHead>
              <TableHead className={cn(border, "w-[10%]")}>Aktivirano</TableHead>
              <TableHead className={cn(border, "w-[7%] text-end")}>Stopa</TableHead>
              <TableHead className={cn(border, "w-[7%] text-end")}>Meseci</TableHead>
              <TableHead className={cn(border, "w-[12%] text-end")}>Treba</TableHead>
              <TableHead className={cn(border, "w-[12%] text-end")}>U TiM ERP-u</TableHead>
              <TableHead className={cn(border, "w-[12%] text-end")}>Razlika</TableHead>
              <TableHead className={cn(border, "w-[12%]")}>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.sifra} {...assetRow(r.sifra, hasAsset, onOpenAsset)}>
                <TableCell className={cn(border, "font-medium break-words whitespace-normal tabular-nums")}>
                  <AssetCode sifra={r.sifra} known={hasAsset(r.sifra)} />
                </TableCell>
                <TableCell className={cn(border, "break-words whitespace-normal")}>{r.naziv}</TableCell>
                <TableCell className={cn(border, "tabular-nums")}>{formatDate(r.activated)}</TableCell>
                <TableCell className={cn(border, "text-end tabular-nums", r.status === "no_rate" && "bg-destructive/20")}>
                  {r.rate === null ? "-" : `${formatAmount(r.rate).replace(/,?0+$/, "")}%`}
                </TableCell>
                <TableCell className={cn(border, "text-end tabular-nums")}>{r.months || "-"}</TableCell>
                <TableCell className={cn(border, "text-end tabular-nums")}>{formatAmount(r.expected)}</TableCell>
                <TableCell className={cn(border, "text-end tabular-nums")}>{formatAmount(r.tim)}</TableCell>
                <TableCell
                  className={cn(border, "text-end tabular-nums", groupOf(r) === "off" && "text-destructive font-semibold")}
                >
                  {formatAmount(r.difference)}
                </TableCell>
                <TableCell className={cn(border, "text-xs whitespace-normal")}>
                  {groupOf(r) === "off" ? (
                    <Badge
                      variant="outline"
                      className="border-destructive/40 bg-destructive/10 text-destructive"
                      title={r.reason ? REASONS[r.reason] : undefined}
                    >
                      {LABELS[r.status]}
                    </Badge>
                  ) : r.status === "ok" ? (
                    <span className="flex items-center gap-1.5">
                      <Check className="text-success size-4 shrink-0" aria-label={LABELS.ok} />
                      {/* Why it has fewer months than the others. */}
                      {r.reason && <span className="text-muted-foreground">{REASONS[r.reason]}</span>}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{r.reason ? REASONS[r.reason] : LABELS.none}</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="text-muted-foreground py-6 text-center">
                  {shownFilter === "off" ? "Sve što treba da se amortizuje je u TiM ERP-u." : "Nema takvih sredstava."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
          {rows.length > 0 && shownFilter !== "none" && (
            <TableFooter className="bg-muted sticky bottom-0">
              <TableRow>
                <TableCell colSpan={5} className={cn(border, "font-semibold")}>
                  Ukupno ({rows.length})
                </TableCell>
                {(["expected", "tim", "difference"] as const).map((key) => (
                  <TableCell key={key} className={cn(border, "text-end font-semibold tabular-nums")}>
                    {formatAmount(sum(key))}
                  </TableCell>
                ))}
                <TableCell />
              </TableRow>
            </TableFooter>
          )}
        </table>
      </div>
    </section>
  );
}

function Figure({
  label,
  value,
  tone,
  children,
}: {
  label: string;
  value: number;
  tone?: "ok" | "off";
  children?: string | false;
}) {
  return (
    <div className="px-4 py-3">
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd
        className={cn(
          "mt-1 text-xl font-semibold tabular-nums",
          tone === "ok" && "text-success",
          tone === "off" && "text-destructive",
        )}
      >
        {formatAmount(value)}
      </dd>
      {children && <p className="text-muted-foreground mt-0.5 text-xs">{children}</p>}
    </div>
  );
}
