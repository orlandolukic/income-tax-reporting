import { useEffect, useState } from "react";
import { AlertTriangle, BookCheck, ChevronDown, CalendarCheck, FileText, Info, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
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
import { OrderView } from "@/components/KontoAnalytic";
import { formatAmount } from "@/components/TimAccounts";
import {
  type AmortizationBooking,
  type AmortizationCalc,
  type BookingPreview,
  useTimAmortization,
} from "@/hooks/use-tim-amortization";
import { cn } from "@/lib/utils";

const isoDate = (iso?: string | null) => {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}.` : "—";
};

/** TiM ERP's status of a booked calculation is "knjiženo". */
const isBooked = (calc: AmortizationCalc) => (calc.status ?? "").toLowerCase().startsWith("knji");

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
 * shown under it. Read through TIM automatizacija.
 */
export function PreClosingDepreciation({ year, row }: { year: number; row: number }) {
  const am = useTimAmortization(year, row);
  const state = am.state;
  const calcs = state?.calculations ?? [];
  // The last depreciation calculated (sorted by date): a new one goes after it, until December is covered.
  const lastDepreciation =
    [...calcs].reverse().find((c) => c.vrsta.trim().toLowerCase().startsWith("amortizacij"))?.datum ?? null;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 className="text-lg font-semibold">Knjigovodstvena amortizacija</h2>
          <p className="text-muted-foreground max-w-3xl text-sm">
            Obračuni knjigovodstvene amortizacije, otpisa i korekcija u TiM ERP-u za {year}. godinu. Knjigovodstveno
            obračunata amortizacija proverava se pre preuzimanja izveštaja, jer se poreski priznata amortizacija
            razlikuje od nje i uvek se posebno proverava.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {state?.fetched_at && (
            <span className="text-muted-foreground text-xs">
              Pročitano {when(state.fetched_at)} · {state.fetched_by}
            </span>
          )}
          <Button variant="outline" size="sm" onClick={am.refresh} disabled={am.busy !== null}>
            {am.busy === "refresh" ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Osveži iz TiM ERP-a
          </Button>
        </div>
      </div>

      {am.error && (
        <Alert variant="destructive">
          <AlertDescription>{am.error}</AlertDescription>
        </Alert>
      )}
      {am.notice && !am.error && (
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
      ) : state?.stored && calcs.length > 0 ? (
        <>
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
          {calcs.map((calc, i) => (
            <CalculationCard
              key={calc.id ?? `${calc.datum}-${i}`}
              calc={calc}
              booking={calc.id ? state.bookings[calc.id] : undefined}
              bookDisabled={am.busy !== null}
              bookingNow={am.busy === "book"}
              onPreview={am.previewBooking}
              onBook={am.book}
              removingNow={am.busy === "remove"}
              onRemove={am.remove}
            />
          ))}
        </>
      ) : null}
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

function CalculationCard({
  calc,
  booking,
  bookDisabled,
  bookingNow,
  onPreview,
  onBook,
  removingNow,
  onRemove,
}: {
  calc: AmortizationCalc;
  booking?: AmortizationBooking;
  bookDisabled: boolean;
  bookingNow: boolean; // a booking is under way
  onPreview: (id: string) => Promise<BookingPreview | string | null>;
  onBook: (id: string) => Promise<boolean>;
  removingNow: boolean; // a deletion is under way
  onRemove: (id: string) => Promise<boolean>;
}) {
  const [bookOpen, setBookOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  // The order deleted first when removing a booked calculation: TIM's of the last read, else the one read at booking.
  const order = calc.finansijski_nalog || booking?.orders[0]?.nalog || null;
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
    <section className="bg-card overflow-hidden rounded-lg border">
      <div className="bg-muted/50 flex flex-wrap items-center gap-x-6 gap-y-2 border-b px-4 py-3">
        <span className="flex items-center gap-2 font-semibold">
          <CalendarCheck className="text-brand size-4" />
          {isoDate(calc.datum)}
        </span>
        <Badge variant="outline">{calc.vrsta || "—"}</Badge>
        {calc.finansijski_nalog && (
          <Badge variant="outline" className="border-brand/40 bg-brand/10 text-brand">
            Nalog {calc.finansijski_nalog}
          </Badge>
        )}
        {calc.status && (
          <Badge
            variant="outline"
            className={cn(calc.status.toLowerCase().startsWith("knji") && "border-success/40 bg-success/10 text-success")}
          >
            {calc.status}
          </Badge>
        )}
        {calc.zbir_stavki_slaze === false && (
          <span className="text-destructive flex items-center gap-1 text-sm font-medium">
            <AlertTriangle className="size-4" />
            Zbir stavki se ne slaže sa obračunom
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
              <DropdownMenuItem
                variant="destructive"
                disabled={!canRemove}
                title={canRemove ? undefined : removeReason}
                onSelect={() => setRemoveOpen(true)}
              >
                <Trash2 />
                Obriši…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div className="max-h-[28rem] overflow-auto">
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
                <TableRow key={`${it.sifra}-${i}`}>
                  <TableCell className="border-r font-medium tabular-nums">{it.sifra}</TableCell>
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
      {booking && <BookingResult booking={booking} />}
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

/** The financial order made by booking the calculation (read from TiM ERP right after booking). */
function BookingResult({ booking }: { booking: AmortizationBooking }) {
  return (
    <div className="grid gap-3 border-t p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="flex items-center gap-2 font-semibold">
          <FileText className="text-brand size-4" />
          {booking.orders.length > 1 ? "Finansijski nalozi knjiženja" : "Finansijski nalog knjiženja"}
        </span>
        <span className="text-muted-foreground text-xs">
          Proknjiženo {when(booking.booked_at)} · {booking.booked_by}
        </span>
      </div>
      {booking.orders.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-[minmax(0,40rem)]">
          {booking.orders.map((order) => (
            <div key={order.nalog} className="bg-background rounded-lg border">
              <OrderView order={order} konto="" />
            </div>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          {booking.order_error ?? "Nalog nije pročitan."}
          {booking.veze.length > 0 && ` Veze u TiM ERP-u: ${booking.veze.join(", ")}.`}
        </p>
      )}
      {booking.orders.length > 0 && booking.order_error && (
        <p className="text-destructive text-sm">{booking.order_error}</p>
      )}
      {booking.messages.length > 0 && (
        <p className="text-muted-foreground text-xs">TiM ERP: {booking.messages.join(" · ")}</p>
      )}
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

  useEffect(() => {
    let cancelled = false;
    void onPreview(id).then((p) => {
      if (!cancelled) setPreview(p);
    });
    return () => {
      cancelled = true;
    };
  }, [id, onPreview]);

  const loaded = preview !== undefined && preview !== null && typeof preview !== "string";
  return (
    <Dialog open onOpenChange={(open) => !open && !booking && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Knjiženje obračuna amortizacije</DialogTitle>
          <DialogDescription>
            Obračun od {isoDate(calc.datum)} ({calc.vrsta}, ispravka vrednosti {formatAmount(calc.ispravka_vrednosti)})
            knjiži se u TiM ERP-u i pravi se finansijski nalog. Knjiženje se iz aplikacije ne može poništiti.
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
          <div className="grid gap-3">
            <p className="text-sm">
              Prozor {preview.window.naslov ? `„${preview.window.naslov}“` : "„Knjiženje“"} u TiM ERP-u nudi ove vrednosti
              (ne menjaju se):
            </p>
            {preview.window.polja.length > 0 ? (
              <div className="overflow-hidden rounded-md border">
                <table className="w-full text-sm">
                  <tbody>
                    {preview.window.polja.map((f, i) => (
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
