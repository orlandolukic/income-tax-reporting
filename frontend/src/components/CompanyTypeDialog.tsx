import { useEffect, useState } from "react";
import { ChevronsUpDown, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { type CompanyInfo, useCompanyInfo } from "@/hooks/use-company-info";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";

const logger = getLogger("CompanyTypeDialog");

const TYPES: { value: CompanyInfo["form_type"]; label: string; form: string }[] = [
  { value: "pdp", label: "PDP", form: "Poreski bilans PB-1" },
  { value: "ppdg", label: "PPDG-1S", form: "Obrazac PB2" },
];

/**
 * The company type of a year (user, 2026-12-13: changed in the settings, carefully): the Tip cell
 * on Izmena podataka firmi opens this dialog. PDP files PB-1, PPDG-1S files Obrazac PB2. Allowed
 * only while the preliminary report is not marked as done (the server refuses it otherwise); the
 * dialog says what happens; the change is recorded in the history (change_log).
 */
export function CompanyTypeButton({
  year,
  row,
  label,
  onChanged,
}: {
  year: number;
  row: number;
  label: string; // "PDP" / "PPDG-1S"
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Promena tipa firme"
        className="hover:bg-accent inline-flex w-full items-center justify-end gap-1 rounded px-1 py-0.5 font-medium"
      >
        {label}
        <ChevronsUpDown className="text-muted-foreground size-3" />
      </button>
      {open && (
        <CompanyTypeDialog
          year={year}
          row={row}
          onClose={() => setOpen(false)}
          onChanged={() => {
            setOpen(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function CompanyTypeDialog({
  year,
  row,
  onClose,
  onChanged,
}: {
  year: number;
  row: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { info, error: loadError, changeType } = useCompanyInfo(year, row);
  const [target, setTarget] = useState<CompanyInfo["form_type"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (info) setTarget(info.form_type);
  }, [info]);
  const current = info?.form_type;
  const labelOf = (t?: string) => TYPES.find((x) => x.value === t)?.label ?? "";
  const formOf = (t?: string) => TYPES.find((x) => x.value === t)?.form ?? "";
  const changing = Boolean(info && target && target !== current);

  const apply = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await changeType(target);
      onChanged();
    } catch (err) {
      logger.error("Changing the company type failed", err);
      setError(err instanceof Error ? err.message : "Tip firme nije promenjen.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Tip firme</DialogTitle>
          <DialogDescription>
            {info ? `${info.name} · ${year}. godina` : "Učitavanje…"}
          </DialogDescription>
        </DialogHeader>
        {loadError && (
          <Alert variant="destructive">
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        )}
        {info && (
          <div className="grid gap-4">
            <RadioGroup
              value={target ?? undefined}
              onValueChange={(v) => setTarget(v as CompanyInfo["form_type"])}
              disabled={!info.can_change_type || busy}
              className="grid grid-cols-2 gap-3"
            >
              {TYPES.map((t) => (
                <Label
                  key={t.value}
                  htmlFor={`type-${t.value}`}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-lg border p-3",
                    target === t.value && "border-brand/50 bg-brand/5",
                    !info.can_change_type && "cursor-not-allowed opacity-70",
                  )}
                >
                  <RadioGroupItem id={`type-${t.value}`} value={t.value} className="mt-0.5" />
                  <span className="grid gap-0.5">
                    <span className="font-semibold">
                      {t.label}
                      {t.value === current && <span className="text-muted-foreground font-normal"> (sada)</span>}
                    </span>
                    <span className="text-muted-foreground text-xs font-normal">{t.form}</span>
                  </span>
                </Label>
              ))}
            </RadioGroup>
            {!info.can_change_type && info.change_type_reason && (
              <Alert>
                <AlertDescription>{info.change_type_reason}</AlertDescription>
              </Alert>
            )}
            {changing && (
              <Alert className="border-destructive/40 bg-destructive/5">
                <AlertDescription className="grid gap-1.5">
                  <p className="text-foreground font-medium">
                    Tip se menja iz {labelOf(current)} u {labelOf(target ?? undefined)}.
                  </p>
                  <p>
                    Poreski bilans se popunjava po obrascu {formOf(target ?? undefined)}. Vrednosti unete po obrascu tipa{" "}
                    {labelOf(current)} ostaju sačuvane, ali se ne prikazuju; vraćaju se ako se tip ponovo promeni.
                  </p>
                  <p>
                    Klasa 5, Klasa 6, Uporedo i Preliminarni rezultat ostaju isti. Polja Ostvarenih iznosa novog
                    obrasca popunjavaju se iz sintetike pri sledećem preuzimanju izveštaja. Promena se beleži u istoriji.
                  </p>
                </AlertDescription>
              </Alert>
            )}
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Otkaži
          </Button>
          <Button variant="destructive" disabled={!changing || busy} onClick={() => void apply()}>
            {busy && <Loader2 className="animate-spin" />}
            Promeni tip
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
