import { useEffect, useRef, useState } from "react";
import { AlertTriangle, BookCheck, ChevronDown, CalendarCheck, FileX2, Info, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AssetCode, assetRow, DepreciationCheck } from "@/components/DepreciationCheck";
import { NalogHover, useOrders } from "@/components/KontoAnalytic";
import { formatAmount } from "@/components/TimAccounts";
import {
  type AmortizationBooking,
  type AmortizationCalc,
  type BookingOrder,
  type BookingPreview,
  useTimAmortization,
} from "@/hooks/use-tim-amortization";
import { calculations } from "@/lib/plural";
import { cn } from "@/lib/utils";

const isoDate = (iso?: string | null) => {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}.` : "—";
};

/** TiM ERP's status of a booked calculation is "knjiženo". */
const isBooked = (calc: AmortizationCalc) => (calc.status ?? "").toLowerCase().startsWith("knji");

/** "vraćeno": its financial order was deleted in TiM ERP after it had been booked. */
const isReturned = (calc: AmortizationCalc) => (calc.status ?? "").toLowerCase().startsWith("vra");
/** The colours of an unbooked calculation: returned red, in preparation golden (user, 2026-12-20). */
const flagColors = (calc: AmortizationCalc) =>
  isReturned(calc)
    ? "border-destructive/40 bg-destructive/10 text-destructive"
    : "border-brand-accent bg-brand-accent/25 text-foreground";
const cardId = (calc: AmortizationCalc) => `obracun-${calc.id}`;

const when = (at: string) => new Date(at).toLocaleString("sr-Latn-RS", { dateStyle: "short", timeStyle: "short" });

/** The last day of the month of an ISO date. */
const isMonthEnd = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return false;
  const next = new Date(d);
  next.setDate(d.getDate() + 1);
  return next.getMonth() !== d.getMonth();
};

const MONTHS = [
  "Januar", "Februar", "Mart", "April", "Maj", "Jun", "Jul", "Avgust", "Septembar", "Oktobar", "Novembar", "Decembar",
];

/** The last day of month `month` (1-12) of `year`, ISO. */
const lastDayOf = (year: number, month: number) => {
  const day = new Date(year, month, 0).getDate(); // day 0 of the next month = the last day of this one
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

/** Months from January to the date's month: what a calculation on that date covers at most. */
const monthsTo = (iso: string) => Number(iso.slice(5, 7)) || 0;

/**
 * Predzaključne radnje, 1. Knjigovodstvena amortizacija (user, 2026-12-19): every booked
 * depreciation calculation of the year in TiM ERP with its "Stavke obračuna"; with none, a new
 * calculation is made (date = the last day of a month, a later one covers several months; its
 * items are made automatically by TiM ERP). An unbooked calculation can be booked (Opcije >
 * "Knjiženje"; TiM ERP's booking window is shown first); the financial order the booking made is
 * shown on hover over its number in the heading. Read through TIM automatizacija.
 */
export function PreClosingDepreciation({
  year,
  row,
  assetsReading,
  assetsFetchedAt,
  hasAsset,
  onOpenAsset,
  onBooked,
  onRead,
}: {
  year: number;
  row: number;
  assetsReading: boolean; // the fixed assets register is being read from TiM ERP
  assetsFetchedAt: string | null;
  hasAsset: (sifra: string) => boolean; // it is in the register
  onOpenAsset: (sifra: string) => void; // shows it in Pregled sredstava
  onBooked: () => void; // the books changed: the assets and the financial state are read again
  onRead: () => void; // the calculations were read or changed
}) {
  const am = useTimAmortization(year, row);
  const state = am.state;
  const told = useRef(onRead);
  useEffect(() => {
    told.current = onRead;
  }, [onRead]);
  useEffect(() => {
    if (state?.stored) told.current();
  }, [state]);
  const { orders, loadOrder } = useOrders(year, row);
  // What adding did is said at the new calculation, which the page scrolls to (user, 2026-12-20).
  const made = state?.made ?? null;
  const calcs = state?.calculations ?? [];
  // The last depreciation calculated (sorted by date): a new one goes after it, until December is covered.
  const lastDepreciation =
    [...calcs].reverse().find((c) => c.vrsta.trim().toLowerCase().startsWith("amortizacij"))?.datum ?? null;

  return (
    // Narrow and centred in the page's full-width container: the title starts at the table's left edge,
    // "Osveži" ends at its right edge (user, 2026-12-20).
    <div className="mx-auto grid w-full max-w-[62rem] gap-4">
      {!am.loading && <NotBooked calcs={calcs.filter((c) => !isBooked(c))} />}
      <div className="flex items-start justify-between gap-4">
        <div className="grid min-w-0 gap-1">
          <h2 className="text-lg font-semibold">Knjigovodstvena amortizacija</h2>
          <p className="text-muted-foreground max-w-3xl text-sm">
            Obračuni knjigovodstvene amortizacije, otpisa i korekcija u TiM ERP-u za {year}. godinu. Knjigovodstveno
            obračunata amortizacija proverava se pre preuzimanja izveštaja, jer se poreski priznata amortizacija
            razlikuje od nje i uvek se posebno proverava.
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Button variant="outline" size="sm" onClick={am.refresh} disabled={am.busy !== null}>
            {am.busy === "refresh" ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Osveži iz TiM ERP-a
          </Button>
          {state?.fetched_at && (
            <span className="text-muted-foreground text-end text-xs">
              Pročitano {when(state.fetched_at)} · {state.fetched_by}
            </span>
          )}
        </div>
      </div>

      {am.error && (
        <Alert variant="destructive">
          <AlertDescription>{am.error}</AlertDescription>
        </Alert>
      )}
      {am.notice && !am.error && !made && (
        <Alert>
          <Info />
          <AlertDescription>{am.notice}</AlertDescription>
        </Alert>
      )}

      {state?.stored && !am.loading && (!lastDepreciation || monthsTo(lastDepreciation) < 12) && (
        <CreateCalculation
          key={lastDepreciation ?? "none"}
          year={year}
          defaultDate={state.default_date}
          after={lastDepreciation}
          busy={am.busy === "make"}
          disabled={am.busy !== null}
          onMake={am.make}
        />
      )}
      {am.loading || (am.busy === "refresh" && !state?.stored) ? (
        <div className="grid gap-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : state?.stored ? (
        <>
          {calcs.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-3">
            <Tile label="Knjigovodstveno obračunata amortizacija" value={formatAmount(state.depreciation_total)} strong />
            <Tile label="Broj obračuna" value={String(calcs.length)} />
            <Tile label="Poslednji obračun" value={isoDate(calcs[calcs.length - 1].datum)}>
              {/* Flashing while the year is not depreciated through December (user, 2026-12-19). */}
              {(!lastDepreciation || monthsTo(lastDepreciation) < 12) && (
                <span className="text-destructive flex items-center gap-2 text-xs font-medium">
                  <span className="relative flex size-2.5">
                    <span className="bg-destructive absolute inline-flex size-full animate-ping rounded-full opacity-75" />
                    <span className="bg-destructive relative inline-flex size-2.5 rounded-full" />
                  </span>
                  <span className="animate-pulse">
                    {lastDepreciation
                      ? `Nije obračunato za ${12 - monthsTo(lastDepreciation)} ${12 - monthsTo(lastDepreciation) === 1 ? "mesec" : 12 - monthsTo(lastDepreciation) < 5 ? "meseca" : "meseci"}`
                      : "Nema obračuna amortizacije"}
                  </span>
                </span>
              )}
            </Tile>
          </div>
          )}
          <DepreciationCheck
            year={year}
            row={row}
            assetsReading={assetsReading}
            version={`${state.fetched_at}|${assetsFetchedAt}|${assetsReading}`}
            disabled={am.busy !== null}
            adding={am.busy === "missing"}
            onAddMissing={am.addMissing}
            hasAsset={hasAsset}
            onOpenAsset={onOpenAsset}
          />
          {/* The newest first (user, 2026-12-20); `calcs` itself stays sorted by date, oldest first. */}
          {[...calcs].reverse().map((calc, i) => (
            <CalculationCard
              key={calc.id ?? `${calc.datum}-${i}`}
              calc={calc}
              madeIn={made !== null && calc.id === made ? state : null}
              notice={made !== null && calc.id === made && !am.error ? am.notice : null}
              orders={orders}
              onOpenOrder={(nalog) => void loadOrder(nalog)}
              booking={calc.id ? state.bookings[calc.id] : undefined}
              bookDisabled={am.busy !== null}
              bookingNow={am.busy === "book"}
              onPreview={am.previewBooking}
              onBook={async (id) => {
                const done = await am.book(id);
                if (done) onBooked();
                return done;
              }}
              removingNow={am.busy === "remove" || am.busy === "removeOrder"}
              onRemove={am.remove}
              onRemoveOrder={async (id) => {
                if (await am.removeOrder(id)) onBooked(); // the books changed here too
              }}
              hasAsset={hasAsset}
              onOpenAsset={onOpenAsset}
            />
          ))}
        </>
      ) : null}
    </div>
  );
}

/** On top of the page while some calculations are not booked (user, 2026-12-20); a click shows the calculation. */
function NotBooked({ calcs }: { calcs: AmortizationCalc[] }) {
  if (calcs.length === 0) return null;
  const returned = calcs.some(isReturned);
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-3 text-sm",
        returned ? "border-destructive/40 bg-destructive/5" : "border-brand-accent bg-brand-accent/10",
      )}
    >
      <span className={cn("flex items-center gap-2 font-semibold", returned && "text-destructive")}>
        <AlertTriangle className="size-4 shrink-0" />
        Nije proknjiženo: {calculations(calcs.length)}
      </span>
      <div className="flex flex-wrap gap-2">
        {calcs.map((c, i) => (
          <button
            key={c.id ?? i}
            type="button"
            title={isReturned(c) ? "Nalog je obrisan: obračun treba ponovo proknjižiti" : "Obračun još nije proknjižen"}
            className={cn("cursor-pointer rounded-md border px-2 py-1 text-xs font-medium tabular-nums hover:underline", flagColors(c))}
            onClick={() => document.getElementById(cardId(c))?.scrollIntoView({ behavior: "smooth", block: "start" })}
          >
            {isoDate(c.datum)} · {c.vrsta} · {formatAmount(c.ispravka_vrednosti)} · {c.status || "bez statusa"}
          </button>
        ))}
      </div>
    </div>
  );
}

function Tile({
  label,
  value,
  strong,
  children,
}: {
  label: string;
  value: string;
  strong?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("bg-card rounded-lg border px-4 py-3", strong && "border-brand/40 bg-brand/5")}>
      <div className="text-muted-foreground text-xs font-medium">{label}</div>
      <div className={cn("mt-1 text-xl font-semibold tabular-nums", strong && "text-brand")}>{value}</div>
      {children && <div className="mt-1">{children}</div>}
    </div>
  );
}

const HIGHLIGHT_MS = 3000;

function CalculationCard({
  calc,
  madeIn,
  notice,
  orders,
  onOpenOrder,
  booking,
  bookDisabled,
  bookingNow,
  onPreview,
  onBook,
  removingNow,
  onRemove,
  onRemoveOrder,
  hasAsset,
  onOpenAsset,
}: {
  calc: AmortizationCalc;
  madeIn: object | null; // the answer that made this calculation: scrolled to and highlighted once
  notice: string | null; // what adding it did
  orders: ReturnType<typeof useOrders>["orders"];
  onOpenOrder: (nalog: string) => void;
  booking?: AmortizationBooking;
  bookDisabled: boolean;
  bookingNow: boolean; // a booking is under way
  onPreview: (id: string) => Promise<BookingPreview | string | null>;
  onBook: (id: string) => Promise<boolean>;
  removingNow: boolean; // a deletion is under way
  onRemove: (id: string) => Promise<boolean>;
  onRemoveOrder: (id: string) => Promise<void>;
  hasAsset: (sifra: string) => boolean;
  onOpenAsset: (sifra: string) => void;
}) {
  const [bookOpen, setBookOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  // A new calculation is brought into sight and highlighted for 3 seconds (user, 2026-12-20).
  const card = useRef<HTMLElement>(null);
  const [highlighted, setHighlighted] = useState(false);
  useEffect(() => {
    if (!madeIn) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const show = () => card.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    show();
    setHighlighted(true);
    // The comparison above is read again and changes its height: the card is kept in sight, until the user scrolls.
    const resized = new ResizeObserver(show);
    resized.observe(document.body);
    const stop = () => resized.disconnect();
    const byHand = ["wheel", "touchmove", "keydown", "mousedown"] as const;
    byHand.forEach((e) => window.addEventListener(e, stop, { passive: true, once: true }));
    const timer = setTimeout(() => {
      stop();
      setHighlighted(false);
    }, HIGHLIGHT_MS);
    return () => {
      clearTimeout(timer);
      stop();
      byHand.forEach((e) => window.removeEventListener(e, stop));
      setHighlighted(false);
    };
  }, [madeIn]);
  // The order deleted first when removing a booked calculation: TIM's of the last read, else the one read at booking.
  const order = calc.finansijski_nalog || booking?.orders[0]?.nalog || null;
  const readOrders = booking?.orders.filter((o) => o.nalog.trim() === order?.trim()) ?? [];
  // Removing undoes the booking first (deletes the order), then deletes the calculation (user,
  // 2026-12-19). TIM says whether an unbooked one can be deleted; older reads: from the status.
  const canRemove = !!order || (calc.moze_se_obrisati ?? !isBooked(calc));
  const removeReason = "Za proknjižen obračun nije poznat finansijski nalog: osvežite obračune iz TiM ERP-a.";

  const totals = calc.stavke.reduce(
    (s, it) => ({
      kolicina: s.kolicina + it.kolicina,
      nab: s.nab + it.nabavna_vrednost,
      ispr: s.ispr + it.ispravka_vrednosti,
    }),
    { kolicina: 0, nab: 0, ispr: 0 },
  );
  return (
    <section
      ref={card}
      id={cardId(calc)}
      data-highlighted={highlighted || undefined}
      className={cn(
        "bg-card scroll-mt-20 overflow-hidden rounded-lg border transition-shadow duration-500",
        !isBooked(calc) && (isReturned(calc) ? "border-l-destructive border-l-4" : "border-l-brand-accent border-l-4"),
        highlighted && "border-brand ring-brand/40 ring-4",
      )}
    >
      {notice && (
        <p className="bg-brand/5 flex items-start gap-2 border-b px-4 py-2 text-sm">
          <Info className="text-brand mt-0.5 size-4 shrink-0" />
          {notice}
        </p>
      )}
      {/* One row, also for a booked calculation (user, 2026-12-20); it wraps only on a narrow window. */}
      <div className="bg-muted/50 flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2 whitespace-nowrap lg:flex-nowrap">
        <span className="flex items-center gap-2 font-semibold">
          <CalendarCheck className="text-brand size-4" />
          {isoDate(calc.datum)}
        </span>
        <Badge variant="outline">{calc.vrsta || "—"}</Badge>
        {calc.status && (
          <Badge
            variant="outline"
            className={isBooked(calc) ? "border-success/40 bg-success/10 text-success" : flagColors(calc)}
          >
            {!isBooked(calc) && <AlertTriangle />}
            {calc.status}
            {order && (
              <>
                {" · "}
                {/* The order itself only on hover (user, 2026-12-20): as read when it was booked, else from TiM ERP. */}
                <NalogHover
                  nalog={order}
                  konto=""
                  state={readOrders.length > 0 ? { loading: false, orders: readOrders } : orders[order]}
                  onOpen={(n) => readOrders.length === 0 && onOpenOrder(n)}
                >
                  {order}
                </NalogHover>
              </>
            )}
          </Badge>
        )}
        {calc.zbir_stavki_slaze === false && (
          <span role="img" className="text-destructive" title="Zbir stavki se ne slaže sa obračunom" aria-label="Zbir stavki se ne slaže sa obračunom">
            <AlertTriangle className="size-4" />
          </span>
        )}
        <span className="text-muted-foreground ml-auto text-sm">
          Nabavna vrednost <span className="text-foreground font-medium tabular-nums">{formatAmount(calc.nabavna_vrednost)}</span>
        </span>
        <span className="text-muted-foreground text-sm">
          Ispravka vrednosti{" "}
          <span className="text-foreground font-semibold tabular-nums">{formatAmount(calc.ispravka_vrednosti)}</span>
        </span>
        {calc.id && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="h-7" disabled={bookDisabled}>
                {bookingNow || removingNow ? <Loader2 className="animate-spin" /> : null}
                Akcije
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={isBooked(calc)} onSelect={() => setBookOpen(true)}>
                <BookCheck />
                Proknjiži…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {isBooked(calc) && (
                <DropdownMenuItem
                  variant="destructive"
                  disabled={!order}
                  title={order ? undefined : removeReason}
                  onSelect={() => setOrderOpen(true)}
                >
                  <FileX2 />
                  Obriši nalog…
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                variant="destructive"
                disabled={!canRemove}
                title={canRemove ? undefined : removeReason}
                onSelect={() => setRemoveOpen(true)}
              >
                <Trash2 />
                Obriši obračun…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div data-scroll={`calc-${calc.id}`} className="max-h-[28rem] overflow-auto">
        <table className="w-full caption-bottom text-sm">
          <TableHeader className="bg-muted sticky top-0">
            <TableRow>
              <TableHead className="w-28 border-r">Šifra</TableHead>
              <TableHead className="border-r">Naziv</TableHead>
              <TableHead className="w-28 border-r text-end">Količina</TableHead>
              <TableHead className="w-40 border-r text-end">Nabavna vrednost</TableHead>
              <TableHead className="w-40 text-end">Ispravka vrednosti</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {calc.stavke.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-muted-foreground py-6 text-center">
                  Obračun nema stavki.
                </TableCell>
              </TableRow>
            ) : (
              calc.stavke.map((it, i) => (
                <TableRow key={`${it.sifra}-${i}`} {...assetRow(it.sifra, hasAsset, onOpenAsset)}>
                  <TableCell className="border-r font-medium tabular-nums">
                    <AssetCode sifra={it.sifra} known={hasAsset(it.sifra)} />
                  </TableCell>
                  <TableCell className="border-r whitespace-normal">{it.naziv.trim()}</TableCell>
                  <TableCell className="border-r text-end tabular-nums">{formatAmount(it.kolicina)}</TableCell>
                  <TableCell className="border-r text-end tabular-nums">{formatAmount(it.nabavna_vrednost)}</TableCell>
                  <TableCell className="text-end tabular-nums">{formatAmount(it.ispravka_vrednosti)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
          {calc.stavke.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={2} className="border-r font-semibold">
                  Ukupno ({calc.stavke.length})
                </TableCell>
                <TableCell className="border-r text-end font-semibold tabular-nums">{formatAmount(totals.kolicina)}</TableCell>
                <TableCell className="border-r text-end font-semibold tabular-nums">{formatAmount(totals.nab)}</TableCell>
                <TableCell className="text-end font-semibold tabular-nums">{formatAmount(totals.ispr)}</TableCell>
              </TableRow>
            </TableFooter>
          )}
        </table>
      </div>
      <AlertDialog open={orderOpen} onOpenChange={setOrderOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Obrisati finansijski nalog {order}?</AlertDialogTitle>
            <AlertDialogDescription>
              U TiM ERP-u se briše samo nalog {order} (ako je „u pripremi“), čime se poništava knjiženje. Obračun od{" "}
              {isoDate(calc.datum)} i njegove stavke ({calc.stavke.length}) ostaju i mogu ponovo da se proknjiže.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Otkaži</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90 text-white"
              onClick={() => calc.id && void onRemoveOrder(calc.id)}
            >
              Obriši nalog
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={removeOpen} onOpenChange={setRemoveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Obrisati obračun amortizacije?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="grid gap-2">
                {order ? (
                  <>
                    <p>U TiM ERP-u se redom:</p>
                    <ol className="list-decimal space-y-1 pl-5">
                      <li>
                        poništava knjiženje: briše se finansijski nalog {order} (samo ako je „u pripremi“; inače se ništa
                        ne menja),
                      </li>
                      <li>
                        briše obračun od {isoDate(calc.datum)} ({calc.vrsta}, ispravka vrednosti{" "}
                        {formatAmount(calc.ispravka_vrednosti)}) sa svim stavkama ({calc.stavke.length}).
                      </li>
                    </ol>
                  </>
                ) : (
                  <p>
                    Obračun od {isoDate(calc.datum)} ({calc.vrsta}, ispravka vrednosti{" "}
                    {formatAmount(calc.ispravka_vrednosti)}) briše se u TiM ERP-u zajedno sa svim stavkama (
                    {calc.stavke.length}).
                  </p>
                )}
                <p>Brisanje se ne može poništiti; obračun se posle može napraviti ponovo.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Otkaži</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90 text-white"
              onClick={() => calc.id && void onRemove(calc.id)}
            >
              {order ? "Poništi knjiženje i obriši" : "Obriši obračun"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {bookOpen && calc.id && (
        <BookDialog
          calc={calc}
          onPreview={onPreview}
          onBook={onBook}
          onClose={() => setBookOpen(false)}
        />
      )}
    </section>
  );
}

/** The booking window's own fields: shown when the order itself was not read. */
function WindowFields({ window }: { window: BookingPreview["window"] }) {
  return (
    <>
      <p className="text-sm">
        Prozor {window.naslov ? `„${window.naslov}“` : "„Knjiženje“"} u TiM ERP-u nudi ove vrednosti
        (ne menjaju se):
      </p>
      {window.polja.length > 0 ? (
        <div className="overflow-hidden rounded-md border">
          <table className="w-full text-sm">
            <tbody>
              {window.polja.map((f, i) => (
                <tr key={`${f.naziv}-${i}`} className="border-b last:border-b-0">
                  <td className="bg-muted/50 text-muted-foreground w-1/2 border-r px-3 py-1.5">{f.naziv || "—"}</td>
                  <td className="px-3 py-1.5 font-medium">{f.vrednost || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">Prozor nema polja.</p>
      )}
    </>
  );
}

/** The financial order the booking will make (user, 2026-12-20: TIM API 1.6.0). */
function OrderPreview({ order }: { order: BookingOrder }) {
  const amount = (value: number) => (value ? formatAmount(value) : "");
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
        <span className="font-semibold">Finansijski nalog koji će nastati</span>
        <span>
          <span className="text-muted-foreground">Datum:</span> {isoDate(order.datum)}
        </span>
        {order.raspodela_po_org_jedinicama != null && (
          <span>
            <span className="text-muted-foreground">Raspodela po org. jedinicama:</span>{" "}
            {order.raspodela_po_org_jedinicama ? "Da" : "Ne"}
          </span>
        )}
      </div>
      <div className="max-h-[50svh] overflow-auto rounded-md border">
        <table className="w-full text-sm">
          <TableHeader className="bg-muted sticky top-0 z-10">
            <TableRow className="hover:bg-transparent">
              {["Konto", "Analitika", "Duguje", "Potražuje"].map((label, i) => (
                <TableHead key={label} className={cn("h-8 border-r px-3 last:border-r-0", i > 1 && "text-end")}>
                  {label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {order.stavke.map((s, i) => (
              <TableRow key={i} className="hover:bg-transparent">
                <TableCell className="border-r px-3 py-1.5 font-medium tabular-nums">{s.konto}</TableCell>
                <TableCell className="border-r px-3 py-1.5 whitespace-normal">
                  {[s.analiticka_sifra, s.analitika].filter(Boolean).join(" · ") || "-"}
                </TableCell>
                <TableCell className="border-r px-3 py-1.5 text-end tabular-nums">{amount(s.duguje)}</TableCell>
                <TableCell className="px-3 py-1.5 text-end tabular-nums">{amount(s.potrazuje)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter className="bg-muted sticky bottom-0">
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={2} className="border-r px-3 py-1.5">
                Ukupno
              </TableCell>
              <TableCell className="border-r px-3 py-1.5 text-end tabular-nums">{formatAmount(order.duguje)}</TableCell>
              <TableCell className="px-3 py-1.5 text-end tabular-nums">{formatAmount(order.potrazuje)}</TableCell>
            </TableRow>
          </TableFooter>
        </table>
      </div>
    </div>
  );
}

/**
 * Booking a calculation: TiM ERP's window "Knjiženje" is opened first and its values shown
 * (nothing is booked), then "Proknjiži" presses its button.
 */
function BookDialog({
  calc,
  onPreview,
  onBook,
  onClose,
}: {
  calc: AmortizationCalc;
  onPreview: (id: string) => Promise<BookingPreview | string | null>;
  onBook: (id: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = calc.id as string;
  const [preview, setPreview] = useState<BookingPreview | string | null | undefined>(undefined);
  const [booking, setBooking] = useState(false);
  // One request per opening: the development server runs effects twice, and each request opens the window in TiM ERP.
  const asked = useRef<ReturnType<typeof onPreview> | null>(null);

  useEffect(() => {
    let cancelled = false;
    asked.current ??= onPreview(id);
    void asked.current.then((p) => {
      if (!cancelled) setPreview(p);
    });
    return () => {
      cancelled = true;
    };
  }, [id, onPreview]);

  const loaded = preview !== undefined && preview !== null && typeof preview !== "string";
  return (
    <Dialog open onOpenChange={(open) => !open && !booking && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Knjiženje obračuna amortizacije</DialogTitle>
          <DialogDescription>
            Obračun od {isoDate(calc.datum)} ({calc.vrsta}, ispravka vrednosti {formatAmount(calc.ispravka_vrednosti)})
            knjiži se u TiM ERP-u i pravi se finansijski nalog. Poništava se sa „Obriši nalog…“.
          </DialogDescription>
        </DialogHeader>

        {preview === undefined ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Otvara se prozor „Knjiženje“ u TiM ERP-u…
          </p>
        ) : typeof preview === "string" ? (
          <Alert variant="destructive">
            <AlertDescription>{preview}</AlertDescription>
          </Alert>
        ) : preview === null ? null : (
          <div className="grid min-w-0 gap-3">
            {preview.problems.length > 0 && (
              <Alert variant="destructive">
                <AlertTriangle />
                <AlertDescription>
                  {preview.problems.map((p) => (
                    <p key={p}>{p}</p>
                  ))}
                </AlertDescription>
              </Alert>
            )}
            {preview.order ? (
              <OrderPreview order={preview.order} />
            ) : (
              <WindowFields window={preview.window} />
            )}
            {preview.window.dugme && (
              <p className="text-muted-foreground text-sm">Pritiska se dugme „{preview.window.dugme}“.</p>
            )}
            {preview.messages.length > 0 && (
              <p className="text-muted-foreground text-xs">TiM ERP: {preview.messages.join(" · ")}</p>
            )}
          </div>
        )}
        {booking && (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Knjiženje u TiM ERP-u; to može da potraje nekoliko minuta.
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={booking}>
            Otkaži
          </Button>
          <Button
            disabled={!loaded || booking}
            onClick={async () => {
              setBooking(true);
              await onBook(id); // a failure is shown on the page, above the calculations
              setBooking(false);
              onClose();
            }}
          >
            {booking ? <Loader2 className="animate-spin" /> : <BookCheck />}
            Proknjiži
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateCalculation({
  year,
  defaultDate,
  after,
  busy,
  disabled,
  onMake,
}: {
  year: number;
  defaultDate: string;
  after: string | null; // the last depreciation already calculated: the new one covers the months after it
  busy: boolean;
  disabled: boolean;
  onMake: (datum: string) => Promise<boolean>;
}) {
  const firstMonth = after ? monthsTo(after) + 1 : 1; // the first month that can still be calculated
  const [datum, setDatum] = useState(() =>
    !after || defaultDate > after ? defaultDate : lastDayOf(year, Math.min(firstMonth, 12)),
  );
  const inYear = datum.startsWith(`${year}-`);
  const invalid = !inYear
    ? `Datum u ${year}. godini.`
    : !isMonthEnd(datum)
      ? "Poslednji dan meseca."
      : after && datum <= after
        ? `Posle ${isoDate(after)}.`
        : null;

  return (
    // One simple row (user, 2026-12-19): month (its last day) or a date, then "Dodaj".
    <section className="bg-card flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3">
      <span className="font-medium">Nova amortizacija</span>
      <Select value={inYear ? String(monthsTo(datum)) : ""} onValueChange={(v) => setDatum(lastDayOf(year, Number(v)))}>
        <SelectTrigger aria-label="Mesec" className="h-8 w-40">
          <SelectValue placeholder="Mesec" />
        </SelectTrigger>
        <SelectContent>
          {MONTHS.map((name, i) => (
            <SelectItem key={name} value={String(i + 1)} disabled={i + 1 < firstMonth}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Input
        aria-label="Datum obračuna"
        type="date"
        className="h-8 w-40"
        value={datum}
        min={after ? lastDayOf(year, Math.min(firstMonth, 12)) : `${year}-01-01`}
        max={`${year}-12-31`}
        aria-invalid={invalid ? true : undefined}
        onChange={(e) => setDatum(e.target.value)}
      />
      <Button size="sm" onClick={() => void onMake(datum)} disabled={disabled || invalid !== null}>
        {busy ? <Loader2 className="animate-spin" /> : <Plus />}
        {busy ? "Pravi se…" : "Dodaj"}
      </Button>
      {invalid && <span className="text-destructive text-sm">{invalid}</span>}
    </section>
  );
}
