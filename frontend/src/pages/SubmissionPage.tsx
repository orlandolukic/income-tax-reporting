import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  ArrowLeft,
  ArrowRight,
  BookCheck,
  Calculator,
  CalendarCheck,
  Check,
  CircleDashed,
  FileSignature,
  Info,
  Landmark,
  Loader2,
  Lock,
  ReceiptText,
  Repeat,
  Send,
  UserRound,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { YearBadge } from "@/components/CompanySteps";
import { GpdgStep } from "@/components/SubmissionGpdg";
import { TaxTotalStep } from "@/components/SubmissionTaxTotal";
import { HeaderSlotContent } from "@/components/HeaderSearch";
import { ClosingStep, type Closing } from "@/components/SubmissionClosing";
import {
  YearClosingStep,
  type YearClosing,
  type YearOrderState,
} from "@/components/SubmissionYearClosing";
import { Main } from "@/components/layout/Main";
import { formatDateTime } from "@/components/Pb1ReportHistory";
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
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";

const logger = getLogger("SubmissionPage");

/**
 * "Predaja izveštaja" (user, 2026-12-14): replaces "Označi kao predat" with a page of seven steps.
 * Each step gets its own implementation; for now step 1 (Pregled: the key figures of the reports)
 * is done, steps 2-6 are placeholders, and step 7 holds the old "Označi kao predat".
 */
type StepKey =
  | "pregled"
  | "gpdg"
  | "ukupan-porez"
  | "zatvaranje-klasa"
  | "zatvaranje-godine"
  | "preknjizenje"
  | "obaveza"
  | "podnosenje"
  | "potpisivanje";

type Step = {
  key: StepKey;
  label: string;
  description: string;
  icon: typeof Landmark;
  pending?: boolean; // not implemented yet: can't be finished, so it doesn't lock the steps after it
  cardDescription?: boolean; // false: the description only in the step list, not in the card (user, 2026-12-14)
};

function steps(formType: string): Step[] {
  return [
    {
      key: "pregled",
      label: "Pregled",
      description: "Bruto dobit, poreska osnovica, porez, akontacija",
      icon: Calculator,
    },
    // Only PPDG-1S companies (user, 2026-12-15): the person's yearly income tax.
    ...(formType === "PPDG-1S"
      ? [
          {
            key: "gpdg" as const,
            label: "GPDG",
            description: "Godišnji porez na dohodak građana",
            icon: UserRound,
          },
          {
            key: "ukupan-porez" as const,
            label: "Ukupna obaveza za porez",
            description: "Specifikacija: PPDG-1S i GPDG",
            icon: ReceiptText,
          },
        ]
      : []),
    {
      key: "zatvaranje-klasa",
      label: "Zatvaranje klasa 5 i 6",
      description: "Prenos salda klasa 5 i 6 na klasu 7",
      icon: BookCheck,
    },
    {
      key: "zatvaranje-godine",
      label: "Zatvaranje tekuće godine",
      description: "Prenos klase 7 na kapital i obavezu za porez",
      cardDescription: false,
      icon: CalendarCheck,
    },
    {
      key: "preknjizenje",
      label: "Preknjiženje u narednoj godini",
      description: "Preuzimanje početnog stanja",
      icon: Repeat,
      pending: true,
    },
    {
      key: "obaveza",
      label: "Iznos za plaćanje poreza",
      description: "Obaveza za porez",
      icon: Wallet,
      pending: true,
    },
    {
      key: "podnosenje",
      label: `Podnošenje ${formType}`,
      description: "Predaja poreske prijave",
      icon: Send,
      pending: true,
    },
    {
      key: "potpisivanje",
      label: "Potpisivanje i kompletiranje",
      description: "Potpis i označavanje kao predat",
      icon: FileSignature,
    },
  ];
}

type Figure = {
  key: string;
  label: string;
  preliminary: number | null;
  final: number | null;
};

type AdvancePart = {
  key: "business" | "capital";
  line: number;
  amount: number;
  tax: number;
  advance: number;
};
type Overview = {
  advance_parts: AdvancePart[];
  year: number;
  row: number;
  company: string;
  pib?: string | null;
  form_label: string;
  tax_rate: number;
  figures: Figure[];
  loss_preliminary: boolean;
  loss_final: boolean;
  preliminary_done: boolean;
  gfi_done: boolean;
  final_created: boolean;
  final_done: boolean;
  tax_total_done?: boolean; // PPDG-1S: step "Ukupna obaveza za porez" finished the same way
  gpdg_done?: boolean; // PPDG-1S: step "GPDG" finished with "Sledeći korak"
  overview_done?: boolean; // step 1 "Pregled" reviewed: "Sledeći korak" clicked on it
  submitted_at?: string | null;
};

