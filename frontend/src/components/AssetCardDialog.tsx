import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { NalogHover, useOrders } from "@/components/KontoAnalytic";
import { formatAmount } from "@/components/TimAccounts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { FixedAsset } from "@/hooks/use-tim-assets";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";

const logger = getLogger("AssetCard");

/**
 * One fixed asset in a chosen year (user, 2026-12-22), opened by a click on its code or name in
 * Pregled sredstava: side by side its card in the fixed assets register (kartica OS) and its state in
 * the financial books for the chosen year (app/asset_card.py). The reporting year comes from what is
 * already stored (the register of Pregled sredstava, the konta's analytic cards); another year, a konto
 * whose card is not stored, and "Osveži iz TiM ERP-a" (`refresh`) are read from TiM ERP. Register items
 * after 31.12. of that year are faded and not counted. What was read is kept while the app is open (`cache`).
 */
type CardItem = { datum: string | null; vrsta: string | null; nabavna: number; ispravka: number; counted: boolean };
type Register = {
  found: boolean;
  asset: Record<string, unknown> & {
    konta?: { nabavna_vrednost: string | null; ispravka_vrednosti: string | null } | null;
    procenat_amortizacije?: number | null;
    datum_aktivacije?: string | null;
    datum_otpisa?: string | null;
  };
  items: CardItem[];
  nabavna: number;
  ispravka: number;
  sadasnja: number;
  from_totals: boolean;
  stored: boolean;
  fetched_at: string;
};
type BookEntry = { nalog: string | null; dokument: string | null; datum: string | null; duguje: number; potrazuje: number };
type BooksKonto = {
  konto: string;
  kind: "nabavna" | "ispravka" | "both";
  name: string;
  entries: BookEntry[];
  duguje: number;
  potrazuje: number;
  saldo: number;
  stored: boolean;
  fetched_at: string | null;
};
type Books = { konta: BooksKonto[] };
type Part<T> = { data: T | null; loading: boolean; error: string | null };

const FIRST_YEAR = 2000;
const cache = new Map<string, unknown>();
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join(".") + "." : "-");
const off = (a: number, b: number) => Math.abs(a - b) >= 0.005;
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("sr-Latn-RS", { dateStyle: "short", timeStyle: "short" }) : "";
const yearOf = (iso: string | null | undefined) => (iso ? Number(iso.slice(0, 4)) || null : null);

