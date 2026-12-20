import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { formatAmount } from "@/components/TimAccounts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { TaxForm } from "@/hooks/use-tax-depreciation";
import { cn } from "@/lib/utils";

/** One line of the asset's tax calculation, as the table shows it: label and value. */
export type TaxLine = { label: string; value: number | null; kind?: "amount" | "number" | "rate"; strong?: boolean };

/** The asset clicked in Poreska amortizacija: its row of the tax calculation and, when linked, its register card. */
export type TaxAssetTarget = {
  form: TaxForm;
  name: string;
  code: string | null;
  candidates: string[];
  lines: TaxLine[];
  asset: Record<string, unknown> | null; // the register's asset, every field as TIM gave it
};

type Item = { datum?: string | null; vrsta?: string | null; nabavna_vrednost?: number | null; ispravka_vrednosti?: number | null };

const day = (v: unknown) => {
  const iso = typeof v === "string" ? v.slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join(".") + "." : v ? String(v) : "-";
};
const rate = (v: unknown) => (typeof v === "number" ? `${formatAmount(v).replace(/,?0+$/, "")}%` : "-");
const amount = (v: unknown) => (typeof v === "number" ? formatAmount(v) : "-");
const plain = (v: unknown) => (v === null || v === undefined || v === "" ? "-" : String(v));
/** "0041 · Računarske mašine" for a {sifra, naziv} pair. */
const coded = (v: unknown) => {
  if (!v || typeof v !== "object") return plain(v);
  const o = v as { sifra?: unknown; naziv?: unknown };
  return [o.sifra, o.naziv].filter((x) => x !== null && x !== undefined && x !== "").join(" · ") || "-";
};

// The register's fields with their labels, in the order of TiM ERP's card; `seen` keeps the rest for "Ostali podaci".
const BASIC: [string, string, (v: unknown) => string][] = [
  ["sifra", "Šifra", plain],
  ["naziv", "Naziv", plain],
  ["kolicina", "Količina", (v) => (typeof v === "number" ? String(v).replace(".", ",") : "-")],
  ["grupa", "Grupa", coded],
  ["grupa_poreske_amortizacije", "Poreska grupa", plain],
  ["procenat_amortizacije", "Stopa amortizacije", rate],
  ["poreski_procenat", "Poreska stopa", rate],
  ["datum_nabavke", "Datum nabavke", day],
  ["datum_aktivacije", "Datum aktivacije", day],
  ["datum_otpisa", "Datum otpisa", day],
  ["datum_rashoda", "Datum rashoda", day],
  ["dobavljac", "Dobavljač", coded],
  ["org_jedinica", "Organizaciona jedinica", coded],
  ["kreirao", "Kreirao", coded],
  ["izmenio", "Izmenio", coded],
];
const VALUES: [string, string][] = [
  ["nabavna_vrednost", "Nabavna vrednost"],
  ["ispravka_vrednosti_na_pocetku_godine", "Ispravka vrednosti na početku godine"],
  ["ispravka_vrednosti", "Ispravka vrednosti"],
  ["trenutna_vrednost", "Sadašnja vrednost"],
];
const ACCOUNTS: [string, string][] = [
  ["nabavna_vrednost", "Nabavna vrednost"],
  ["ispravka_vrednosti", "Ispravka vrednosti"],
  ["trosak", "Trošak amortizacije"],
];
const OPENING: [string, string][] = [
  ["kolicina", "Količina"],
  ["nabavna_vrednost", "Nabavna vrednost"],
  ["ispravka_vrednosti", "Ispravka vrednosti"],
];
const SHOWN = new Set([...BASIC.map(([k]) => k), ...VALUES.map(([k]) => k), "konta", "pocetno_stanje", "stavke_obracuna", "napomena"]);
const OTHER_LABELS: Record<string, string> = { zbir_stavki_slaze: "Stavke daju ukupne vrednosti", dodatna_polja: "Dodatna polja" };

