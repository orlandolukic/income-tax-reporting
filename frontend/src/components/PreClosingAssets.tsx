import { useMemo, useState } from "react";
import { CheckCircle2, Loader2, RefreshCw, Search, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AssetBooksDialog, type AssetBooksTarget } from "@/components/AssetBooksDialog";
import { AssetProgramDialog, type AssetProgramTarget } from "@/components/AssetProgramDialog";
import { useAssetsReconciliation } from "@/hooks/use-assets-reconciliation";
import { cn } from "@/lib/utils";
import { formatAmount } from "@/components/TimAccounts";
import type { useTimAssets } from "@/hooks/use-tim-assets";
import { matches } from "@/lib/search";

/**
 * Predzaključne radnje, subtab "Pregled sredstava" (user, 2026-12-19): TiM ERP's fixed assets
 * register, stored and read again once a day or on "Preuzmi ponovo" (the hook lives in PreClosingPage);
 * a loading indicator while TiM ERP is read, the assets shown as they come.
 */
export function PreClosingAssets({
  year,
  row,
  data,
}: {
  year: number;
  row: number;
  data: ReturnType<typeof useTimAssets>;
}) {
  const { assets, totals, total, loading, error, fetchAgain, fetchedAt, fetchedBy, complete } = data;
  const [query, setQuery] = useState("");
  const recon = useAssetsReconciliation(year, row, !loading && complete, fetchedAt);
  const books = recon.state?.by_asset ?? {};
  // The program's values without unbooked calculations (user, 2026-12-19); TIM's own until compared.
  const prog = (a: (typeof assets)[number]) => {
    const b = books[a.sifra];
    return {
      nabavna: b?.program_nabavna ?? a.nabavna_vrednost,
      ispravka: b?.program_ispravka ?? a.ispravka_vrednosti,
      sadasnja: b?.program_sadasnja ?? a.trenutna_vrednost,
      excluded: b?.excluded ?? [],
    };
  };
  const progTotal = (kind: "nabavna" | "ispravka" | "sadasnja") =>
    Math.round(assets.reduce((s, a) => s + (prog(a)[kind] ?? 0), 0) * 100) / 100;
  const excludedNote = (a: (typeof assets)[number]) =>
    prog(a)
      .excluded.map(
        (e) =>
          `Bez neproknjiženog obračuna ${e.vrsta ?? ""} od ${(e.datum ?? "").split("-").reverse().join(".")}.: ${formatAmount(e.ispravka || e.nabavna)}`,
      )
      .join("\n");
  const [assetCard, setAssetCard] = useState<AssetBooksTarget | null>(null);
  const [programCard, setProgramCard] = useState<AssetProgramTarget | null>(null);
  const off = (a: number | null | undefined, b: number | null | undefined) =>
    a != null && b != null && Math.abs(a - b) >= 0.005;
  // The asset's balance on its konto (financial books), red when it differs from the program.
  const bookCell = (
    asset: (typeof assets)[number],
    value: number | null | undefined,
    program: number | null | undefined,
    last = false,
  ) => (
    <TableCell
      className={cn(
        "text-end tabular-nums",
        last ? "border-r-4" : "border-r",
        off(value, program) && "bg-destructive/10 text-destructive font-semibold",
      )}
      title={off(value, program) ? `Razlika ${formatAmount((value ?? 0) - (program ?? 0))}` : undefined}
    >
      {value == null ? (
        recon.loading ? (
          <Loader2 className="text-muted-foreground ml-auto size-3.5 animate-spin" />
        ) : (
          <span className="text-muted-foreground">-</span>
        )
      ) : (
        <button
          type="button"
          className="cursor-pointer tabular-nums underline-offset-2 hover:underline"
          title={off(value, program) ? undefined : "Stanje sredstva na kontima"}
          onClick={() =>
            setAssetCard({
              sifra: asset.sifra,
              naziv: asset.naziv,
              kontoNabavna: asset.konta?.nabavna_vrednost ?? null,
              kontoIspravka: asset.konta?.ispravka_vrednosti ?? null,
              nabavna: prog(asset).nabavna,
              ispravka: prog(asset).ispravka,
              sadasnja: prog(asset).sadasnja,
              excludedNote: excludedNote(asset) || null,
            })
          }
        >
          {formatAmount(value)}
        </button>
      )}
    </TableCell>
  );
  const bookTotal = (kind: "nabavna" | "ispravka") =>
    Object.values(books).reduce((sum, b) => sum + (b[kind] ?? 0), 0);
  // Present value in the books = purchase value - depreciation (known when both are).
  const bookPresent = (sifra: string) => {
    const b = books[sifra];
    return b?.nabavna != null && b?.ispravka != null ? Math.round((b.nabavna - b.ispravka) * 100) / 100 : null;
  };
  // Does the row of the program agree with the books (user, 2026-12-19)? A check, a warning with
  // the differences, or "-" while the books are not known.
  const linkCell = (a: (typeof assets)[number]) => {
    const b = books[a.sifra];
    const problems: string[] = [];
    if (!a.konta?.nabavna_vrednost) problems.push("nema konta nabavne vrednosti");
    if (!a.konta?.ispravka_vrednosti) problems.push("nema konta ispravke vrednosti");
    const p = prog(a);
    if (off(b?.nabavna, p.nabavna))
      problems.push(`nabavna vrednost: razlika ${formatAmount((b?.nabavna ?? 0) - (p.nabavna ?? 0))}`);
    if (off(b?.ispravka, p.ispravka))
      problems.push(`ispravka vrednosti: razlika ${formatAmount((b?.ispravka ?? 0) - (p.ispravka ?? 0))}`);
    const unknown = !problems.length && (b?.nabavna == null || b?.ispravka == null);
    if ((a.nabavna_vrednost ?? 0) !== 0 && b?.nabavna == null && !recon.loading && a.konta?.nabavna_vrednost)
      problems.push("sredstvo nema stavki na kontu nabavne vrednosti");
    return (
      <TableCell className="text-center" title={problems.length ? problems.join("\n") : undefined}>
        {problems.length ? (
          <span className="text-destructive inline-flex items-center gap-1 text-xs font-semibold">
            <TriangleAlert className="size-4" />
            Ne slaže se
          </span>
        ) : unknown ? (
          recon.loading ? (
            <Loader2 className="text-muted-foreground mx-auto size-3.5 animate-spin" />
          ) : (
            <span className="text-muted-foreground">-</span>
          )
        ) : (
          <CheckCircle2 className="text-success mx-auto size-4" aria-label="Slaže se" />
        )}
      </TableCell>
    );
  };
  const shown = useMemo(
    () => (query.trim() ? assets.filter((a) => matches(query, [a.sifra, a.naziv, a.grupa?.naziv])) : assets),
    [assets, query],
  );

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            className="h-8 w-64 pl-8"
            placeholder="Pretraga sredstava"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {loading && (
          <span className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Učitavanje osnovnih sredstava iz TiM ERP-a
            {total !== null ? ` (${assets.length} od ${total})` : "…"}
          </span>
        )}
        {!loading && recon.loading && (
          <span className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            {recon.fetching ? `Preuzimanje stanja konta ${recon.fetching} iz finansija…` : "Poređenje sa finansijama…"}
          </span>
        )}
        {fetchedAt && !loading && (
          <span className="text-muted-foreground ml-auto text-xs">
            Preuzeto {new Date(fetchedAt).toLocaleString("sr-Latn-RS", { dateStyle: "short", timeStyle: "short" })}
            {fetchedBy ? ` · ${fetchedBy}` : ""}
            {!complete && " · nepotpuno"}
          </span>
        )}
        <Button
          size="sm"
          variant="outline"
          className={fetchedAt && !loading ? "h-8" : "ml-auto h-8"}
          onClick={() => void fetchAgain()}
          disabled={loading}
        >
          <RefreshCw className={loading ? "animate-spin" : undefined} />
          Preuzmi ponovo
        </Button>
      </div>

      {programCard && <AssetProgramDialog target={programCard} onClose={() => setProgramCard(null)} />}
      {assetCard && (
        <AssetBooksDialog year={year} row={row} target={assetCard} onClose={() => setAssetCard(null)} />
      )}

      {recon.error && (
        <Alert variant="destructive">
          <AlertDescription>{recon.error}</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading && assets.length === 0 ? (
        <div className="grid gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : assets.length === 0 ? (
        !error && <p className="text-muted-foreground py-8 text-center text-sm">Firma nema osnovnih sredstava.</p>
      ) : (
        <div className="max-h-[calc(100svh-22rem)] overflow-auto rounded-md border">
          <table className="w-full caption-bottom text-sm">
            <TableHeader className="bg-muted sticky top-0 z-10">
              {/* Two tables side by side (user, 2026-12-19): the fixed assets program, then the
                  financial books (the asset's konta); a thick line between them. */}
              <TableRow>
                <TableHead colSpan={7} className="border-r-4 border-b text-center font-semibold">
                  Osnovna sredstva (program)
                </TableHead>
                <TableHead colSpan={4} className="bg-brand/10 text-brand border-b text-center font-semibold">
                  Finansijsko knjigovodstvo (konta)
                </TableHead>
              </TableRow>
              <TableRow>
                <TableHead className="w-24 border-r">Šifra</TableHead>
                <TableHead className="border-r">Naziv</TableHead>
                <TableHead className="border-r">Grupa</TableHead>
                <TableHead className="border-r text-end">Stopa</TableHead>
                <TableHead className="border-r text-end">Nabavna vrednost</TableHead>
                <TableHead className="border-r text-end">Ispravka vrednosti</TableHead>
                <TableHead className="border-r-4 text-end">Sadašnja vrednost</TableHead>
                <TableHead className="bg-brand/10 border-r text-end">Nabavna vrednost</TableHead>
                <TableHead className="bg-brand/10 border-r text-end">Ispravka vrednosti</TableHead>
                <TableHead className="bg-brand/10 border-r text-end">Sadašnja vrednost</TableHead>
                <TableHead className="bg-brand/10 text-center">Veza</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((a, i) => (
                <TableRow key={`${a.sifra}-${i}`}>
                  <TableCell className="border-r font-mono text-xs">{a.sifra}</TableCell>
                  <TableCell className="border-r whitespace-normal">{a.naziv}</TableCell>
                  <TableCell className="text-muted-foreground border-r whitespace-normal">
                    {a.grupa?.naziv ?? a.grupa_poreske_amortizacije ?? "-"}
                  </TableCell>
                  <TableCell className="border-r text-end tabular-nums">
                    {a.procenat_amortizacije != null ? `${formatAmount(a.procenat_amortizacije)} %` : "-"}
                  </TableCell>
                  <TableCell className="border-r text-end tabular-nums">{formatAmount(prog(a).nabavna ?? 0)}</TableCell>
                  <TableCell className="border-r text-end tabular-nums" title={excludedNote(a) || undefined}>
                    {/* Unbooked calculations left out (user, 2026-12-19): a mark with the details. */}
                    {prog(a).excluded.length > 0 && (
                      <span className="text-muted-foreground mr-1 align-super text-[10px]">*</span>
                    )}
                    <button
                      type="button"
                      className="cursor-pointer tabular-nums underline-offset-2 hover:underline"
                      onClick={() =>
                        setProgramCard({ sifra: a.sifra, naziv: a.naziv, items: books[a.sifra]?.items ?? [] })
                      }
                    >
                      {formatAmount(prog(a).ispravka ?? 0)}
                    </button>
                  </TableCell>
                  <TableCell className="border-r-4 text-end font-medium tabular-nums">
                    {formatAmount(prog(a).sadasnja ?? 0)}
                  </TableCell>
                  {bookCell(a, books[a.sifra]?.nabavna, prog(a).nabavna)}
                  {bookCell(a, books[a.sifra]?.ispravka, prog(a).ispravka)}
                  {bookCell(a, bookPresent(a.sifra), prog(a).sadasnja)}
                  {linkCell(a)}
                </TableRow>
              ))}
            </TableBody>
            {totals && !query.trim() && (
              <TableFooter className="bg-muted sticky bottom-0">
                <TableRow>
                  <TableCell colSpan={4} className="border-r font-semibold">
                    Ukupno ({total ?? assets.length})
                  </TableCell>
                  <TableCell className="border-r text-end font-semibold tabular-nums">
                    {formatAmount(progTotal("nabavna"))}
                  </TableCell>
                  <TableCell className="border-r text-end font-semibold tabular-nums">
                    {formatAmount(progTotal("ispravka"))}
                  </TableCell>
                  <TableCell className="border-r-4 text-end font-semibold tabular-nums">
                    {formatAmount(progTotal("sadasnja"))}
                  </TableCell>
                  <TableCell
                    className={cn(
                      "border-r text-end font-semibold tabular-nums",
                      off(bookTotal("nabavna"), progTotal("nabavna")) && "text-destructive",
                    )}
                  >
                    {formatAmount(bookTotal("nabavna"))}
                  </TableCell>
                  <TableCell
                    className={cn(
                      "border-r text-end font-semibold tabular-nums",
                      off(bookTotal("ispravka"), progTotal("ispravka")) && "text-destructive",
                    )}
                  >
                    {formatAmount(bookTotal("ispravka"))}
                  </TableCell>
                  <TableCell
                    className={cn(
                      "border-r text-end font-semibold tabular-nums",
                      off(bookTotal("nabavna") - bookTotal("ispravka"), progTotal("sadasnja")) && "text-destructive",
                    )}
                  >
                    {formatAmount(bookTotal("nabavna") - bookTotal("ispravka"))}
                  </TableCell>
                  <TableCell />
                </TableRow>
              </TableFooter>
            )}
          </table>
        </div>
      )}
    </div>
  );
}
