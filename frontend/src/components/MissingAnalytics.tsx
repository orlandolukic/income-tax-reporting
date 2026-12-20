import { useEffect, useRef } from "react";
import { Siren } from "lucide-react";
import { NalogHover, useOrders } from "@/components/KontoAnalytic";
import { formatAmount } from "@/components/TimAccounts";
import { useLoaded } from "@/hooks/use-stages";

type Entry = { nalog: string | null; datum: string | null; duguje: number; potrazuje: number };
type Konto = { konto: string; name: string; duguje: number; potrazuje: number; saldo: number; entries: Entry[] };
type Missing = { checked: boolean; konta: Konto[] };

/** The orders of the entries without a code, each once, in the order of the card. */
const ordersOf = (entries: Entry[]) => [...new Set(entries.map((e) => e.nalog?.trim()).filter((n): n is string => !!n))];

/**
 * Alarm (user, 2026-12-20): amounts on the fixed assets' konta without an analytic code, so they belong
 * to no asset. Found in the synthetic report each time it is fetched (`version` changes); the orders to
 * correct come from the konto's card. Shows nothing when every amount has its code.
 */
export function MissingAnalytics({ year, row, version }: { year: number; row: number; version: string }) {
  const { data, reload } = useLoaded<Missing>(`/api/reporting-years/${year}/companies/${row}/tim-assets/missing-analytics`);
  const { orders, loadOrder } = useOrders(year, row);
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    void reload();
  }, [version, reload]);

  if (!data || data.konta.length === 0) return null;
  return (
    <section role="alert" className="border-destructive bg-destructive/5 overflow-hidden rounded-lg border-2 text-sm">
      <div className="bg-destructive/10 flex items-start gap-3 px-4 py-3">
        <Siren className="text-destructive mt-0.5 size-5 shrink-0 animate-pulse" />
        <div className="grid gap-0.5">
          <span className="text-destructive font-semibold">
            Osnovna sredstva: iznosi bez analitičke šifre na kontima {data.konta.map((k) => k.konto).join(", ")}
          </span>
          <span>
            Ovi iznosi nisu vezani ni za jedno sredstvo. U TiM ERP-u upišite šifru sredstva na stavke ovih naloga, pa
            ponovo preuzmite izveštaj.
          </span>
        </div>
      </div>
      <div data-scroll="missing-analytics" className="max-h-72 overflow-auto">
        <table className="w-full">
          <thead className="text-muted-foreground border-destructive/30 border-y text-xs">
            <tr>
              <th className="px-4 py-1.5 text-start font-medium">Konto</th>
              <th className="px-4 py-1.5 text-end font-medium">Duguje</th>
              <th className="px-4 py-1.5 text-end font-medium">Potražuje</th>
              <th className="px-4 py-1.5 text-end font-medium">Saldo</th>
              <th className="px-4 py-1.5 text-start font-medium">Nalozi bez šifre</th>
            </tr>
          </thead>
          <tbody>
            {data.konta.map((k) => (
              <tr key={k.konto} className="border-destructive/20 border-b align-top last:border-b-0">
                <td className="px-4 py-1.5">
                  <span className="font-semibold tabular-nums">{k.konto}</span>
                  {k.name && <span className="text-muted-foreground"> · {k.name}</span>}
                </td>
                <td className="px-4 py-1.5 text-end tabular-nums">{formatAmount(k.duguje)}</td>
                <td className="px-4 py-1.5 text-end tabular-nums">{formatAmount(k.potrazuje)}</td>
                <td className="text-destructive px-4 py-1.5 text-end font-semibold tabular-nums">{formatAmount(k.saldo)}</td>
                <td className="px-4 py-1.5">
                  <span className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
                    {ordersOf(k.entries).map((n) => (
                      <NalogHover key={n} nalog={n} konto={k.konto} analytic="" state={orders[n]} onOpen={(x) => void loadOrder(x)}>
                        {n}
                      </NalogHover>
                    ))}
                    {k.entries.length === 0 && <span className="text-muted-foreground">-</span>}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
