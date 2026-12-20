import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, TriangleAlert, Wand2 } from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatAmount } from "@/components/TimAccounts";
import { cn } from "@/lib/utils";
import { getLogger } from "@/logger";

const logger = getLogger("AssetFix");

interface Line {
  konto: string;
  sifra: string | null;
  duguje: number;
  potrazuje: number;
}
interface Suggestion {
  sifra: string;
  naziv: string;
  kind: "ready" | "check";
  explanation: string;
  lines: Line[];
  rest_duguje: number; // taken by the counter konto
  rest_potrazuje: number;
  counter: string | null;
  made: { nalog: string | null; document: string; made_by: string; made_at: string } | null;
}
interface Suggestions {
  suggestions: Suggestion[];
  document: string;
  datum: string;
}
interface Result {
  order: { nalog: string } | null;
  refreshed: boolean;
}

const DOCUMENT_MAX = 25;
const MAX_ITEMS = 200; // TIM's limit of an order
const round = (value: number) => Math.round(value * 100) / 100;
const hasRest = (s: Suggestion) => s.rest_duguje > 0 || s.rest_potrazuje > 0;
const money = (value: number) => (value ? formatAmount(value) : "");

/**
 * Suggestions for the assets that do not agree with the books (user, 2026-12-20), worked out by the
 * backend (app/assets_fix.py): what to book per asset, the ready ones checked, the larger differences
 * to be looked at first. The checked ones are booked by one financial order made in TiM ERP, after a
 * confirmation. `only`: opened from one asset's row.
 */