async function errorOf(res: Response): Promise<string> {
  const detail = (await res.json().catch(() => null))?.detail;
  return typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`;
}

/** One part read from TiM ERP for the year (kept in `cache`; `force` reads again). */
function usePart<T>(url: string, force: number, onExpired: () => void): Part<T> {
  const [state, setState] = useState<Part<T>>(() => ({ data: (cache.get(url) as T) ?? null, loading: false, error: null }));
  useEffect(() => {
    const kept = cache.get(url) as T | undefined;
    if (kept !== undefined && force === 0) {
      setState({ data: kept, loading: false, error: null });
      return;
    }
    let live = true;
    setState({ data: null, loading: true, error: null });
    void (async () => {
      try {
        const res = await fetch(force > 0 ? `${url}&refresh=true` : url);
        if (res.status === 401) {
          onExpired();
          return;
        }
        if (!res.ok) {
          const error = await errorOf(res);
          if (live) setState({ data: null, loading: false, error });
          return;
        }
        const data = (await res.json()) as T;
        cache.set(url, data);
        if (live) setState({ data, loading: false, error: null });
      } catch (err) {
        logger.error("Reading the asset from TiM ERP failed", err);
        if (live) setState({ data: null, loading: false, error: "Server nije dostupan." });
      }
    })();
    return () => {
      live = false;
    };
  }, [url, force, onExpired]);
  return state;
}

function Waiting({ text }: { text: string }) {
  return (
    <p className="text-muted-foreground flex items-center gap-2 py-8 text-sm">
      <Loader2 className="size-4 animate-spin" />
      {text}
    </p>
  );
}

export function AssetCardDialog({
  year,
  row,
  asset,
  onClose,
}: {
  year: number;
  row: number;
  asset: FixedAsset;
  onClose: () => void;
}) {
  const { markSessionExpired } = useAuth();
  const expired = useCallback(() => markSessionExpired(), [markSessionExpired]);
  const [godina, setGodina] = useState(year);
  const [force, setForce] = useState(0);
  const base = `/api/reporting-years/${year}/companies/${row}/tim-assets/asset/${encodeURIComponent(asset.sifra)}`;
  const konta = new URLSearchParams({ godina: String(godina) });
  if (asset.konta?.nabavna_vrednost) konta.set("nabavna", asset.konta.nabavna_vrednost);
  if (asset.konta?.ispravka_vrednosti) konta.set("ispravka", asset.konta.ispravka_vrednosti);
  const register = usePart<Register>(`${base}/register?godina=${godina}`, force, expired);
  const books = usePart<Books>(`${base}/books?${konta}`, force, expired);
  // Orders are read in the reporting year's TiM ERP: the hover card only for that year.
  const { orders, loadOrder } = useOrders(year, row);

  const first = Math.min(year, yearOf(asset.datum_aktivacije) ?? year - 9);
  const last = Math.max(year, new Date().getFullYear());
  const years = Array.from({ length: last - Math.max(first, FIRST_YEAR) + 1 }, (_, i) => last - i);
  const end = `31.12.${godina}.`;

  // The books' values in the register's sign: purchase value = Saldo, value adjustment = -Saldo.
  const bookValue = (kind: "nabavna" | "ispravka") => {
    const k = books.data?.konta.find((x) => x.kind === kind || x.kind === "both");
    return k ? (kind === "nabavna" ? k.saldo : -k.saldo) : 0;
  };
  const both = register.data?.found && books.data;
  const compare = both
    ? [
        { label: "Nabavna vrednost", program: register.data!.nabavna, books: bookValue("nabavna") },
        { label: "Ispravka vrednosti", program: register.data!.ispravka, books: bookValue("ispravka") },
        {
          label: "Sadašnja vrednost",
          program: register.data!.sadasnja,
          books: Math.round((bookValue("nabavna") - bookValue("ispravka")) * 100) / 100,
        },
      ]
    : [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[92svh] flex-col gap-4 sm:max-w-[min(96vw,1400px)]">
        <DialogHeader>
          <DialogTitle>
            <span className="font-mono">{asset.sifra}</span> · {asset.naziv}
          </DialogTitle>
          <DialogDescription>
            Kartica osnovnog sredstva i stanje u finansijskom knjigovodstvu na dan {end} Za izveštajnu godinu
            koriste se već preuzeti podaci; za drugu godinu podaci se čitaju iz TiM ERP-a.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">Godina</span>
          <Select value={String(godina)} onValueChange={(v) => setGodina(Number(v))}>
            <SelectTrigger className="h-8 w-28" aria-label="Godina">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {years.map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}.
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            disabled={register.loading || books.loading}
            onClick={() => setForce((n) => n + 1)}
          >
            {register.loading || books.loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Osveži iz TiM ERP-a
          </Button>
          {compare.length > 0 && (
            <div className="ml-auto flex flex-wrap gap-2">
              {compare.map((c) => (
                <div
                  key={c.label}
                  className={cn(
                    "rounded-md border px-3 py-1 text-xs",
                    off(c.program, c.books) ? "border-destructive/50 bg-destructive/10" : "bg-muted/40",
                  )}
                >
                  <span className="text-muted-foreground block">{c.label}</span>
                  {off(c.program, c.books) ? (
                    <span className="text-destructive font-semibold tabular-nums">
                      Razlika {formatAmount(c.books - c.program)}
                    </span>
                  ) : (
                    <span className="text-success font-semibold tabular-nums">Slaže se · {formatAmount(c.program)}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-2">
          {/* The register: kartica OS of the chosen year. */}
          <section className="flex min-h-0 flex-col gap-2">
            <h3 className="flex flex-wrap items-baseline gap-2 font-semibold">
              Kartica OS (registar osnovnih sredstava)
              {register.data && (
                <span className="text-muted-foreground text-xs font-normal">
                  {register.data.stored ? "preuzeto" : "pročitano iz TiM ERP-a"} {when(register.data.fetched_at)}
                </span>
              )}
            </h3>
            {register.error && (
              <Alert variant="destructive">
                <AlertDescription>{register.error}</AlertDescription>
              </Alert>
            )}
            {register.loading && <Waiting text={`TiM ERP čita karticu sredstva za ${godina}. godinu…`} />}
            {register.data && !register.data.found && (
              <p className="text-muted-foreground text-sm">Registar osnovnih sredstava za {godina}. godinu nema ovo sredstvo.</p>
            )}
            {register.data?.found && (
              <>
                <p className="text-muted-foreground text-xs">
                  Konta: {register.data.asset.konta?.nabavna_vrednost ?? "-"} / {register.data.asset.konta?.ispravka_vrednosti ?? "-"}
                  {" · "}Stopa{" "}
                  {register.data.asset.procenat_amortizacije != null
                    ? `${formatAmount(register.data.asset.procenat_amortizacije)} %`
                    : "-"}
                  {" · "}Aktivirano {day(register.data.asset.datum_aktivacije)}
                  {register.data.asset.datum_otpisa && ` · Otpisano ${day(register.data.asset.datum_otpisa)}`}
                </p>
                <div className="min-h-0 overflow-auto rounded-md border">
                  <table className="w-full table-fixed text-sm">
                    <colgroup>
                      <col className="w-[20%]" />
                      <col className="w-[30%]" />
                      <col className="w-[25%]" />
                      <col className="w-[25%]" />
                    </colgroup>
                    <TableHeader className="bg-muted sticky top-0">
                      <TableRow>
                        <TableHead className="border-r">Datum</TableHead>
                        <TableHead className="border-r">Vrsta</TableHead>
                        <TableHead className="bg-brand/10 text-brand border-r text-end">Nabavna vrednost</TableHead>
                        <TableHead className="bg-brand/10 text-brand text-end">Ispravka vrednosti</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {register.data.items.map((i, n) => (
                        <TableRow
                          key={n}
                          className={cn(!i.counted && "opacity-40")}
                          title={i.counted ? undefined : `Posle ${end}: ne ulazi u stanje`}
                        >
                          <TableCell className="border-r tabular-nums">{day(i.datum)}</TableCell>
                          <TableCell className="border-r whitespace-normal">{i.vrsta ?? "-"}</TableCell>
                          <TableCell className="bg-brand/5 border-r text-end tabular-nums">{formatAmount(i.nabavna)}</TableCell>
                          <TableCell className="bg-brand/5 text-end tabular-nums">{formatAmount(i.ispravka)}</TableCell>
                        </TableRow>
                      ))}
                      {register.data.items.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={4} className="text-muted-foreground text-sm">
                            Sredstvo nema stavki obračuna: stanje su vrednosti iz registra.
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                    <TableFooter className="sticky bottom-0">
                      <TableRow>
                        <TableCell colSpan={2} className="border-r font-semibold">
                          Stanje na dan {end}
                        </TableCell>
                        <TableCell className="border-r text-end font-semibold tabular-nums">
                          {formatAmount(register.data.nabavna)}
                        </TableCell>
                        <TableCell className="text-end font-semibold tabular-nums">{formatAmount(register.data.ispravka)}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell colSpan={2} className="border-r font-semibold">
                          Sadašnja vrednost
                        </TableCell>
                        <TableCell colSpan={2} className="text-end font-semibold tabular-nums">
                          {formatAmount(register.data.sadasnja)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </table>
                </div>
                {register.data.items.some((i) => !i.counted) && (
                  <p className="text-muted-foreground text-xs">Bledi redovi su posle {end} i ne ulaze u stanje.</p>
                )}
              </>
            )}
          </section>

          {/* The books: the asset's entries on its konta in the chosen year. */}
          <section className="flex min-h-0 flex-col gap-2">
            <h3 className="font-semibold">Finansijsko stanje (konta)</h3>
            {books.error && (
              <Alert variant="destructive">
                <AlertDescription>{books.error}</AlertDescription>
              </Alert>
            )}
            {books.loading && <Waiting text={`TiM ERP čita analitičke kartice konta za ${godina}. godinu…`} />}
            {books.data && (
              <div className="grid min-h-0 content-start gap-3 overflow-auto">
                {books.data.konta.map((k) => (
                  <div key={k.konto} className="overflow-auto rounded-md border">
                    <table className="w-full table-fixed text-sm">
                      <colgroup>
                        <col className="w-[18%]" />
                        <col className="w-[18%]" />
                        <col className="w-[16%]" />
                        <col className="w-[16%]" />
                        <col className="w-[16%]" />
                        <col className="w-[16%]" />
                      </colgroup>
                      <TableHeader className="bg-muted">
                        <TableRow>
                          <TableHead colSpan={6} className="text-foreground font-semibold whitespace-normal">
                            Konto <span className="font-mono">{k.konto}</span> · {k.name}
                            <span className="text-muted-foreground ml-2 text-xs font-normal">
                              {k.stored ? "preuzeta kartica" : "pročitano iz TiM ERP-a"} {when(k.fetched_at)}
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
                        {k.entries.map((e, i) => {
                          const saldo =
                            Math.round(k.entries.slice(0, i + 1).reduce((s, x) => s + x.duguje - x.potrazuje, 0) * 100) / 100;
                          const nalog = e.nalog?.trim();
                          return (
                            <TableRow key={i}>
                              <TableCell className="border-r font-mono text-xs">
                                {nalog && godina === year ? (
                                  <NalogHover
                                    nalog={nalog}
                                    konto={k.konto}
                                    analytic={asset.sifra}
                                    state={orders[nalog]}
                                    onOpen={(n) => void loadOrder(n)}
                                  >
                                    {nalog}
                                  </NalogHover>
                                ) : (
                                  (nalog ?? "-")
                                )}
                              </TableCell>
                              <TableCell className="border-r">{e.dokument ?? "-"}</TableCell>
                              <TableCell className="border-r tabular-nums">{day(e.datum)}</TableCell>
                              <TableCell className="bg-brand/5 border-r text-end tabular-nums">{formatAmount(e.duguje)}</TableCell>
                              <TableCell className="bg-brand/5 border-r text-end tabular-nums">
                                {formatAmount(e.potrazuje)}
                              </TableCell>
                              <TableCell className={cn("bg-brand/5 text-end tabular-nums", saldo < 0 && "text-destructive")}>
                                {formatAmount(saldo)}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                        {k.entries.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={6} className="text-muted-foreground text-sm">
                              Nema stavki sredstva na ovom kontu u {godina}. godini.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                      <TableFooter>
                        <TableRow>
                          <TableCell colSpan={3} className="border-r font-semibold">
                            Stanje na dan {end}
                          </TableCell>
                          <TableCell className="border-r text-end font-semibold tabular-nums">{formatAmount(k.duguje)}</TableCell>
                          <TableCell className="border-r text-end font-semibold tabular-nums">
                            {formatAmount(k.potrazuje)}
                          </TableCell>
                          <TableCell className={cn("text-end font-semibold tabular-nums", k.saldo < 0 && "text-destructive")}>
                            {formatAmount(k.saldo)}
                          </TableCell>
                        </TableRow>
                      </TableFooter>
                    </table>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