export default function SubmissionPage() {
  const params = useParams();
  const year = Number(params.year);
  const row = Number(params.row);
  const navigate = useNavigate();
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);

  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/reporting-years/${year}/companies/${row}`;

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${base}/pb1-submission/overview`);
      if (res.status === 401) {
        expired.current();
        return;
      }
      if (!res.ok) {
        const detail = (await res.json().catch(() => null))?.detail;
        setError(
          typeof detail === "string"
            ? detail
            : `Greška na serveru (HTTP ${res.status}).`,
        );
        return;
      }
      setData(await res.json());
      setError(null);
    } catch (err) {
      logger.error("Loading the submission overview failed", err);
      setError("Nema veze sa serverom. Pokušajte ponovo.");
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  // Which steps are done (user, 2026-12-14): a checkmark in the step list and in the step's title.
  // Step 2: the closing order ZAT_KL_56 exists in TiM ERP (checked when the page opens, then
  // updated by the step itself after every overview, making or deleting).
  const [closingDone, setClosingDone] = useState<boolean | null>(null);
  const [closingChecking, setClosingChecking] = useState(true);
  const [titleSlot, setTitleSlot] = useState<HTMLDivElement | null>(null);
  // Everything TiM ERP is asked is read once, when Predaja is entered (user, 2026-12-14: not on
  // every step change): step 2's overview (with the order ZAT_KL_56), step 3's real year closing
  // and its order ZAT_GOD. The steps show these copies and read again only on their buttons
  // ("Osveži", making, deleting), which update the copies here. The page is one route
  // (/predaja/:step?), so changing the step keeps it; entering Predaja again reads everything anew.
  const [closing, setClosing] = useState<Closing | null>(null);
  const onClosingData = useCallback((answer: Closing) => {
    setClosing(answer);
    setClosingDone(Boolean(answer.order));
  }, []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`${base}/tim-closing`);
        if (res.ok && !cancelled) onClosingData((await res.json()) as Closing);
      } catch (err) {
        logger.warning("Reading the closing of classes 5 and 6 failed", err);
      } finally {
        if (!cancelled) setClosingChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [base, onClosingData]);

  const [yearReal, setYearReal] = useState<YearClosing | null>(null);
  const [yearRealLoading, setYearRealLoading] = useState(true);
  const loadYearReal = useCallback(async () => {
    setYearRealLoading(true);
    try {
      const res = await fetch(`${base}/pb1-submission/year-closing`);
      if (res.ok) setYearReal((await res.json()) as YearClosing);
    } catch (err) {
      logger.warning("Reading the year closing failed", err);
    } finally {
      setYearRealLoading(false);
    }
  }, [base]);
  useEffect(() => {
    void loadYearReal();
  }, [loadYearReal]);
  // Step 2 made or deleted ZAT_KL_56 (a button): step 3 is computed from it, so it is read again.
  const closingNalog = closing?.order?.nalog ?? null;
  const lastNalog = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (closingChecking) return;
    if (lastNalog.current !== undefined && lastNalog.current !== closingNalog)
      void loadYearReal();
    lastNalog.current = closingNalog;
  }, [closingNalog, closingChecking, loadYearReal]);
  // Step 3: its financial order (Broj dokumenta ZAT_GOD) exists in TiM ERP (user, 2026-12-14);
  // read when the page opens, then kept by the step after making or deleting it. While it exists,
  // opening step 3 shows its substep 2 "Finansijski nalog".
  const [yearOrder, setYearOrder] = useState<YearOrderState>(null);
  const [yearOrderChecking, setYearOrderChecking] = useState(true);
  const loadYearOrder = useCallback(async () => {
    setYearOrderChecking(true);
    try {
      const res = await fetch(`${base}/pb1-submission/year-closing/order`);
      if (res.ok) setYearOrder((await res.json()) as YearOrderState);
    } catch (err) {
      logger.warning("Checking the year-closing order failed", err);
    } finally {
      setYearOrderChecking(false);
    }
  }, [base]);

  // What is loading now (user, 2026-12-14): a bar with a spinning icon above the step list and
  // the step, and a spinner in the step list for a step that is loading. The steps report their
  // own work through onBusy (source -> label).
  const [busy, setBusy] = useState<Record<string, string | null>>({});
  const reportBusy = useCallback(
    (source: string, label: string | null) =>
      setBusy((b) => (b[source] === label ? b : { ...b, [source]: label })),
    [],
  );
  useEffect(() => {
    void loadYearOrder();
  }, [loadYearOrder]);
  // Step 1 is done too as soon as any later step is done (user, 2026-12-14).
  const done = (key: StepKey): boolean =>
    key === "pregled"
      ? data?.overview_done === true ||
        (
          [
            "gpdg",
            "ukupan-porez",
            "zatvaranje-klasa",
            "zatvaranje-godine",
            "preknjizenje",
            "obaveza",
            "podnosenje",
            "potpisivanje",
          ] as const
        ).some((k) => done(k))
      : key === "gpdg"
        ? data?.gpdg_done === true
        : key === "ukupan-porez"
          ? data?.tax_total_done === true
          : key === "zatvaranje-klasa"
            ? closingDone === true
            : key === "zatvaranje-godine"
              ? yearOrder?.exists === true
              : key === "potpisivanje"
                ? Boolean(data?.submitted_at)
                : false;

  const formType = data?.form_label === "PPDG-1S" ? "PPDG-1S" : "PDP";
  const list = steps(formType);
  const index = Math.max(
    0,
    list.findIndex((s) => s.key === params.step),
  );
  const step = list[index];

  // Opened without a step (from the form): the last finished step, once it is known which steps
  // are finished (user, 2026-12-14); none finished = step 1. Until then the card waits.
  const statusKnown =
    (data !== null || error !== null) && !closingChecking && !yearOrderChecking;
  const lastDone = statusKnown
    ? ([...list].reverse().find((s) => done(s.key))?.key ?? "pregled")
    : null;
  const choosing = !params.step;
  // A step opens only when every step before it is finished (user, 2026-12-15); a finished step
  // can always be opened. `blocker`: the index of the first unfinished step before it, or -1.
  const blocker = (i: number) =>
    done(list[i].key)
      ? -1
      : list.findIndex((s, j) => j < i && !s.pending && !done(s.key));
  const blockedText = (i: number) =>
    `Najpre završite korak ${blocker(i) + 1}. ${list[blocker(i)].label}.`;
  // The statuses were read once (a later "Osveži" doesn't close the step that is open).
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (statusKnown) setReady(true);
  }, [statusKnown]);
  const canOpen = (i: number) => i === 0 || (ready && blocker(i) < 0);
  // A locked step opened by its address: the step that has to be finished first.
  const redirectTo =
    !choosing && statusKnown && blocker(index) >= 0
      ? list[blocker(index)].key
      : null;
  useEffect(() => {
    if (redirectTo)
      navigate(`/companies/${year}/${row}/predaja/${redirectTo}`, {
        replace: true,
      });
  }, [redirectTo, navigate, year, row]);
  useEffect(() => {
    if (choosing && lastDone)
      navigate(`/companies/${year}/${row}/predaja/${lastDone}`, {
        replace: true,
      });
  }, [choosing, lastDone, navigate, year, row]);
  const busyLabels = [
    !data && !error ? "Učitavanje pregleda izveštaja…" : null,
    closingChecking ? "Provera naloga ZAT_KL_56 u TiM ERP-u…" : null,
    yearRealLoading ? "Računanje naloga zatvaranja tekuće godine…" : null,
    yearOrderChecking ? "Provera naloga ZAT_GOD u TiM ERP-u…" : null,
    ...Object.values(busy),
  ].filter((l): l is string => Boolean(l));
  const stepLoading = (key: StepKey) =>
    key === "pregled"
      ? !data && !error
      : key === "gpdg"
        ? Boolean(busy.gpdg) || Boolean(busy["gpdg-wage"])
        : key === "ukupan-porez"
          ? Boolean(busy["tax-total"])
          : key === "zatvaranje-klasa"
            ? closingChecking || Boolean(busy.closing)
            : key === "zatvaranje-godine"
              ? yearOrderChecking ||
                yearRealLoading ||
                Boolean(busy.year) ||
                Boolean(busy["year-order"])
              : false;
  const stepUrl = (key: StepKey) => `/companies/${year}/${row}/predaja/${key}`;

  // "Sledeći korak" on step 1 "Pregled" marks it as reviewed (its checkmark, kept in the database;
  // user, 2026-12-14), then goes on.
  // "GPDG" is finished the same way (user, 2026-12-15): the step saves its input and is marked.
  // So is "Ukupna obaveza za porez" after it.
  const taxTotalFinish = useRef<(() => Promise<boolean>) | null>(null);
  const gpdgFinish = useRef<(() => Promise<boolean>) | null>(null);
  const finishedByNext =
    step.key === "pregled" ||
    step.key === "gpdg" ||
    step.key === "ukupan-porez";
  const goNext = async () => {
    if (step.key === "gpdg" && gpdgFinish.current) {
      if (!(await gpdgFinish.current())) return; // the step shows why
      setData((d) => d && { ...d, gpdg_done: true });
    }
    if (step.key === "ukupan-porez" && taxTotalFinish.current) {
      if (!(await taxTotalFinish.current())) return;
      setData((d) => d && { ...d, tax_total_done: true });
    }
    if (step.key === "pregled" && data && !data.overview_done) {
      try {
        const res = await fetch(`${base}/pb1-submission/overview-done`, {
          method: "POST",
        });
        if (res.status === 401) {
          expired.current();
          return;
        }
        if (!res.ok) {
          // Not marked as finished: the next step stays locked.
          logger.warning(
            `Marking the overview as reviewed: HTTP ${res.status}`,
          );
          setError(`Greška na serveru (HTTP ${res.status}).`);
          return;
        }
        setData({ ...data, overview_done: true });
        setError(null);
      } catch (err) {
        logger.warning("Marking the overview as reviewed failed", err);
        setError("Nema veze sa serverom. Pokušajte ponovo.");
        return;
      }
    }
    navigate(stepUrl(list[index + 1].key));
  };

  return (
    <Main className="flex flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        <Button variant="outline" size="sm" className="h-7" asChild>
          <Link to={`/companies/${year}/${row}/pb1?report=final`}>
            <ArrowLeft />
            Nazad na obrazac
          </Link>
        </Button>
        <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
          {data?.company ?? "Predaja izveštaja"}
          <YearBadge year={year} />
        </h1>
        <p className="text-muted-foreground text-sm">
          Predaja izveštaja · {data?.form_label ?? "PB-1"}
          {data?.pib && ` · PIB ${data.pib}`}
        </p>
        {data?.submitted_at && (
          <Badge
            variant="outline"
            className="border-success/40 bg-success/10 text-success gap-1.5 py-1"
          >
            <Send className="size-3.5" />
            Predato · {formatDateTime(data.submitted_at)}
          </Badge>
        )}
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* The loading indicator in the page header, left of the theme switch, only while something
          loads (user, 2026-12-14: in the top bar, so nothing on the page moves). */}
      {busyLabels.length > 0 && (
        <HeaderSlotContent>
          <div
            role="status"
            title={busyLabels.join("\n")}
            className="border-brand/30 bg-brand/10 text-brand relative flex h-8 max-w-[min(32rem,50vw)] items-center gap-2 overflow-hidden rounded-full border px-3 text-sm font-medium"
          >
            <Loader2 className="size-4 shrink-0 animate-spin" />
            <span className="truncate">{busyLabels[0]}</span>
            {busyLabels.length > 1 && (
              <span className="bg-brand text-brand-foreground shrink-0 rounded-full px-1.5 text-xs">
                +{busyLabels.length - 1}
              </span>
            )}
            <span className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden">
              <span className="bg-brand animate-progress-slide block h-full w-1/3" />
            </span>
          </div>
        </HeaderSlotContent>
      )}

      <div className="grid gap-4 md:grid-cols-[17rem_minmax(0,1fr)]">
        {/* The steps: seven, PPDG-1S nine (GPDG, the total tax). */}
        <nav
          aria-label="Koraci predaje"
          className="bg-muted/60 flex flex-col gap-1 rounded-xl border p-2 shadow-sm md:min-h-[calc(100svh-7.5rem)]"
        >
          {list.map((s, i) => {
            const current = !choosing && i === index;
            const Icon = s.icon;
            const open = current || canOpen(i);
            const className = cn(
              "flex items-start gap-3 rounded-md border px-3 py-2 text-sm",
              current
                ? "border-brand/50 bg-card shadow-sm"
                : "border-transparent",
              !current && open && "hover:bg-card/70",
              !open && "cursor-not-allowed opacity-60",
            );
            const content = (
              <>
                <span
                  className={cn(
                    "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                    done(s.key)
                      ? "bg-success text-white"
                      : current
                        ? "bg-brand text-brand-foreground"
                        : "bg-muted text-muted-foreground",
                  )}
                  title={done(s.key) ? "Završeno" : undefined}
                >
                  {stepLoading(s.key) && !done(s.key) ? (
                    <Loader2
                      className="size-3.5 animate-spin"
                      aria-label="Učitavanje"
                    />
                  ) : done(s.key) ? (
                    <Check className="size-3.5" strokeWidth={3} />
                  ) : open ? (
                    i + 1
                  ) : (
                    <Lock className="size-3" aria-label="Zaključano" />
                  )}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span
                    className={cn(
                      "flex items-center gap-1.5 font-medium",
                      current && "text-brand",
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    {s.label}
                  </span>
                  {s.description && (
                    <span className="text-muted-foreground text-xs">
                      {s.description}
                    </span>
                  )}
                </span>
              </>
            );
            return open ? (
              <Link
                key={s.key}
                to={stepUrl(s.key)}
                aria-current={current ? "step" : undefined}
                className={className}
              >
                {content}
              </Link>
            ) : (
              <div
                key={s.key}
                aria-disabled="true"
                title={ready ? blockedText(i) : "Provera završenih koraka…"}
                className={className}
              >
                {content}
              </div>
            );
          })}
        </nav>

        <div className="flex min-w-0 flex-col gap-4">
          <Card className="gap-4">
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
                <span className="text-muted-foreground">
                  Korak {index + 1}.
                </span>
                {step.label}
                {done(step.key) && (
                  <Badge
                    variant="outline"
                    className="border-success/40 bg-success/10 text-success ml-1 gap-1 py-1"
                  >
                    <Check className="size-3.5" strokeWidth={3} />
                    Završeno
                  </Badge>
                )}
                {/* The step's own controls in the title row (step 2: document, delete, refresh). */}
                <div
                  ref={setTitleSlot}
                  className="ml-auto flex flex-wrap items-center justify-end gap-2 text-sm font-normal"
                />
              </CardTitle>
              {step.description && step.cardDescription !== false && (
                <CardDescription>{step.description}</CardDescription>
              )}
            </CardHeader>
            <CardContent>
              {(!data && !error) ||
              choosing ||
              (index > 0 && !ready) ||
              redirectTo ? (
                <WaitingScreen labels={busyLabels} />
              ) : data && step.key === "pregled" ? (
                <OverviewStep data={data} />
              ) : step.key === "gpdg" ? (
                <GpdgStep
                  year={year}
                  row={row}
                  finishRef={gpdgFinish}
                  titleSlot={titleSlot}
                  onBusy={reportBusy}
                />
              ) : step.key === "ukupan-porez" ? (
                <TaxTotalStep
                  year={year}
                  row={row}
                  finishRef={taxTotalFinish}
                  titleSlot={titleSlot}
                  onBusy={reportBusy}
                />
              ) : step.key === "zatvaranje-klasa" ? (
                <ClosingStep
                  year={year}
                  row={row}
                  onStatus={setClosingDone}
                  titleSlot={titleSlot}
                  onBusy={reportBusy}
                  deleteBlocked={
                    yearOrder?.exists
                      ? `Najpre obrišite nalog ${yearOrder.document} (korak „Zatvaranje tekuće godine“).`
                      : null
                  }
                  cached={closing}
                  onData={onClosingData}
                />
              ) : step.key === "zatvaranje-godine" ? (
                <YearClosingStep
                  year={year}
                  row={row}
                  titleSlot={titleSlot}
                  order={yearOrder}
                  onOrder={setYearOrder}
                  onReloadOrder={loadYearOrder}
                  onBusy={reportBusy}
                  cachedReal={yearReal}
                  onReal={setYearReal}
                  onRefreshReal={loadYearReal}
                  realPending={yearRealLoading}
                />
              ) : data && step.key === "potpisivanje" ? (
                <SignStep data={data} year={year} row={row} onChanged={load} />
              ) : (
                <PendingStep />
              )}
            </CardContent>
          </Card>

          {/* Previous / next step: a bar stuck to the bottom of the window, always in sight, with
              large buttons naming the step (user, 2026-12-14: "a lot more visible"). */}
          <nav
            aria-label="Prethodni i sledeći korak"
            className="bg-card/95 supports-[backdrop-filter]:bg-card/80 sticky bottom-3 z-20 flex items-center gap-3 rounded-xl border-2 p-2 shadow-lg backdrop-blur"
          >
            <Button
              variant="outline"
              size="lg"
              className="h-auto min-w-0 flex-1 justify-start gap-3 border-2 py-2 sm:flex-none"
              disabled={index === 0}
              onClick={() => navigate(stepUrl(list[index - 1].key))}
            >
              <ArrowLeft className="size-6!" />
              <span className="flex min-w-0 flex-col items-start text-start">
                <span className="text-muted-foreground text-xs font-normal">
                  Prethodni korak
                </span>
                <span className="font-semibold whitespace-normal">
                  {index > 0
                    ? `${index}. ${list[index - 1].label}`
                    : "Nema prethodnog"}
                </span>
              </span>
            </Button>
            <div className="hidden flex-1 flex-col items-center gap-1.5 md:flex">
              <span className="text-sm font-semibold">
                Korak {index + 1} od {list.length}
              </span>
              <span className="flex gap-1.5" aria-hidden="true">
                {list.map((s, i) => (
                  <span
                    key={s.key}
                    className={cn(
                      "h-2 rounded-full",
                      i === index
                        ? "bg-brand w-6"
                        : done(s.key)
                          ? "bg-success w-2"
                          : "bg-muted-foreground/30 w-2",
                    )}
                  />
                ))}
              </span>
            </div>
            <Button
              size="lg"
              className="bg-brand text-brand-foreground hover:bg-brand/90 h-auto min-w-0 flex-1 justify-end gap-3 py-2 shadow-md sm:flex-none"
              // "Sledeći korak" on Pregled, GPDG and the total tax is what finishes them, so it is never locked there.
              disabled={
                index === list.length - 1 ||
                (finishedByNext ? !data : !canOpen(index + 1))
              }
              onClick={() => void goNext()}
            >
              <span className="flex min-w-0 flex-col items-end text-end">
                <span className="text-xs font-normal opacity-85">
                  {!finishedByNext &&
                  index < list.length - 1 &&
                  ready &&
                  !canOpen(index + 1)
                    ? `Najpre završite korak ${blocker(index + 1) + 1}`
                    : "Sledeći korak"}
                </span>
                <span className="font-semibold whitespace-normal">
                  {index < list.length - 1
                    ? `${index + 2}. ${list[index + 1].label}`
                    : "Poslednji korak"}
                </span>
              </span>
              <ArrowRight className="size-6!" />
            </Button>
          </nav>
        </div>
      </div>
    </Main>
  );
}

