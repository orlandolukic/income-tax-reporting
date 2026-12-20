import type { ReactNode } from "react";
import { Link } from "react-router";
import { ArrowRight, TriangleAlert } from "lucide-react";
import { stepUrl } from "@/components/CompanySteps";
import { formatDateTime } from "@/components/Pb1ReportHistory";
import { formatAmount } from "@/components/TimAccounts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DepreciationOverview } from "@/hooks/use-pb1-depreciation";
import { cn } from "@/lib/utils";

export type DepreciationPart = "book" | "tax";

const day = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join(".") + "." : "-");
const isDepreciation = (kind: string) => kind.trim().toLowerCase() === "amortizacija";

/**
 * Overview of a depreciation line of the Poreski bilans (user, 2026-12-20): opened by a click on the
 * line's Ostvareni iznosi. Where the amount comes from in Predzaključne radnje (the book depreciation
 * calculations; the tax depreciation by form), the comparison of the two lines, and links to the tabs
 * where they are made. The value is written into the form automatically (app/pb1_depreciation.py).
 */
export function Pb1DepreciationDialog({
  year,
  row,
  data,
  part,
  onClose,
}: {
  year: number;
  row: number;
  data: DepreciationOverview;
  part: DepreciationPart | null;
  onClose: () => void;
}) {
  const { book, tax } = data;
  const base = `${stepUrl(year, row, "predzakljucne")}?tab=sredstva`;
  const depreciation = book.calculations.filter((c) => isDepreciation(c.vrsta));
  const others = book.calculations.filter((c) => !isDepreciation(c.vrsta));
  const unbooked = book.calculations.filter((c) => !(c.status ?? "").trim().toLowerCase().startsWith("knji")).length;

  return (
    <Dialog open={part !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Amortizacija u poreskom bilansu</DialogTitle>
          <DialogDescription>
            Iznosi se upisuju automatski iz predzaključnih radnji, posle svakog obračuna ili osvežavanja.
          </DialogDescription>
        </DialogHeader>

        <dl className="grid gap-3 sm:grid-cols-3">
          <Figure active={part === "book"} label={`Red ${book.line} · knjigovodstvena`} value={book.value} />
          <Figure active={part === "tax"} label={`Red ${tax.line} · poreski priznata`} value={tax.value} />
          <Figure
            label="Razlika (uvećava osnovicu)"
            value={data.difference}
            tone={data.difference === null ? undefined : data.difference > 0 ? "up" : data.difference < 0 ? "down" : undefined}
          />
        </dl>
        {data.difference !== null && (
          <p className="text-muted-foreground text-sm">
            {data.difference > 0
              ? `Knjigovodstvena amortizacija je veća od poreski priznate za ${formatAmount(data.difference)}: poreska osnovica se povećava za taj iznos.`
              : data.difference < 0
                ? `Poreski priznata amortizacija je veća od knjigovodstvene za ${formatAmount(-data.difference)}: poreska osnovica se smanjuje za taj iznos.`
                : "Knjigovodstvena i poreski priznata amortizacija su jednake: poreska osnovica se ne menja."}
          </p>
        )}
        {data.warnings.map((w) => (
          <Alert key={w}>
            <TriangleAlert />
            <AlertDescription>{w}</AlertDescription>
          </Alert>
        ))}

        <Section
          active={part === "book"}
          title={`Knjigovodstvena amortizacija (red ${book.line})`}
          link={`${base}&subtab=amortizacija`}
          linkLabel="Otvori knjigovodstvenu amortizaciju"
          meta={book.fetched_at ? `Preuzeto ${formatDateTime(book.fetched_at)}${book.fetched_by ? ` · ${book.fetched_by}` : ""}` : null}
        >
          {!book.stored ? (
            <Empty>Obračuni amortizacije još nisu preuzeti iz TiM ERP-a.</Empty>
          ) : book.calculations.length === 0 ? (
            <Empty>U TiM ERP-u nema obračuna amortizacije za {year}. godinu.</Empty>
          ) : (
            <>
              {unbooked > 0 && (
                <p className="text-destructive text-sm">Nije proknjiženo obračuna: {unbooked}. U poreski bilans ulaze svi obračuni amortizacije.</p>
              )}
              <div className="overflow-auto rounded-md border">
                <table className="w-full table-fixed text-sm">
                  <TableHeader className="bg-muted">
                    <TableRow>
                      <TableHead className="w-[18%] border-r">Datum</TableHead>
                      <TableHead className="border-r">Vrsta</TableHead>
                      <TableHead className="w-[22%] border-r">Status</TableHead>
                      <TableHead className="w-[16%] border-r">Nalog</TableHead>
                      <TableHead className="w-[20%] text-end">Iznos</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...depreciation, ...others].map((c, i) => (
                      <TableRow key={i} className={cn(!isDepreciation(c.vrsta) && "text-muted-foreground")}>
                        <TableCell className="border-r tabular-nums">{day(c.datum)}</TableCell>
                        <TableCell className="border-r whitespace-normal">
                          {c.vrsta}
                          {!isDepreciation(c.vrsta) && <span className="text-xs"> (ne ulazi u zbir)</span>}
                        </TableCell>
                        <TableCell className="border-r whitespace-normal">{c.status ?? "-"}</TableCell>
                        <TableCell className="border-r tabular-nums">{c.nalog ?? "-"}</TableCell>
                        <TableCell className="text-end tabular-nums">{formatAmount(c.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter className="bg-muted">
                    <TableRow>
                      <TableCell colSpan={4} className="border-r font-semibold">Ukupno amortizacija ({depreciation.length})</TableCell>
                      <TableCell className="text-end font-semibold tabular-nums">{formatAmount(book.value ?? 0)}</TableCell>
                    </TableRow>
                  </TableFooter>
                </table>
              </div>
            </>
          )}
        </Section>

        <Section
          active={part === "tax"}
          title={`Poreska amortizacija (red ${tax.line})`}
          link={`${base}&subtab=poreska`}
          linkLabel="Otvori poresku amortizaciju"
          meta={tax.fetched_at ? `Preuzeto ${formatDateTime(tax.fetched_at)}${tax.fetched_by ? ` · ${tax.fetched_by}` : ""}` : null}
        >
          {!tax.stored ? (
            <Empty>Poreska amortizacija još nije preuzeta iz TiM ERP-a.</Empty>
          ) : !tax.made ? (
            <Empty>U TiM ERP-u nema obračuna poreske amortizacije za {year}. godinu.</Empty>
          ) : (
            <dl className="divide-y rounded-md border text-sm">
              <Line label="OA-1 · I grupa, nekretnine" value={tax.oa1} />
              <Line label="OA · grupe II do V" value={tax.oa} />
              <Line label="POA · sredstva stečena od 2019. (priznato)" value={tax.poa} />
              <Line label="Ukupno poreski priznata amortizacija" value={tax.value ?? 0} strong />
              <Line label="Poreska amortizacija po obračunu (pre ograničenja POA)" value={tax.tax_total} muted />
            </dl>
          )}
        </Section>
      </DialogContent>
    </Dialog>
  );
}

function Figure({ label, value, active, tone }: { label: string; value: number | null; active?: boolean; tone?: "up" | "down" }) {
  return (
    <div className={cn("bg-card rounded-lg border px-4 py-3", active && "border-brand bg-brand/10 border-2")}>
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd
        className={cn(
          "mt-1 text-xl font-bold tabular-nums",
          tone === "up" && "text-destructive",
          tone === "down" && "text-success",
          active && "text-brand",
        )}
      >
        {value === null ? "-" : formatAmount(value)}
      </dd>
    </div>
  );
}

function Section({
  title,
  link,
  linkLabel,
  meta,
  active,
  children,
}: {
  title: string;
  link: string;
  linkLabel: string;
  meta: string | null;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <section className={cn("grid gap-2 rounded-lg border p-3", active && "border-brand")}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{title}</h3>
        {active && <Badge className="bg-brand text-brand-foreground">Izabrano polje</Badge>}
        <Button asChild variant="outline" size="sm" className="ms-auto">
          <Link to={link}>
            {linkLabel}
            <ArrowRight />
          </Link>
        </Button>
      </div>
      {meta && <p className="text-muted-foreground text-xs">{meta}</p>}
      {children}
    </section>
  );
}

function Line({ label, value, strong, muted }: { label: string; value: number; strong?: boolean; muted?: boolean }) {
  return (
    <div className={cn("grid grid-cols-[1fr_auto] gap-3 px-3 py-1.5", strong && "bg-brand/5 font-semibold", muted && "text-muted-foreground")}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{formatAmount(value)}</dd>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground rounded-md border border-dashed px-3 py-2 text-sm">{children}</p>;
}
