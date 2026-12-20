import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGoBack } from "@/lib/view-state";

/** "Nazad": the previous view, as it was left (user, 2026-12-20). `before` runs first (e.g. saving). */
export function BackButton({ fallback = "/", before }: { fallback?: string; before?: () => Promise<unknown> }) {
  const back = useGoBack(fallback);
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-7"
      onClick={() => void (before ? before().then(back) : back())}
    >
      <ArrowLeft />
      Nazad
    </Button>
  );
}