/** Any other value TIM gives: yes / no, a coded pair, a list of fields, or the text. */
function anyValue(v: unknown): ReactNode {
  if (typeof v === "boolean") return v ? "Da" : "Ne";
  if (typeof v === "number") return formatAmount(v);
  if (Array.isArray(v)) return v.length === 0 ? "-" : v.map((x) => (typeof x === "object" ? coded(x) : plain(x))).join("; ");
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("sifra" in o || "naziv" in o) return coded(o);
    return (
      <dl className="grid grid-cols-[auto_1fr] gap-x-3">
        {Object.entries(o).map(([k, x]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd>{plain(typeof x === "object" ? JSON.stringify(x) : x)}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return plain(v);
}

const label = (key: string) => OTHER_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, " ");

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** Label | value rows in a framed list. */
function Facts({ rows }: { rows: { label: string; value: ReactNode; numeric?: boolean; strong?: boolean }[] }) {
  return (
    <dl className="divide-y rounded-md border text-sm">
      {rows.map((r) => (
        <div key={r.label} className={cn("grid grid-cols-[45%_1fr] gap-3 px-3 py-1.5", r.strong && "bg-brand/5")}>
          <dt className="text-muted-foreground">{r.label}</dt>
          <dd className={cn("break-words", r.numeric && "text-end tabular-nums", r.strong && "font-semibold")}>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Side panel of an asset of Poreska amortizacija (user, 2026-12-20): opened by a click on its name. Its
 * row of the tax calculation, then every field of its card in TiM ERP's fixed assets register (basic
 * data, values, konta, opening balance, calculation items, note; any other field TIM gives under
 * "Ostali podaci"), so nothing of the asset is left out.
 */
export function TaxAssetSheet({
  year,
  target,
  onClose,
  onOpenAsset,
}: {
  year: number;
  target: TaxAssetTarget | null;
  onClose: () => void;
  onOpenAsset: (sifra: string) => void;
}) {
  const asset = target?.asset ?? null;
  const items = (Array.isArray(asset?.stavke_obracuna) ? asset.stavke_obracuna : []) as Item[];
  const sum = (key: "nabavna_vrednost" | "ispravka_vrednosti") =>
    Math.round(items.reduce((s, i) => s + (i[key] ?? 0), 0) * 100) / 100;
  const konta = (asset?.konta ?? {}) as Record<string, unknown>;
  const opening = asset?.pocetno_stanje as Record<string, unknown> | null | undefined;
  const others = asset ? Object.entries(asset).filter(([k, v]) => !SHOWN.has(k) && v !== null && v !== undefined && v !== "") : [];
  const writtenOff = asset?.datum_otpisa;

  return (
    <Sheet open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-xl">
        {target && (
          <>
            <SheetHeader>
              <SheetTitle className="pe-6 leading-snug break-words">{target.name}</SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-2">
                {target.code ? <Badge variant="outline" className="font-mono">{target.code}</Badge> : null}
                <Badge className="bg-brand text-brand-foreground">{target.form}</Badge>
                {asset &&
                  (writtenOff ? (
                    <Badge variant="destructive">Otpisano {day(writtenOff)}</Badge>
                  ) : (
                    <Badge variant="outline" className="border-success/40 text-success">U upotrebi</Badge>
                  ))}
              </SheetDescription>
              {target.code && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-1 w-fit"
                  onClick={() => {
                    onClose();
                    onOpenAsset(target.code!);
                  }}
                >
                  <ExternalLink />
                  Prikaži u pregledu sredstava
                </Button>
              )}
            </SheetHeader>

            <div className="grid gap-5 overflow-y-auto px-4 pb-6">
              <Section title={`Poreska amortizacija ${year}. (obrazac ${target.form})`}>
                <Facts
                  rows={target.lines.map((l) => ({
                    label: l.label,
                    value: l.value === null ? "-" : l.kind === "number" ? String(l.value) : l.kind === "rate" ? rate(l.value) : formatAmount(l.value),
                    numeric: true,
                    strong: l.strong,
                  }))}
                />
              </Section>

              {!asset ? (
                <p className="text-muted-foreground rounded-md border border-dashed px-3 py-2 text-sm">
                  {target.candidates.length > 1
                    ? `Naziv odgovara sredstvima ${target.candidates.join(", ")} u pregledu sredstava; nije jasno koje je, pa podaci iz registra nisu prikazani.`
                    : "Sredstvo nije pronađeno u pregledu sredstava, pa podaci iz registra nisu prikazani."}
                </p>
              ) : (
                <>
                  <Section title="Osnovni podaci">
                    <Facts rows={BASIC.map(([k, l, f]) => ({ label: l, value: f(asset[k]) }))} />
                  </Section>
                  <Section title="Vrednosti">
                    <Facts rows={VALUES.map(([k, l]) => ({ label: l, value: amount(asset[k]), numeric: true, strong: k === "trenutna_vrednost" }))} />
                  </Section>
                  <Section title="Konta">
                    <Facts rows={ACCOUNTS.map(([k, l]) => ({ label: l, value: plain(konta[k]), numeric: true }))} />
                  </Section>
                  {opening && (
                    <Section title="Početno stanje">
                      <Facts
                        rows={OPENING.map(([k, l]) => ({
                          label: l,
                          value: k === "kolicina" ? plain(opening[k]) : amount(opening[k]),
                          numeric: true,
                        }))}
                      />
                    </Section>
                  )}
                  <Section title={`Stavke obračuna (${items.length})`}>
                    {items.length === 0 ? (
                      <p className="text-muted-foreground text-sm">Sredstvo nema stavki obračuna.</p>
                    ) : (
                      <div className="overflow-auto rounded-md border">
                        <table className="w-full table-fixed text-sm">
                          <TableHeader className="bg-muted">
                            <TableRow>
                              <TableHead className="w-[22%] border-r">Datum</TableHead>
                              <TableHead className="border-r">Vrsta</TableHead>
                              <TableHead className="w-[26%] border-r text-end">Nabavna vrednost</TableHead>
                              <TableHead className="w-[26%] text-end">Ispravka vrednosti</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {items.map((i, n) => (
                              <TableRow
                                key={n}
                                className={cn(String(i.datum ?? "").slice(0, 4) === String(year) && "bg-brand/5")}
                              >
                                <TableCell className="border-r tabular-nums">{day(i.datum)}</TableCell>
                                <TableCell className="border-r whitespace-normal">{plain(i.vrsta)}</TableCell>
                                <TableCell className="border-r text-end tabular-nums">{amount(i.nabavna_vrednost)}</TableCell>
                                <TableCell className="text-end tabular-nums">{amount(i.ispravka_vrednosti)}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                          <TableFooter className="bg-muted">
                            <TableRow>
                              <TableCell colSpan={2} className="border-r font-semibold">Ukupno</TableCell>
                              <TableCell className="border-r text-end font-semibold tabular-nums">{formatAmount(sum("nabavna_vrednost"))}</TableCell>
                              <TableCell className="text-end font-semibold tabular-nums">{formatAmount(sum("ispravka_vrednosti"))}</TableCell>
                            </TableRow>
                          </TableFooter>
                        </table>
                      </div>
                    )}
                  </Section>
                  <Section title="Napomena">
                    <p className="rounded-md border px-3 py-2 text-sm break-words whitespace-pre-wrap">{plain(asset.napomena)}</p>
                  </Section>
                  {others.length > 0 && (
                    <Section title="Ostali podaci">
                      <Facts rows={others.map(([k, v]) => ({ label: label(k), value: anyValue(v) }))} />
                    </Section>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
