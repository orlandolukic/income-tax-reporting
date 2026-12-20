import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";

const logger = getLogger("CopyButton");

/** Copies a text. The clipboard API exists only on localhost / HTTPS; the other PCs on the local
 * network open the app over plain http, so there the text is copied through a hidden field. */
async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const focused = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.className = "fixed top-0 left-0 opacity-0";
  document.body.append(field);
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  if (!copied) throw new Error("The browser refused to copy");
}

/** A small icon button that copies a value; a green check for a moment once it is copied. */
export function CopyButton({ value, label, className }: { value: string; label: string; className?: string }) {
  const [copies, setCopies] = useState(0); // 0 = not copied just now
  useEffect(() => {
    if (!copies) return;
    const timer = setTimeout(() => setCopies(0), 1500);
    return () => clearTimeout(timer);
  }, [copies]);

  const copy = async () => {
    try {
      await copyText(value);
      setCopies((n) => n + 1);
    } catch (err) {
      logger.error("Copying failed", err);
    }
  };
  return (
    <button
      type="button"
      className={cn("text-muted-foreground hover:text-foreground shrink-0 cursor-pointer rounded-sm p-0.5", className)}
      title={copies ? "Kopirano" : label}
      aria-label={copies ? "Kopirano" : label}
      onClick={() => void copy()}
    >
      {copies ? <Check className="text-success size-3.5" /> : <Copy className="size-3.5" />}
    </button>
  );
}
