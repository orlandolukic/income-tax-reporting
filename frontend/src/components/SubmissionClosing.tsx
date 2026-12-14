import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BadgeCheck,
  FileText,
  Info,
  Loader2,
  RefreshCw,
  Trash2,
  TriangleAlert,
  Wand2,
} from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { formatAmount } from "@/components/TimAccounts";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";

const logger = getLogger("SubmissionClosing");

/**
 * Submission step 2 "Zatvaranje klasa 5 i 6" (user, 2026-12-14): the balances of
 * classes 5 and 6 are moved to class 7 in TiM ERP by TIM automatizacija. First the overview
 * (GET .../tim-closing: TiM ERP's date and warnings, the order ZAT_KL_56 if it exists), then the
 * user makes the order (POST, with a confirmation), and the backend reads it back from the order
 * list to confirm it. Shown: "Stavke finansijskog naloga" of ZAT_KL_56 and, as a separate table,
 * the amounts that went to class 7 (app/tim_closing.py).
 */
type OrderItem = {
  konto: string;
  analitika?: string | null;
  analiticka_sifra?: string | null;
  duguje: number;
  potrazuje: number;
};
type Order = {
  nalog: string;
  vrsta?: string | null;
  podvrsta?: string | null;
  datum?: string | null;
  dokument?: string | null;
  opis?: string | null;
  status?: string | null;
  duguje: number;
  potrazuje: number;
  saldo: number;
  kreirao?: string | null;
  stavke: OrderItem[];
};
type ClassSeven = {
  konto: string;
  duguje: number;
  potrazuje: number;
  saldo: number;
};
export type Closing = {
  tim_company?: string | null;
  datum?: string | null;
  upozorenja: { opis: string; broj_dokumenata?: number | null }[];
  order: Order | null;
  can_make: boolean;
  class_seven: ClassSeven[];
  confirmed?: boolean | null;
  fetched_at?: string | null;
};

const day = (iso?: string | null) =>
  iso ? iso.slice(0, 10).split("-").reverse().join(".") + "." : "";

