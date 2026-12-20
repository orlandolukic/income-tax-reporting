import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NalogHover, useOrders } from "@/components/KontoAnalytic";
import { formatAmount } from "@/components/TimAccounts";
import { useAuth } from "@/auth/AuthContext";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";

const logger = getLogger("AssetBooks");

interface BookEntry {
  nalog: string | null;
  dokument: string | null;
  datum: string | null;
  duguje: number;
  potrazuje: number;
  counted: boolean; // false = depreciation after the date set, not in the sums
}

interface BookKonto {
  konto: string;
  name: string;
  entries: BookEntry[];
  duguje: number;
  potrazuje: number;
  saldo: number;
  fetched_at: string;
}

/** The asset as the fixed assets program holds it: its konta and values (shown under the books). */
export type AssetBooksTarget = {
  sifra: string;
  naziv: string;
  kontoNabavna: string | null;
  kontoIspravka: string | null;
  nabavna: number | null;
  ispravka: number | null;
  sadasnja: number | null;
  excludedNote: string | null; // unbooked calculations left out of the program's values
};

const off = (a: number, b: number) => Math.abs(a - b) >= 0.005;

/** Two rows under a book total (user, 2026-12-19): the program's value in the Saldo column, and the
 * difference books - program when there is one. `program` is in the Saldo's sign (credit negative). */