const WAITING_MESSAGES = [
  "Čitam stanje iz TiM ERP-a",
  "Proveravam finansijske naloge",
  "Sabiram klase 5 i 6",
  "Računam porez na dobit",
  "Pripremam korake predaje",
  "Tražim poslednji završen korak",
  "Usklađujem duguje i potražuje",
];

/**
 * The waiting screen while the step statuses are being read (user, 2026-12-14: "the text is
 * constantly moving"): what is loading now and a few messages, one at a time in random order,
 * each sliding in, with a shine moving along it and bouncing dots.
 */
function WaitingScreen({ labels }: { labels: string[] }) {
  const messages = [
    ...labels.map((l) => l.replace(/…$/, "")),
    ...WAITING_MESSAGES,
  ];
  const [shown, setShown] = useState(0);
  const count = messages.length;
  useEffect(() => {
    const timer = window.setInterval(
      () =>
        setShown((current) => {
          if (count < 2) return 0;
          let next = current;
          while (next === current) next = Math.floor(Math.random() * count);
          return next;
        }),
      1700,
    );
    return () => window.clearInterval(timer);
  }, [count]);
  const text = messages[shown % count];
  return (
    <div
      role="status"
      className="from-brand/5 via-background to-brand-accent/10 flex h-64 flex-col items-center justify-center gap-5 overflow-hidden rounded-lg border bg-gradient-to-br"
    >
      <Loader2 className="text-brand size-10 animate-spin" strokeWidth={1.5} />
      <div className="flex h-9 items-center overflow-hidden">
        <span
          key={`${shown}-${text}`}
          className="animate-waiting-in text-waiting-shine text-xl font-semibold tracking-tight"
        >
          {text}
        </span>
      </div>
      <span className="flex gap-1.5" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="bg-brand animate-waiting-dot size-2 rounded-full"
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </span>
    </div>
  );
}

