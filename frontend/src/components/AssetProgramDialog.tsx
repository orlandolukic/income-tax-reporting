import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAmount } from "@/components/TimAccounts";
import type { ProgramItem } from "@/hooks/use-assets-reconciliation";
import { cn } from "@/lib/utils";

export type AssetProgramTarget = { sifra: string; naziv: string; items: ProgramItem[] };

const day = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join(".") + "." : "-");

/**
 * The asset's calculation items in the fixed assets program (user, 2026-12-19): opened from the
 * program's Ispravka vrednosti. Each item with the status of its calculation in TiM ERP; an item of
 * a calculation that is not booked is struck through and not counted.
 */
export function AssetProgramDialog({ target, onClose }: { target: AssetProgramTarget; onClose: () => void }) {
  const total = (kind: "nabavna" | "ispravka", onlyCounted: boolean) =>
    Math.round(target.items.filter((i) => !onlyCounted || i.counted).reduce((s, i) => s + i[kind], 0) * 100) / 100;
  const anyLeftOut = target.items.some((i) => !i.counted);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            <span className="font-mono">{target.sifra}</span> · {target.naziv}
          </DialogTitle>
          <DialogDescription>Stavke obračuna u programu osnovnih sredstava.</DialogDescription>
        </DialogHeader>

        {target.items.length === 0 ? (
          <p className="text-muted-foreground text-sm">Sredstvo nema stavki obračuna.</p>
        ) : (
          <div className="overflow-auto rounded-md border">
            <table className="w-full table-fixed text-sm">
              <colgroup>
                <col className="w-[16%]" />
                <col className="w-[24%]" />
                <col className="w-[20%]" />
                <col className="w-[20%]" />
                <col className="w-[20%]" />
              </colgroup>
              <TableHeader className="bg-muted">
                <TableRow>
                  <TableHead className="border-r">Datum</TableHead>
                  <TableHead className="border-r">Vrsta</TableHead>
                  <TableHead className="border-r">Status obračuna</TableHead>
                  <TableHead className="border-r text-end">Nabavna vrednost</TableHead>
                  <TableHead className="text-end">Ispravka vrednosti</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {target.items.map((i, n) => (
                  <TableRow key={n} className={cn(!i.counted && "text-muted-foreground")}>
                    <TableCell className="border-r tabular-nums">{day(i.datum)}</TableCell>
                    <TableCell className="border-r whitespace-normal">{i.vrsta ?? "-"}</TableCell>
                    <TableCell className="border-r">
                      {i.status ? (
                        <Badge
                          variant="outline"
                          className={cn(
                            i.counted ? "border-success/40 text-success" : "border-destructive/40 text-destructive",
                          )}
                        >
                          {i.status}
                          {!i.counted && " · ne računa se"}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </TableCell>
                    <TableCell className={cn("border-r text-end tabular-nums", !i.counted && "line-through")}>
                      {formatAmount(i.nabavna)}
                    </TableCell>
                    <TableCell className={cn("text-end tabular-nums", !i.counted && "line-through")}>
                      {formatAmount(i.ispravka)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                {anyLeftOut && (
                  <TableRow>
                    <TableCell colSpan={3} className="text-muted-foreground border-r">
                      Sve stavke
                    </TableCell>
                    <TableCell className="text-muted-foreground border-r text-end tabular-nums">
                      {formatAmount(total("nabavna", false))}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-end tabular-nums">
                      {formatAmount(total("ispravka", false))}
                    </TableCell>
                  </TableRow>
                )}
                <TableRow>
                  <TableCell colSpan={3} className="border-r font-semibold">
                    {anyLeftOut ? "Ukupno bez neproknjiženih obračuna" : "Ukupno"}
                  </TableCell>
                  <TableCell className="border-r text-end font-semibold tabular-nums">
                    {formatAmount(total("nabavna", true))}
                  </TableCell>
                  <TableCell className="text-end font-semibold tabular-nums">{formatAmount(total("ispravka", true))}</TableCell>
                </TableRow>
              </TableFooter>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
