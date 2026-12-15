import {
  Fragment,
  useCallback,
  useEffect,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Info, Loader2, Printer } from "lucide-react";
import { formatAmount } from "@/components/TimAccounts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";

const logger = getLogger("SubmissionTaxTotal");

/**
 * Submission step "Ukupna obaveza za porez" (user, 2026-12-15; PPDG-1S companies only): the
 * specification of the total tax due, PPDG-1S and GPDG. Read only, computed by the backend.
 */
type Item = {
  label: string;
  base: number | null;
  rate: number | null;
  amount: number | null; // null: a line that only leads to the base
};
type Group = { key: string; title: string; items: Item[]; total: number };
type TaxTotal = {
  groups: Group[];
  total: number | null;
  report: "preliminary" | "final";
  wage_year: number | null;
  other_income: number;
  advance: number;
};

async function errorOf(res: Response): Promise<string> {
  const detail = (await res.json().catch(() => null))?.detail;
  return typeof detail === "string"
    ? detail
    : `Greška na serveru (HTTP ${res.status}).`;
}

export function TaxTotalStep({
  year,
  row,
  finishRef,
  onBusy,
  titleSlot,
}: {
  year: number;
  row: number;
  /** "Sledeći korak" calls it: marks the step as finished; false when it can't be. */
  finishRef: RefObject<(() => Promise<boolean>) | null>;
  onBusy: (source: string, label: string | null) => void;
  titleSlot: HTMLDivElement | null; // the step's title row: its controls
}) {
  const base = `/api/reporting-years/${year}/companies/${row}/pb1-submission/gpdg/total`;
  const [data, setData] = useState<TaxTotal | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    onBusy("tax-total", "Sabiranje poreskih obaveza…");
    try {
      const res = await fetch(base);
      if (res.ok) setData((await res.json()) as TaxTotal);
      else setError(await errorOf(res));
    } catch (err) {
      logger.error("Loading the total tax due failed", err);
      setError("Nema veze sa serverom. Pokušajte ponovo.");
    } finally {
      onBusy("tax-total", null);
    }
  }, [base, onBusy]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    finishRef.current = async () => {
      try {
        const res = await fetch(`${base}/done`, { method: "POST" });
        if (res.ok) return true;
        setError(await errorOf(res));
      } catch (err) {
        logger.error("Finishing the total tax due failed", err);
        setError("Nema veze sa serverom. Pokušajte ponovo.");
      }
      return false;
    };
    return () => {
      finishRef.current = null;
    };
  }, [base, finishRef]);

  const alert = error && (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-wrap items-center gap-3">
        {error}
        {!data && (
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Pokušaj ponovo
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
  if (!data)
    return (
      alert || (
        <div className="text-muted-foreground flex items-center gap-2 py-12 text-sm">
          <Loader2 className="size-4 animate-spin" />
          Učitavanje…
        </div>
      )
    );

  const provisional = data.wage_year != null && data.wage_year !== year;
  return (
    <div className="flex flex-col gap-5">
      {alert}
      {titleSlot &&
        data.total != null &&
        createPortal(
          // The PDF opens in a new browser tab, where it is printed or saved (user, 2026-12-15).
          <Button
            variant="outline"
            size="sm"
            className="border-chart-1/40 bg-chart-1/10 text-chart-1 hover:bg-chart-1/20 hover:text-chart-1"
            asChild
          >
            <a href={`${base}/pdf`} target="_blank" rel="noreferrer">
              <Printer />
              Štampaj PDF
            </a>
          </Button>,
          titleSlot,
        )}
      <div className="grid gap-3 sm:grid-cols-3">
        {data.groups.map((g) => (
          <Tile key={g.key} label={g.title} value={g.total} />
        ))}
        {data.total != null && (
          <Tile label="Ukupno za plaćanje" value={data.total} strong />
        )}
      </div>

      {data.total == null && (
        <Alert>
          <AlertDescription>
            Godišnji porez na dohodak građana još nije izračunat: u koraku GPDG
            unesite prosečnu godišnju zaradu.
          </AlertDescription>
        </Alert>
      )}

      <div className="overflow-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted">
            <tr className="[&_th]:border-r [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium [&_th:last-child]:border-r-0">
              <th className="text-start">Porez</th>
              <th className="text-end">Osnovica</th>
              <th className="text-end">Stopa</th>
              <th className="text-end">Iznos poreza</th>
            </tr>
          </thead>
          <tbody className="[&_td]:border-r [&_td]:px-3 [&_td]:py-2 [&_td:last-child]:border-r-0">
            {data.groups.map((g) => (
              <Fragment key={g.key}>
                <tr className="bg-muted/60 border-t font-semibold">
                  <td colSpan={4}>{g.title}</td>
                </tr>
                {g.items.map((item) => (
                  <tr key={item.label} className="border-t">
                    <td className="ps-6!">{item.label}</td>
                    <td className="text-end tabular-nums">
                      {item.base == null ? "—" : formatAmount(item.base)}
                    </td>
                    <td className="text-end tabular-nums">
                      {item.rate == null
                        ? "—"
                        : `${Math.round(item.rate * 100)}%`}
                    </td>
                    <td
                      className={cn(
                        "text-end tabular-nums",
                        (item.amount ?? 0) < 0 && "text-success",
                      )}
                    >
                      {item.amount == null ? "—" : formatAmount(item.amount)}
                    </td>
                  </tr>
                ))}
                <tr className="border-t font-semibold">
                  <td colSpan={3}>Ukupno {g.title}</td>
                  <td className="text-end tabular-nums">
                    {formatAmount(g.total)}
                  </td>
                </tr>
              </Fragment>
            ))}
            {data.total != null && (
              <tr className="bg-brand/10 text-brand border-t-2 text-base font-bold">
                <td colSpan={3}>Ukupna obaveza za porez</td>
                <td className="text-end tabular-nums">
                  {formatAmount(data.total)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="border-brand/30 bg-brand/5 flex gap-3 rounded-lg border p-4 text-sm">
        <Info className="text-brand mt-0.5 size-5 shrink-0" />
        <ul className="flex list-disc flex-col gap-1 ps-4">
          <li>
            Iznosi su iz{" "}
            {data.report === "final" ? "konačnog" : "preliminarnog"} PPDG-1S
            izveštaja i koraka GPDG.
          </li>
          <li>Već uplaćene akontacije nisu oduzete.</li>
          <li>
            Mesečna akontacija za {year + 1}. godinu (
            {formatAmount(data.advance)}) nije deo ove obaveze.
          </li>
          {data.other_income === 0 && (
            <li>
              U koraku GPDG nisu uneti drugi prihodi fizičkog lica: godišnji
              porez je računat samo na prihod od samostalne delatnosti.
            </li>
          )}
          {provisional && (
            <li className="font-medium">
              GPDG je privremen: računat je po prosečnoj zaradi za{" "}
              {data.wage_year}. godinu.
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}

function Tile({
  label,
  value,
  strong,
}: {
  label: string;
  value: number;
  strong?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1 rounded-lg border p-4",
        strong ? "border-brand/50 bg-brand/10" : "bg-muted/40",
      )}
    >
      <span className="text-muted-foreground text-xs font-medium">{label}</span>
      <span
        className={cn(
          "text-2xl font-semibold tabular-nums",
          strong && "text-brand",
        )}
      >
        {formatAmount(value)}
      </span>
    </div>
  );
}