/** A step that is not implemented yet. */
function PendingStep() {
  return (
    <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-md border border-dashed py-12 text-sm">
      <CircleDashed className="size-6" />
      Ovaj korak je u pripremi.
    </div>
  );
}

/**
 * Why next year's monthly advance can differ from tax / months (user, 2026-12-15): the tax is due on
 * the regular business profit and the capital gain, the advance is based on the business profit only.
 */
function AdvanceExplanation({
  data,
  ratePercent,
  months,
  tax,
  advance,
}: {
  data: Overview;
  ratePercent: number;
  months: number;
  tax: number;
  advance: number;
}) {
  const business = data.advance_parts.find((p) => p.key === "business");
  const capital = data.advance_parts.find((p) => p.key === "capital");
  if (!business || !capital) return null;
  const next = `${data.year + 1}. godinu`;
  const hasBusiness = business.amount > 0;
  const hasCapital = capital.amount > 0;
  const summary =
    hasCapital && !hasBusiness
      ? `Postoji kapitalni dobitak, ali nema redovne dobiti: porez na kapitalni dobitak se plaća, a mesečna akontacija za ${next} je 0,00.`
      : hasCapital
        ? `Porez se plaća i na redovnu dobit i na kapitalni dobitak, a akontacija za ${next} se računa samo na redovnu dobit.`
        : hasBusiness
          ? `Nema kapitalnog dobitka, pa se akontacija za ${next} računa na ceo iznos poreza.`
          : `Nema ni redovne dobiti ni kapitalnog dobitka: porez i akontacija za ${next} su 0,00.`;
  const rows = [
    { label: `Redovna dobit (red. br. ${business.line})`, ...business },
    { label: `Kapitalni dobitak (red. br. ${capital.line})`, ...capital },
  ];
  return (
    <section className="border-brand/30 bg-brand/5 flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex gap-3">
        <Info className="text-brand mt-0.5 size-5 shrink-0" />
        <div className="flex flex-col gap-1 text-sm">
          <h3 className="font-semibold">
            Akontacija poreza za {data.year + 1}. godinu
          </h3>
          <p className="font-medium">{summary}</p>
          <p className="text-muted-foreground">
            Kapitalni dobitak je jednokratan prihod: porez na njega se plaća
            jednom, po godišnjem obračunu, i ne ulazi u akontacije. Mesečna
            akontacija = {ratePercent}% redovne dobiti / {months} (meseci
            poslovanja).
          </p>
        </div>
      </div>
      <div className="bg-card overflow-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted">
            <tr className="[&_th]:border-r [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium [&_th:last-child]:border-r-0">
              <th className="text-start">Osnov</th>
              <th className="text-end">Iznos</th>
              <th className="text-end">Porez ({ratePercent}%)</th>
              <th className="text-end">Mesečna akontacija</th>
            </tr>
          </thead>
          <tbody className="[&_td]:border-r [&_td]:px-3 [&_td]:py-2 [&_td:last-child]:border-r-0">
            {rows.map((r) => (
              <tr key={r.key} className="border-t">
                <td>{r.label}</td>
                <td className="text-end tabular-nums">
                  {formatAmount(r.amount)}
                </td>
                <td className="text-end tabular-nums">{formatAmount(r.tax)}</td>
                <td className="text-end tabular-nums">
                  {r.key === "capital" ? (
                    <span className="text-muted-foreground">ne ulazi</span>
                  ) : (
                    formatAmount(r.advance)
                  )}
                </td>
              </tr>
            ))}
            <tr className="border-t font-semibold">
              <td>Ukupno</td>
              <td className="text-end tabular-nums">
                {formatAmount(business.amount + capital.amount)}
              </td>
              <td className="text-end tabular-nums">{formatAmount(tax)}</td>
              <td className="text-end tabular-nums">{formatAmount(advance)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Step 1: where the reports stand and their key figures (the final report next to the preliminary one). */
function OverviewStep({ data }: { data: Overview }) {
  const figure = (key: string) => data.figures.find((f) => f.key === key);
  const main = (f?: Figure) =>
    f ? (data.final_created ? f.final : f.preliminary) : null;
  const accounting = main(figure("accounting")) ?? 0;
  const loss = data.final_created ? data.loss_final : data.loss_preliminary;
  const ratePercent = Math.round(data.tax_rate * 100);
  const tiles: { key: string; label: string; tone?: string; hint?: string }[] =
    [
      {
        key: "accounting",
        label: accounting < 0 ? "Bruto gubitak (6 - 5)" : "Bruto dobit (6 - 5)",
        tone:
          accounting > 0
            ? "text-success"
            : accounting < 0
              ? "text-destructive"
              : undefined,
      },
      {
        key: "base",
        label: "Poreska osnovica",
        hint: loss ? "Poreski gubitak" : undefined,
      },
      {
        key: "tax",
        label: `Porez (${ratePercent}%)`,
        hint: loss ? "0 zbog poreskog gubitka" : undefined,
      },
      {
        key: "advance",
        label: "Mesečna akontacija",
        hint: `Samo na redovnu dobit, za ${data.year + 1}. godinu`,
      },
    ];
  const states: { label: string; done: boolean }[] = [
    { label: "Preliminarni izveštaj gotov", done: data.preliminary_done },
    { label: "GFI gotov", done: data.gfi_done },
    { label: "Konačni izveštaj napravljen", done: data.final_created },
    { label: "Konačni izveštaj gotov", done: data.final_done },
    { label: "Predato", done: Boolean(data.submitted_at) },
  ];

  return (
    <div className="flex flex-col gap-5">
      <ul className="flex flex-wrap gap-2">
        {states.map((s) => (
          <li
            key={s.label}
            className={cn(
              "flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium",
              s.done
                ? "border-success/40 bg-success/10 text-success"
                : "text-muted-foreground",
            )}
          >
            {s.done ? (
              <Check className="size-3.5" />
            ) : (
              <CircleDashed className="size-3.5" />
            )}
            {s.label}
          </li>
        ))}
      </ul>

      {!data.final_done && (
        <Alert>
          <AlertDescription>
            Konačni izveštaj još nije označen kao gotov: iznosi se još mogu
            menjati.
            {!data.final_created &&
              " Prikazani su iznosi preliminarnog izveštaja."}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t) => (
          <div
            key={t.key}
            className="bg-muted/40 flex flex-col gap-1 rounded-lg border p-4"
          >
            <span className="text-muted-foreground text-xs font-medium">
              {t.label}
            </span>
            <span className={cn("text-2xl font-semibold tabular-nums", t.tone)}>
              {formatAmount(main(figure(t.key)) ?? 0)}
            </span>
            <span className="text-muted-foreground h-4 text-xs">{t.hint}</span>
          </div>
        ))}
      </div>

      <AdvanceExplanation
        data={data}
        ratePercent={ratePercent}
        months={main(figure("months")) ?? 12}
        tax={main(figure("tax")) ?? 0}
        advance={main(figure("advance")) ?? 0}
      />

      <div className="overflow-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted">
            <tr className="[&_th]:border-r [&_th:last-child]:border-r-0">
              <th className="px-3 py-2 text-start font-medium">Stavka</th>
              <th className="px-3 py-2 text-end font-medium">Preliminarni</th>
              <th className="bg-brand/10 text-brand px-3 py-2 text-end font-medium">
                Konačni
              </th>
              <th className="px-3 py-2 text-end font-medium">Razlika</th>
            </tr>
          </thead>
          <tbody>
            {data.figures.map((f) => {
              const months = f.key === "months";
              const show = (v: number | null) =>
                v == null ? "—" : months ? String(v) : formatAmount(v);
              const diff =
                f.final != null && f.preliminary != null
                  ? Math.round((f.final - f.preliminary) * 100) / 100
                  : null;
              return (
                <tr
                  key={f.key}
                  className="border-t [&_td]:border-r [&_td:last-child]:border-r-0"
                >
                  <td className="px-3 py-2">{f.label}</td>
                  <td className="px-3 py-2 text-end tabular-nums">
                    {show(f.preliminary)}
                  </td>
                  <td className="bg-brand/5 px-3 py-2 text-end font-medium tabular-nums">
                    {show(f.final)}
                  </td>
                  <td
                    className={cn(
                      "px-3 py-2 text-end tabular-nums",
                      diff != null && diff !== 0
                        ? "font-medium"
                        : "text-muted-foreground",
                    )}
                  >
                    {diff == null
                      ? "—"
                      : months
                        ? String(diff)
                        : formatAmount(diff)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Step 7: marking the report as submitted (was "Označi kao predat" on the form). */
function SignStep({
  data,
  year,
  row,
  onChanged,
}: {
  data: Overview;
  year: number;
  row: number;
  onChanged: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    try {
      const res = await fetch(
        `/api/reporting-years/${year}/companies/${row}/pb1-report/submitted`,
        { method: "POST" },
      );
      if (!res.ok) {
        const detail = (await res.json().catch(() => null))?.detail;
        setError(
          typeof detail === "string"
            ? detail
            : `Greška na serveru (HTTP ${res.status}).`,
        );
      } else {
        setError(null);
        onChanged();
      }
    } catch (err) {
      logger.error("Marking the report as submitted failed", err);
      setError("Nema veze sa serverom. Pokušajte ponovo.");
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PendingStep />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {data.submitted_at ? (
        <p className="text-success flex items-center gap-2 text-sm font-medium">
          <Check className="size-4" />
          Izveštaj je predat {formatDateTime(data.submitted_at)}.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            className="border-success/40 bg-success/10 text-success hover:bg-success/20 hover:text-success"
            disabled={busy || !data.final_done}
            onClick={() => setConfirming(true)}
          >
            {busy ? <Loader2 className="animate-spin" /> : <Send />}
            Označi kao predat
          </Button>
          {!data.final_done && (
            <span className="text-muted-foreground text-sm">
              Prvo označite konačni izveštaj kao gotov.
            </span>
          )}
        </div>
      )}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Označiti izveštaj kao predat?</AlertDialogTitle>
            <AlertDialogDescription>
              Upisuju se datum i vreme predaje. Na Početnoj se kolona PB-1, PB-2
              Predat za ovu firmu postavlja na 1. Dok je izveštaj predat,
              konačni izveštaj ne može da se otključa.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Otkaži</AlertDialogCancel>
            <AlertDialogAction onClick={() => void submit()}>
              Označi kao predat
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