function ProgramRows({ program, books, label }: { program: number; books: number; label: string }) {
  return (
    <>
      <TableRow className="hover:bg-transparent">
        <TableCell colSpan={5} className="text-muted-foreground border-r text-sm whitespace-normal">
          {label}
        </TableCell>
        <TableCell className="text-muted-foreground text-end font-medium tabular-nums">{formatAmount(program)}</TableCell>
      </TableRow>
      {off(books, program) && (
        <TableRow className="bg-destructive/10 hover:bg-destructive/10">
          <TableCell colSpan={5} className="text-destructive border-r text-sm font-semibold">
            Razlika (knjige - program)
          </TableCell>
          <TableCell className="text-destructive text-end font-semibold tabular-nums">
            {formatAmount(books - program)}
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

/** The same column widths in every table of the popup, so the amounts line up (user, 2026-12-19). */
const COLUMNS = (
  <colgroup>
    <col className="w-[16%]" />
    <col className="w-[18%]" />
    <col className="w-[15%]" />
    <col className="w-[17%]" />
    <col className="w-[17%]" />
    <col className="w-[17%]" />
  </colgroup>
);

const day = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join(".") + "." : "-");

/**
 * One fixed asset's current state in the financial books (user, 2026-12-19): its entries on every
 * konto whose analytic card is fetched (the asset's analytic), a table per konto with its sums.
 */
export function AssetBooksDialog({
  year,
  row,
  target,
  onClose,
}: {
  year: number;
  row: number;
  target: AssetBooksTarget;
  onClose: () => void;
}) {
  const { markSessionExpired } = useAuth();
  // Resting the mouse on a Nalog shows the order from TiM ERP (user, 2026-12-20).
  const { orders, loadOrder } = useOrders(year, row);
  const [konta, setKonta] = useState<BookKonto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const res = await fetch(
          `/api/reporting-years/${year}/companies/${row}/tim-assets/asset/${encodeURIComponent(target.sifra)}`,
        );
        if (res.status === 401) {
          markSessionExpired();
          return;
        }
        if (!res.ok) {
          const detail = (await res.json().catch(() => null))?.detail;
          if (live) setError(typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`);
          return;
        }
        const body = (await res.json()) as { konta: BookKonto[] };
        if (live) setKonta(body.konta);
      } catch (err) {
        logger.error("Reading the asset's books failed", err);
        if (live) setError("Server nije dostupan.");
      }
    })();
    return () => {
      live = false;
    };
  }, [year, row, target.sifra, markSessionExpired]);

  // The running balance of a konto up to entry i, and a sum over every konto.
  const running = (k: BookKonto, i: number) =>
    Math.round(k.entries.slice(0, i + 1).reduce((s, e) => s + (e.counted ? e.duguje - e.potrazuje : 0), 0) * 100) / 100;
  const sum = (pick: (k: BookKonto) => number) =>
    Math.round((konta ?? []).reduce((s, k) => s + pick(k), 0) * 100) / 100;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            <span className="font-mono">{target.sifra}</span> · {target.naziv}
          </DialogTitle>
          <DialogDescription>Stanje osnovnog sredstva na kontima u finansijskom knjigovodstvu.</DialogDescription>
          {target.excludedNote && (
            <p className="text-muted-foreground text-xs whitespace-pre-line">
              Vrednosti iz programa ne sadrže neproknjižene obračune amortizacije.{"\n"}
              {target.excludedNote}
            </p>
          )}
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {!konta && !error && (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Učitavanje…
          </p>
        )}
        {konta && konta.length === 0 && (
          <p className="text-muted-foreground text-sm">Sredstvo nema stavki na preuzetim kontima.</p>
        )}

        <div className="grid gap-4">
          {konta?.map((k) => (
            <div key={k.konto} className="overflow-auto rounded-md border">
              <table className="w-full table-fixed caption-bottom text-sm">
                {COLUMNS}
                <TableHeader className="bg-muted">
                  <TableRow>
                    <TableHead colSpan={3} className="text-foreground font-semibold whitespace-normal">
                      Konto <span className="font-mono">{k.konto}</span> · {k.name}
                    </TableHead>
                    <TableHead colSpan={3} className="text-end">
                      Saldo{" "}
                      <span className={cn("font-semibold tabular-nums", k.saldo < 0 && "text-destructive")}>
                        {formatAmount(k.saldo)}
                      </span>
                    </TableHead>
                  </TableRow>
                  <TableRow>
                    <TableHead className="border-r">Nalog</TableHead>
                    <TableHead className="border-r">Dokument</TableHead>
                    <TableHead className="border-r">Datum</TableHead>
                    <TableHead className="bg-brand/10 text-brand border-r text-end">Duguje</TableHead>
                    <TableHead className="bg-brand/10 text-brand border-r text-end">Potražuje</TableHead>
                    <TableHead className="bg-brand/10 text-brand text-end">Saldo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {k.entries.map((e, i) => (
                    <TableRow
                      key={i}
                      className={cn(!e.counted && "text-muted-foreground line-through")}
                      title={e.counted ? undefined : "Amortizacija posle izabranog datuma, ne računa se"}
                    >
                      {/* Saldo = the konto's running balance (Duguje - Potražuje) up to this entry. */}
                      <TableCell className="border-r font-mono text-xs">
                        {e.nalog?.trim() ? (
                          <NalogHover
                            nalog={e.nalog.trim()}
                            konto={k.konto}
                            analytic={target.sifra}
                            state={orders[e.nalog.trim()]}
                            onOpen={(n) => void loadOrder(n)}
                          >
                            {e.nalog}
                          </NalogHover>
                        ) : (
                          "-"
                        )}
                      </TableCell>
                      <TableCell className="border-r">{e.dokument ?? "-"}</TableCell>
                      <TableCell className="border-r tabular-nums">{day(e.datum)}</TableCell>
                      <TableCell className="bg-brand/5 border-r text-end tabular-nums">{formatAmount(e.duguje)}</TableCell>
                      <TableCell className="bg-brand/5 border-r text-end tabular-nums">{formatAmount(e.potrazuje)}</TableCell>
                      <TableCell className={cn("bg-brand/5 text-end tabular-nums", running(k, i) < 0 && "text-destructive")}>
                        {formatAmount(running(k, i))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={3} className="border-r font-semibold">
                      Ukupno
                    </TableCell>
                    <TableCell className="border-r text-end font-semibold tabular-nums">{formatAmount(k.duguje)}</TableCell>
                    <TableCell className="border-r text-end font-semibold tabular-nums">{formatAmount(k.potrazuje)}</TableCell>
                    <TableCell className={cn("text-end font-semibold tabular-nums", k.saldo < 0 && "text-destructive")}>
                      {formatAmount(k.saldo)}
                    </TableCell>
                  </TableRow>
                  {k.konto === target.kontoNabavna && target.nabavna != null && (
                    <ProgramRows label="Nabavna vrednost u programu osnovnih sredstava" program={target.nabavna} books={k.saldo} />
                  )}
                  {k.konto === target.kontoIspravka && target.ispravka != null && (
                    <ProgramRows
                      label="Ispravka vrednosti u programu osnovnih sredstava"
                      program={-target.ispravka}
                      books={k.saldo}
                    />
                  )}
                </TableFooter>
              </table>
            </div>
          ))}
          {konta && konta.length > 0 && (
            // Every konto together (user, 2026-12-19).
            <div className="border-brand/40 bg-brand/5 overflow-auto rounded-md border">
              <table className="w-full table-fixed text-sm">
                {COLUMNS}
                <TableBody>
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={3} className="border-r font-semibold whitespace-normal">
                      Ukupno na svim kontima ({konta.length})
                    </TableCell>
                    <TableCell className="border-r text-end font-semibold tabular-nums">
                      {formatAmount(sum((k) => k.duguje))}
                    </TableCell>
                    <TableCell className="border-r text-end font-semibold tabular-nums">
                      {formatAmount(sum((k) => k.potrazuje))}
                    </TableCell>
                    <TableCell
                      className={cn("text-end font-semibold tabular-nums", sum((k) => k.saldo) < 0 && "text-destructive")}
                    >
                      {formatAmount(sum((k) => k.saldo))}
                    </TableCell>
                  </TableRow>
                  {target.sadasnja != null && (
                    <ProgramRows
                      label="Sadašnja vrednost u programu osnovnih sredstava"
                      program={target.sadasnja}
                      books={sum((k) => k.saldo)}
                    />
                  )}
                </TableBody>
              </table>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