export function AssetFixDialog({
  year,
  row,
  only,
  onClose,
  onMade,
}: {
  year: number;
  row: number;
  only: string | null;
  onClose: () => void;
  onMade: () => void;
}) {
  const { markSessionExpired } = useAuth();
  const url = `/api/reporting-years/${year}/companies/${row}/tim-assets/suggestions`;
  const [data, setData] = useState<Suggestions | null>(null);
  const [focus, setFocus] = useState(only);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [counters, setCounters] = useState<Record<string, string>>({});
  const [document, setDocument] = useState("");
  const [date, setDate] = useState("");
  const [description, setDescription] = useState("Usklađivanje osnovnih sredstava sa finansijama");
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const request = async <T,>(path: string, init?: RequestInit): Promise<T | null> => {
    try {
      const res = await fetch(url + path, init);
      if (res.status === 401) {
        markSessionExpired();
        return null;
      }
      if (!res.ok) {
        const detail = (await res.json().catch(() => null))?.detail;
        setError(typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`);
        return null;
      }
      return (await res.json()) as T;
    } catch (err) {
      logger.error("Fixed assets suggestions request failed", err);
      setError("Nema veze sa serverom. Pokušajte ponovo.");
      return null;
    }
  };

  // The ready ones are checked, unless an order was already made for them.
  const readyOnes = (list: Suggestion[]) =>
    new Set(list.filter((s) => s.kind === "ready" && !s.made).map((s) => s.sifra));
  const load = async (keepTyped: boolean) => {
    const answer = await request<Suggestions>("");
    if (!answer) return;
    setData(answer);
    setChosen(readyOnes(answer.suggestions.filter((s) => !focus || s.sifra === focus)));
    setCounters(Object.fromEntries(answer.suggestions.map((s) => [s.sifra, s.counter ?? ""])));
    if (!keepTyped) {
      setDocument(answer.document);
      setDate(answer.datum);
    }
  };
  useEffect(() => {
    void load(false);
    // Once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const all = data?.suggestions ?? [];
  const shown = focus ? all.filter((s) => s.sifra === focus) : all;
  const picked = shown.filter((s) => chosen.has(s.sifra));
  const counterOk = (s: Suggestion) => !hasRest(s) || /^\d{3,10}$/.test(counters[s.sifra] ?? "");
  const itemCount = picked.reduce((n, s) => n + s.lines.length + (hasRest(s) ? 1 : 0), 0);
  const total = round(picked.reduce((sum, s) => sum + s.rest_duguje + s.lines.reduce((t, l) => t + l.duguje, 0), 0));
  const documentOk = document.trim().length > 0 && document.trim().length <= DOCUMENT_MAX;
  const dateOk = date.startsWith(`${year}-`);
  const missing = picked.filter((s) => !counterOk(s));
  const blocked =
    picked.length === 0
      ? "Izaberite sredstva za nalog."
      : missing.length > 0
        ? `Unesite protivkonto: ${missing.map((s) => s.sifra).join(", ")}.`
        : itemCount > MAX_ITEMS
          ? `Nalog može da ima najviše ${MAX_ITEMS} stavki.`
          : !documentOk || !dateOk
            ? "Proverite broj dokumenta i datum naloga."
            : null;
  const toggle = (codes: string[], on: boolean) =>
    setChosen((now) => {
      const next = new Set(now);
      for (const code of codes) {
        if (on) next.add(code);
        else next.delete(code);
      }
      return next;
    });

  const make = async () => {
    setConfirm(false);
    setMaking(true);
    setError(null);
    const answer = await request<Result>("/order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dokument: document.trim(),
        datum: date,
        opis: description,
        chosen: picked.map((s) => ({
          sifra: s.sifra,
          lines: s.lines,
          counter: hasRest(s) ? counters[s.sifra] : null,
        })),
      }),
    });
    if (answer) setResult(answer);
    else await load(true); // the state in TiM ERP may have changed: what is shown must be current
    setMaking(false);
    onMade();
  };

  const card = (s: Suggestion) => {
    const on = chosen.has(s.sifra);
    const lines = hasRest(s)
      ? [...s.lines, { konto: null, sifra: null, duguje: s.rest_duguje, potrazuje: s.rest_potrazuje }]
      : s.lines;
    return (
      <div key={s.sifra} className={cn("rounded-md border", on && "border-brand/50 bg-brand/5")}>
        <label className="flex cursor-pointer items-start gap-3 px-3 py-2">
          <Checkbox
            className="mt-1"
            checked={on}
            disabled={making || s.lines.length === 0}
            onCheckedChange={(v) => toggle([s.sifra], v === true)}
          />
          <span className="grid gap-0.5">
            <span className="font-semibold">
              <span className="font-mono">{s.sifra}</span> · {s.naziv}
            </span>
            <span className="text-muted-foreground text-sm">{s.explanation}</span>
            {s.made && (
              <span className="text-destructive text-sm">
                {s.made.nalog
                  ? `Za ovo sredstvo je već napravljen nalog ${s.made.nalog}`
                  : "Za ovo sredstvo je nalog možda već napravljen"}{" "}
                (dokument {s.made.document}, {new Date(s.made.made_at).toLocaleDateString("sr-Latn-RS")}): proverite ga u
                TiM ERP-u pre novog.
              </span>
            )}
          </span>
        </label>
        {lines.length > 0 && (
          <table className="w-full table-fixed border-t text-sm">
            <colgroup>
              <col />
              <col className="w-[24%]" />
              <col className="w-[22%]" />
              <col className="w-[22%]" />
            </colgroup>
            <thead className="text-muted-foreground text-xs">
              <tr className="border-b">
                <th className="border-r py-1 pr-2 pl-10 text-start font-medium">Konto</th>
                <th className="border-r px-2 py-1 text-start font-medium">Šifra sredstva</th>
                <th className="border-r px-2 py-1 text-end font-medium">Duguje</th>
                <th className="px-2 py-1 text-end font-medium">Potražuje</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} className="border-b last:border-b-0">
                  <td className="border-r py-1 pr-2 pl-10 font-mono">
                    {l.konto ?? (
                      <Input
                        className="h-7 w-28 font-mono"
                        inputMode="numeric"
                        maxLength={10}
                        placeholder="konto"
                        aria-label={`Protivkonto za sredstvo ${s.sifra}`}
                        aria-invalid={(on && !counterOk(s)) || undefined}
                        disabled={making}
                        value={counters[s.sifra] ?? ""}
                        onChange={(e) =>
                          setCounters((now) => ({ ...now, [s.sifra]: e.target.value.replace(/\D/g, "") }))
                        }
                      />
                    )}
                  </td>
                  <td className="text-muted-foreground border-r px-2 py-1">
                    {l.konto === null ? "protivkonto" : (l.sifra ?? "bez šifre")}
                  </td>
                  <td className="border-r px-2 py-1 text-end tabular-nums">{money(l.duguje)}</td>
                  <td className="px-2 py-1 text-end tabular-nums">{money(l.potrazuje)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  };

  const section = (title: string, note: string, list: Suggestion[], selectable: boolean) => {
    const on = list.filter((s) => chosen.has(s.sifra)).length;
    return (
      list.length > 0 && (
        <section className="grid gap-2">
          <div>
            <h3 className="flex items-center gap-2 font-semibold">
              {selectable && (
                <Checkbox
                  aria-label="Označi sve"
                  disabled={making}
                  checked={on === list.length ? true : on > 0 ? "indeterminate" : false}
                  onCheckedChange={() => toggle(list.map((s) => s.sifra), on < list.length)}
                />
              )}
              {title} ({list.length})
            </h3>
            <p className="text-muted-foreground text-sm">{note}</p>
          </div>
          {list.map(card)}
        </section>
      )
    );
  };

  return (
    // While the order is being made the dialog stays: its outcome must be seen.
    <Dialog open onOpenChange={(open) => !open && !making && onClose()}>
      <DialogContent className="flex h-[calc(100svh-2rem)] max-h-[calc(100svh-2rem)] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Predlozi usklađivanja</DialogTitle>
          <DialogDescription>
            Finansije se usklađuju sa programom osnovnih sredstava: predložene stavke dovode stanje sredstva na kontima na
            vrednosti iz programa.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {result ? (
          <div className="grid flex-1 place-content-center justify-items-center gap-3 text-center">
            <CheckCircle2 className="text-success size-10" />
            <p className="font-semibold">
              {result.order ? `Napravljen je finansijski nalog ${result.order.nalog}` : "Finansijski nalog je napravljen"}
            </p>
            <p className="text-muted-foreground text-sm">
              Broj dokumenta {document.trim()}.{" "}
              {result.refreshed
                ? "Stanje na kontima je ponovo preuzeto."
                : "Stanje na kontima nije ponovo preuzeto: kliknite na „Preuzmi ponovo“."}
            </p>
            <Button onClick={onClose}>Zatvori</Button>
          </div>
        ) : (
          <>
            <div className="-mr-3 grid flex-1 content-start gap-5 overflow-auto pr-3">
              {!data && !error && (
                <span className="text-muted-foreground flex items-center gap-2 text-sm">
                  <Loader2 className="size-4 animate-spin" />
                  Učitavanje predloga…
                </span>
              )}
              {data && shown.length === 0 && (
                <p className="text-muted-foreground py-8 text-center text-sm">Nema predloga za usklađivanje.</p>
              )}
              {section(
                "Spremno za knjiženje",
                "Razlike od zaokruživanja, do 1,00 dinara.",
                shown.filter((s) => s.kind === "ready"),
                !focus,
              )}
              {section(
                "Za proveru",
                "Veće razlike obično znače da neki dokument nedostaje ili je pogrešno knjižen. Najpre proverite uzrok; stavke su samo predlog.",
                shown.filter((s) => s.kind === "check"),
                false,
              )}
              {focus && data && all.length > shown.length && (
                <Button
                  variant="outline"
                  size="sm"
                  className="justify-self-start"
                  disabled={making}
                  onClick={() => {
                    setFocus(null);
                    setChosen((now) => new Set([...now, ...readyOnes(all)]));
                  }}
                >
                  Prikaži sve predloge ({all.length})
                </Button>
              )}
            </div>

            {data && shown.length > 0 && (
              <div className="grid gap-3 border-t pt-3">
                <div className="grid gap-3 sm:grid-cols-[13rem_10rem_minmax(0,1fr)]">
                  <label className="grid gap-1 text-sm font-medium">
                    Broj dokumenta
                    <Input
                      className="h-8"
                      maxLength={DOCUMENT_MAX}
                      value={document}
                      disabled={making}
                      aria-invalid={!documentOk || undefined}
                      onChange={(e) => setDocument(e.target.value.toUpperCase())}
                    />
                  </label>
                  <label className="grid gap-1 text-sm font-medium">
                    Datum naloga
                    <Input
                      type="date"
                      className="h-8"
                      min={`${year}-01-01`}
                      max={`${year}-12-31`}
                      value={date}
                      disabled={making}
                      aria-invalid={!dateOk || undefined}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-sm font-medium">
                    Opis
                    <Input
                      className="h-8"
                      maxLength={500}
                      value={description}
                      disabled={making}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-3">
                  <span className="text-muted-foreground mr-auto flex items-center gap-1.5 text-sm">
                    {making
                      ? "Provera stanja i pravljenje naloga u TiM ERP-u… može potrajati nekoliko minuta."
                      : (blocked ??
                        `Sredstava: ${picked.length} · stavki: ${itemCount} · duguje = potražuje: ${formatAmount(total)}`)}
                  </span>
                  <Button variant="outline" disabled={making} onClick={onClose}>
                    Otkaži
                  </Button>
                  <Button disabled={making || blocked !== null} onClick={() => setConfirm(true)}>
                    {making ? <Loader2 className="animate-spin" /> : <Wand2 />}
                    Napravi finansijski nalog
                  </Button>
                </div>
              </div>
            )}
          </>
        )}

        <AlertDialog open={confirm} onOpenChange={setConfirm}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Napraviti finansijski nalog u TiM ERP-u?</AlertDialogTitle>
              <AlertDialogDescription>
                Nalog {document.trim()} od {date.split("-").reverse().join(".")}. sa {itemCount} stavki (sredstava:{" "}
                {picked.length}), duguje i potražuje po {formatAmount(total)}, upisuje se u poslovne knjige firme.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {picked.some((s) => s.kind === "check" || s.made) && (
              <p className="text-destructive flex items-start gap-2 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                Među izabranima su sredstva koja treba najpre proveriti:{" "}
                {picked
                  .filter((s) => s.kind === "check" || s.made)
                  .map((s) => s.sifra)
                  .join(", ")}
                .
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel>Otkaži</AlertDialogCancel>
              <AlertDialogAction onClick={() => void make()}>Napravi nalog</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