export function ClosingStep({
  year,
  row,
  onStatus,
  titleSlot,
  deleteBlocked,
  onBusy,
  cached,
  onData,
}: {
  year: number;
  row: number;
  // Why the order can't be deleted now (user, 2026-12-14: not while step 3's order exists); null = it can.
  deleteBlocked?: string | null;
  // What the step is doing now (the page's loading bar; user, 2026-12-14); null = nothing.
  onBusy?: (source: string, label: string | null) => void;
  // The overview the page read when Predaja was entered (user, 2026-12-14: no new check on every
  // step change): shown as it is; read again only by the buttons. onData keeps the page's copy.
  cached?: Closing | null;
  onData?: (data: Closing) => void;
  titleSlot?: HTMLElement | null; // the step's title row: document number, delete, refresh go there
  onStatus?: (exists: boolean) => void; // the order exists (or not) after every answer: the step's checkmark
}) {
  const statusRef = useRef(onStatus);
  useEffect(() => {
    statusRef.current = onStatus;
  }, [onStatus]);
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);
  const url = `/api/reporting-years/${year}/companies/${row}/tim-closing`;

  const [data, setDataState] = useState<Closing | null>(cached ?? null);
  const onDataRef = useRef(onData);
  useEffect(() => {
    onDataRef.current = onData;
  }, [onData]);
  const setData = useCallback((answer: Closing) => {
    setDataState(answer);
    onDataRef.current?.(answer);
  }, []);
  const [loading, setLoading] = useState(false);
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [datum, setDatum] = useState(
    cached ? (cached.datum ?? `${year}-12-31`) : "",
  );
  const [accept, setAccept] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const busyLabel = making
    ? "TiM ERP pravi nalog ZAT_KL_56…"
    : removing
      ? "TiM ERP briše nalog ZAT_KL_56…"
      : loading
        ? "Učitavanje zatvaranja klasa 5 i 6 iz TiM ERP-a…"
        : null;
  useEffect(() => {
    onBusy?.("closing", busyLabel);
  }, [onBusy, busyLabel]);
  useEffect(() => () => onBusy?.("closing", null), [onBusy]);
  const [notice, setNotice] = useState<string | null>(null);

  const call = useCallback(
    async (init?: RequestInit): Promise<Closing | null> => {
      try {
        const res = await fetch(url, init);
        if (res.status === 401) {
          expired.current();
          return null;
        }
        if (!res.ok) {
          const detail = (await res.json().catch(() => null))?.detail;
          setError(
            typeof detail === "string"
              ? detail
              : `Greška na serveru (HTTP ${res.status}).`,
          );
          return null;
        }
        setError(null);
        return (await res.json()) as Closing;
      } catch (err) {
        logger.error("TIM closing request failed", err);
        setError("Nema veze sa serverom. Pokušajte ponovo.");
        return null;
      }
    },
    [url],
  );

  const load = useCallback(async () => {
    setLoading(true);
    const answer = await call();
    if (answer) {
      setData(answer);
      setDatum(answer.datum ?? `${year}-12-31`);
      statusRef.current?.(Boolean(answer.order));
    }
    setLoading(false);
  }, [call, year, setData]);

  // Read only when the page has no overview yet (it failed when Predaja was entered).
  const hadCache = useRef(Boolean(cached));
  useEffect(() => {
    if (!hadCache.current) void load();
  }, [load]);

  const make = async () => {
    setConfirming(false);
    setMaking(true);
    const answer = await call({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        datum: datum || null,
        potvrdi_upozorenja: accept,
      }),
    });
    if (answer) {
      setData(answer);
      statusRef.current?.(Boolean(answer.order));
    }
    setMaking(false);
  };

  const remove = async () => {
    setConfirmRemove(false);
    setRemoving(true);
    setNotice(null);
    try {
      const res = await fetch(url, { method: "DELETE" });
      if (res.status === 401) {
        expired.current();
      } else if (!res.ok) {
        const detail = (await res.json().catch(() => null))?.detail;
        setError(
          typeof detail === "string"
            ? detail
            : `Greška na serveru (HTTP ${res.status}).`,
        );
      } else {
        const body = (await res.json()) as { deleted: string[] };
        setError(null);
        setNotice(
          body.deleted.length
            ? `Nalog ${body.deleted.join(", ")} je obrisan u TiM ERP-u.`
            : "Nalog ZAT_KL_56 nije pronađen: ništa nije obrisano.",
        );
        await load();
      }
    } catch (err) {
      logger.error("Deleting the closing order failed", err);
      setError("Nema veze sa serverom. Pokušajte ponovo.");
    }
    setRemoving(false);
  };

  // An existing order is shown with its data only, never with the window's warnings (user, 2026-12-14).
  const warnings = data?.order ? [] : (data?.upozorenja ?? []);
  const warningTotal = warnings.reduce(
    (sum, w) => sum + (w.broj_dokumenata ?? 0),
    0,
  );
  const needsAccept = warnings.length > 0;

  return (
    <div className="flex flex-col gap-4">
      {titleSlot &&
        createPortal(
          <>
            {data?.order && (
              // The document number, emphasized (user, 2026-12-14).
              <span className="border-brand/40 bg-brand/10 text-brand flex h-8 items-center gap-2 rounded-md border px-3">
                <FileText className="size-4" />
                <span className="text-muted-foreground text-xs">
                  Broj dokumenta
                </span>
                <span className="font-bold tracking-wide">
                  {data.order.dokument}
                </span>
              </span>
            )}
            {data?.order && (
              <Button
                variant="outline"
                size="sm"
                className="border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
                disabled={removing || loading || Boolean(deleteBlocked)}
                title={deleteBlocked ?? undefined}
                onClick={() => setConfirmRemove(true)}
              >
                {removing ? <Loader2 className="animate-spin" /> : <Trash2 />}
                Obriši nalog
              </Button>
            )}
            {data?.order && deleteBlocked && (
              <span className="text-muted-foreground flex items-center gap-1 text-xs">
                <Info className="size-3.5" />
                {deleteBlocked}
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={loading || making || removing}
              onClick={() => void load()}
            >
              {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Osveži pregled
            </Button>
          </>,
          titleSlot,
        )}

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {notice && (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      {!data && loading && (
        <div className="flex flex-col gap-2">
          <span className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Čitanje pregleda zatvaranja iz TiM ERP-a…
          </span>
          <Skeleton className="h-40 w-full" />
        </div>
      )}

      {data && (
        <>
          {warnings.length > 0 && (
            // TiM ERP's warnings as a red table with their counts (user, 2026-12-14).
            <section className="border-destructive/50 overflow-hidden rounded-md border">
              <div className="bg-destructive/15 text-destructive flex items-center gap-2 px-3 py-2 text-sm font-semibold">
                <TriangleAlert className="size-4" />
                Upozorenja TiM ERP-a pre zatvaranja klasa 5 i 6
                <span className="ml-auto font-normal">
                  Ukupno:{" "}
                  <span className="font-semibold tabular-nums">
                    {warningTotal}
                  </span>
                </span>
              </div>
              <table className="w-full text-sm [&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0 [&_td]:border-destructive/30 [&_th]:border-destructive/30">
                <thead className="bg-destructive/10 text-destructive">
                  <tr className="border-destructive/30 border-t">
                    <th className="w-10 px-2 py-1.5 text-end font-medium">#</th>
                    <th className="px-2 py-1.5 text-start font-medium">
                      Upozorenje
                    </th>
                    <th className="w-36 px-2 py-1.5 text-end font-medium">
                      Broj dokumenata
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-destructive/5">
                  {warnings.map((w, i) => (
                    <tr key={w.opis} className="border-destructive/30 border-t">
                      <td className="text-destructive/80 px-2 py-1 text-end tabular-nums">
                        {i + 1}
                      </td>
                      <td className="px-2 py-1">{w.opis}</td>
                      <td className="text-destructive px-2 py-1 text-end text-base font-bold tabular-nums">
                        {w.broj_dokumenata ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {data.order ? (
            <OrderDetails data={data} />
          ) : data.can_make ? (
            // Step 1 done (overview): the user may now make the order.
            <div className="bg-muted/40 flex flex-col gap-4 rounded-lg border p-4">
              <p className="text-sm">
                Nalog zatvaranja još ne postoji. Proverite upozorenja, pa
                napravite nalog.
              </p>
              <div className="flex flex-wrap items-end gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="closing-date">Datum zatvaranja</Label>
                  <Input
                    id="closing-date"
                    type="date"
                    className="w-44"
                    min={`${year}-01-01`}
                    max={`${year}-12-31`}
                    value={datum}
                    onChange={(e) => setDatum(e.target.value)}
                  />
                </div>
                {needsAccept && (
                  <label className="flex cursor-pointer items-center gap-2 pb-2 text-sm">
                    <Checkbox
                      checked={accept}
                      onCheckedChange={(v) => setAccept(v === true)}
                    />
                    Zatvori i pored upozorenja
                  </label>
                )}
                <Button
                  disabled={making || loading || (needsAccept && !accept)}
                  onClick={() => setConfirming(true)}
                >
                  {making ? <Loader2 className="animate-spin" /> : <Wand2 />}
                  Napravi nalog zatvaranja
                </Button>
              </div>
              {making && (
                <span className="text-muted-foreground text-sm">
                  TiM ERP pravi nalog, zatim se nalog proverava na listi naloga…
                </span>
              )}
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              Nalog zatvaranja ne može da se napravi.
            </p>
          )}
        </>
      )}

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Obrisati nalog zatvaranja?</AlertDialogTitle>
            <AlertDialogDescription>
              Nalog {data?.order?.nalog} (dokument ZAT_KL_56) briše se u TiM
              ERP-u, sa svim stavkama: salda klasa 5 i 6 više nisu preneta na
              klasu 7. Briše se samo nalog sa statusom „u pripremi“. Nalog posle
              toga može ponovo da se napravi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Otkaži</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => void remove()}
            >
              Obriši nalog
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Napraviti nalog zatvaranja klasa 5 i 6?
            </AlertDialogTitle>
            <AlertDialogDescription>
              U TiM ERP-u ({data?.tim_company ?? "firma"}, {year}) pravi se
              finansijski nalog ZAT_KL_56 sa datumom {day(datum)}: salda svih
              konta klasa 5 i 6 prenose se na klasu 7.
              {needsAccept &&
                " TiM ERP pokazuje upozorenja; nalog se pravi i pored njih."}{" "}
              Posle toga se nalog čita sa liste naloga radi potvrde.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Otkaži</AlertDialogCancel>
            <AlertDialogAction onClick={() => void make()}>
              Napravi nalog
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const TABLE =
  "w-full text-sm [&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0";
const AMOUNT_HEAD = "bg-brand/10 text-brand px-2 py-1.5 text-end font-medium";
const AMOUNT_CELL = "bg-brand/5 px-2 py-1 text-end font-medium tabular-nums";

/** The closing order: its details, "Stavke finansijskog naloga", and what went to class 7. */
function OrderDetails({ data }: { data: Closing }) {
  const o = data.order!;
  const facts: [string, string | null | undefined][] = [
    ["Nalog", o.nalog],
    ["Opis", o.opis],
    ["Datum", day(o.datum)],
    ["Status", o.status],
    ["Vrsta", [o.vrsta, o.podvrsta].filter(Boolean).join(" · ")],
    ["Kreirao", o.kreirao],
  ];
  const sevenD = data.class_seven.reduce((s, r) => s + r.duguje, 0);
  const sevenP = data.class_seven.reduce((s, r) => s + r.potrazuje, 0);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-12 gap-y-4 rounded-lg border px-4 py-3">
        {facts
          .filter(([, v]) => v)
          .map(([label, v]) => (
            <div key={label} className="flex flex-col gap-0.5">
              <span className="text-muted-foreground text-xs">{label}</span>
              <span
                className={cn(
                  "text-sm font-medium",
                  label === "Nalog" && "text-brand tabular-nums",
                )}
              >
                {v}
              </span>
            </div>
          ))}
        {data.confirmed === true && (
          <Badge
            variant="outline"
            className="border-success/40 bg-success/10 text-success gap-1.5 py-1"
          >
            <BadgeCheck className="size-3.5" />
            Potvrđeno: nalog postoji u TiM ERP-u
          </Badge>
        )}
        {data.confirmed === false && (
          <Badge
            variant="outline"
            className="border-destructive/40 bg-destructive/10 text-destructive gap-1.5 py-1"
          >
            <TriangleAlert className="size-3.5" />
            Nalog nije pronađen na listi naloga
          </Badge>
        )}
      </div>

      {/* The two tables side by side on wide screens (user, 2026-12-14: smaller tables). */}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Stavke finansijskog naloga</h3>
          <div className="max-h-[24rem] overflow-auto rounded-md border">
            <table className={TABLE}>
              <thead className="bg-muted sticky top-0">
                <tr>
                  <th className="w-10 px-2 py-1.5 text-end font-medium">#</th>
                  <th className="px-2 py-1.5 text-start font-medium">Konto</th>
                  <th className={AMOUNT_HEAD}>Duguje</th>
                  <th className={AMOUNT_HEAD}>Potražuje</th>
                </tr>
              </thead>
              <tbody>
                {o.stavke.map((s, i) => (
                  <tr
                    key={i}
                    className={cn(
                      "border-t",
                      s.konto.startsWith("7") && "bg-success/5",
                    )}
                  >
                    <td className="text-muted-foreground px-2 py-1 text-end tabular-nums">
                      {i + 1}
                    </td>
                    <td className="px-2 py-1 tabular-nums">{s.konto}</td>
                    <td className={AMOUNT_CELL}>
                      {s.duguje ? formatAmount(s.duguje) : ""}
                    </td>
                    <td className={AMOUNT_CELL}>
                      {s.potrazuje ? formatAmount(s.potrazuje) : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-muted sticky bottom-0 font-semibold">
                <tr className="border-t">
                  <td className="px-2 py-1.5" colSpan={2}>
                    Ukupno ({o.stavke.length} stavki)
                  </td>
                  <td className="bg-brand/10 px-2 py-1.5 text-end tabular-nums">
                    {formatAmount(o.duguje)}
                  </td>
                  <td className="bg-brand/10 px-2 py-1.5 text-end tabular-nums">
                    {formatAmount(o.potrazuje)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Iznosi preneti na klasu 7</h3>
          <div className="overflow-auto rounded-md border">
            <table className={TABLE}>
              <thead className="bg-muted">
                <tr>
                  <th className="px-2 py-1.5 text-start font-medium">Konto</th>
                  <th className={AMOUNT_HEAD}>Duguje</th>
                  <th className={AMOUNT_HEAD}>Potražuje</th>
                  <th className={AMOUNT_HEAD}>Saldo</th>
                </tr>
              </thead>
              <tbody>
                {data.class_seven.length === 0 ? (
                  <tr className="border-t">
                    <td
                      colSpan={4}
                      className="text-muted-foreground px-2 py-3 text-center"
                    >
                      Nalog nema stavki na kontima klase 7.
                    </td>
                  </tr>
                ) : (
                  data.class_seven.map((r) => (
                    <tr key={r.konto} className="border-t">
                      <td className="px-2 py-1 font-medium tabular-nums">
                        {r.konto}
                      </td>
                      <td className={AMOUNT_CELL}>{formatAmount(r.duguje)}</td>
                      <td className={AMOUNT_CELL}>
                        {formatAmount(r.potrazuje)}
                      </td>
                      <td
                        className={cn(
                          AMOUNT_CELL,
                          r.saldo < 0
                            ? "text-success"
                            : r.saldo > 0
                              ? "text-destructive"
                              : "",
                        )}
                      >
                        {formatAmount(r.saldo)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {data.class_seven.length > 1 && (
                <tfoot className="bg-muted font-semibold">
                  <tr className="border-t">
                    <td className="px-2 py-1.5">Ukupno</td>
                    <td className="bg-brand/10 px-2 py-1.5 text-end tabular-nums">
                      {formatAmount(sevenD)}
                    </td>
                    <td className="bg-brand/10 px-2 py-1.5 text-end tabular-nums">
                      {formatAmount(sevenP)}
                    </td>
                    <td className="bg-brand/10 px-2 py-1.5 text-end tabular-nums">
                      {formatAmount(sevenD - sevenP)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <p className="text-muted-foreground text-xs">
            Saldo = Duguje − Potražuje: potražni saldo (zeleno) je dobitak,
            dugovni (crveno) gubitak.
          </p>
        </section>
      </div>
    </div>
  );
}
