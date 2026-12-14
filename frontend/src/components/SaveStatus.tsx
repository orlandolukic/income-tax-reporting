import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SaveState } from "@/hooks/use-cell-autosave";
import { cn } from "@/lib/utils";

type Props = { status: SaveState; pendingCount: number; onRetry: () => void };

// How long "Sve izmene su sačuvane" stays in sight (user, 2026-12-14: it disappears after a while).
const SAVED_VISIBLE_MS = 3000;

/** "1 nesačuvana izmena je zadržana", "3 nesačuvane izmene su zadržane", "5 nesačuvanih izmena je zadržano". */
function unsavedKept(n: number): string {
  const tens = n % 100;
  if (n % 10 === 1 && tens !== 11) return `${n} nesačuvana izmena je zadržana`;
  if (n % 10 >= 2 && n % 10 <= 4 && (tens < 12 || tens > 14)) return `${n} nesačuvane izmene su zadržane`;
  return `${n} nesačuvanih izmena je zadržano`;
}

/**
 * Autosave notice: Čuvanje… / Sve izmene su sačuvane / error with retry. The only place the save
 * state is shown (user, 2026-12-14): a small notice fixed in the top right corner of the window,
 * under the page header; "saved" fades out after SAVED_VISIBLE_MS, saving and errors stay.
 */
export function SaveStatus({ status, pendingCount, onRetry }: Props) {
  const savedAt = status.state === "saved" ? status.savedAt.getTime() : null;
  // A save confirmed before the page was opened is not shown again.
  const [hiddenAt, setHiddenAt] = useState<number | null>(() =>
    savedAt !== null && Date.now() - savedAt > SAVED_VISIBLE_MS ? savedAt : null,
  );
  useEffect(() => {
    if (savedAt === null) return;
    const timer = setTimeout(() => setHiddenAt(savedAt), SAVED_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [savedAt]);
  const shown =
    status.state === "saving" || status.state === "error" || (status.state === "saved" && hiddenAt !== savedAt);

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "bg-card fixed top-18 right-4 z-40 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm shadow-md transition-opacity duration-500",
        status.state === "error" && "border-destructive/50",
        shown ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      {status.state === "saving" && (
        <span className="text-muted-foreground flex items-center gap-1.5">
          <Loader2 className="size-4 animate-spin" />
          Čuvanje…
        </span>
      )}
      {status.state === "saved" && (
        <span className="text-success flex items-center gap-1.5" title={`Sačuvano u ${status.savedAt.toLocaleTimeString()}`}>
          <CheckCircle2 className="size-4" />
          Sve izmene su sačuvane
        </span>
      )}
      {status.state === "error" && (
        <>
          <span className="text-destructive flex items-center gap-1.5">
            <AlertCircle className="size-4" />
            {status.message}
            {pendingCount > 0 && ` ${unsavedKept(pendingCount)}${status.retrying ? ", novi pokušaj…" : "."}`}
          </span>
          {pendingCount > 0 && (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Pokušaj ponovo
            </Button>
          )}
        </>
      )}
    </div>
  );
}
