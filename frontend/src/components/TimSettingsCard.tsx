import { type FormEvent, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, PlugZap, Save, XCircle } from "lucide-react";
import { useAuth } from "@/auth/AuthContext";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getLogger } from "@/logger";
import { cn } from "@/lib/utils";

const logger = getLogger("timSettings");

const URL = "/api/settings/tim";

type TimSettings = {
  url: string;
  key_set: boolean;
  key_hint?: string;
  environment?: "live" | "sandbox";
  updated_by?: string;
  updated_at?: string;
};
type Message = { ok: boolean; text: string } | null;

async function errorText(res: Response): Promise<string> {
  const detail = (await res.json().catch(() => null))?.detail;
  return typeof detail === "string" ? detail : `Greška na serveru (HTTP ${res.status}).`;
}

/**
 * Global Settings › TIM automatizacija (user, 2026-12-13): the address of the TIM automatizacija
 * server (an IP address or a web address, e.g. 192.168.1.20:8765) and its API key, used to fetch
 * the companies' books (synthetic / analytic report) on the PB-1 page. The key is never shown
 * again once saved, only its first characters; an empty key field leaves it unchanged.
 * "Proveri vezu" asks the TIM server whether the address and key work.
 */
export function TimSettingsCard() {
  const { markSessionExpired } = useAuth();
  const expired = useRef(markSessionExpired);
  useEffect(() => {
    expired.current = markSessionExpired;
  }, [markSessionExpired]);

  const [settings, setSettings] = useState<TimSettings | null>(null);
  const [url, setUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(URL);
        if (res.status === 401) {
          expired.current();
          return;
        }
        if (!res.ok) throw new Error(await errorText(res));
        const body = (await res.json()) as TimSettings;
        if (!cancelled) {
          setSettings(body);
          setUrl(body.url);
        }
      } catch (err) {
        logger.error("Loading the TIM settings failed", err);
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Podešavanja nisu mogla da se učitaju.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const changed = settings !== null && (url.trim() !== settings.url || apiKey.trim() !== "");

  const save = async (body: { url?: string; api_key?: string }): Promise<boolean> => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(URL, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        expired.current();
        return false;
      }
      if (!res.ok) throw new Error(await errorText(res));
      const saved = (await res.json()) as TimSettings;
      setSettings(saved);
      setUrl(saved.url);
      setApiKey("");
      setMessage({ ok: true, text: "Sačuvano." });
      logger.info("TIM settings saved");
      return true;
    } catch (err) {
      logger.warning("Saving the TIM settings failed", err);
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Čuvanje nije uspelo." });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!settings || !changed) return;
    const body: { url?: string; api_key?: string } = {};
    if (url.trim() !== settings.url) body.url = url.trim();
    if (apiKey.trim()) body.api_key = apiKey.trim();
    void save(body);
  };

  const check = async () => {
    if (changed && !(await saveChanges())) return;
    setChecking(true);
    setMessage(null);
    try {
      const res = await fetch(`${URL}/check`, { method: "POST" });
      if (res.status === 401) {
        expired.current();
        return;
      }
      if (!res.ok) throw new Error(await errorText(res));
      const body = (await res.json()) as { ok: boolean; message: string };
      setMessage({ ok: body.ok, text: body.message });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Provera nije uspela." });
    } finally {
      setChecking(false);
    }
  };

  const saveChanges = () => {
    const body: { url?: string; api_key?: string } = {};
    if (settings && url.trim() !== settings.url) body.url = url.trim();
    if (apiKey.trim()) body.api_key = apiKey.trim();
    return save(body);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>TIM automatizacija</CardTitle>
        <CardDescription>
          Server sa kog se preuzima stanje u poslovnim knjigama (sintetika i analitika) za PB-1 obrazac. Važi za sve
          firme i sve godine. API ključ se pravi u TIM automatizaciji, na stranici „API za programere“.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loadError ? (
          <Alert variant="destructive">
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : !settings ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" /> Učitavanje…
          </p>
        ) : (
          <form className="grid max-w-2xl gap-4" onSubmit={onSubmit}>
            <div className="grid gap-2">
              <Label htmlFor="tim-url">Adresa servera</Label>
              <Input
                id="tim-url"
                value={url}
                placeholder="npr. 192.168.1.20:8765 ili https://tim.firma.rs"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setUrl(e.target.value)}
              />
              <p className="text-muted-foreground text-sm">IP adresa ili web adresa, sa portom ako ga server ima.</p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="tim-key" className="flex items-center gap-2">
                API ključ
                {settings.key_set && (
                  <Badge
                    variant="outline"
                    className={cn(
                      settings.environment === "sandbox"
                        ? "border-chart-2/40 bg-chart-2/10 text-chart-2"
                        : "border-success/40 bg-success/10 text-success",
                    )}
                  >
                    {settings.environment === "sandbox" ? "probni (sandbox)" : "postavljen"}
                  </Badge>
                )}
              </Label>
              <Input
                id="tim-key"
                type="password"
                value={apiKey}
                placeholder={settings.key_set ? `Postavljen: ${settings.key_hint ?? ""}` : "tim_live_…"}
                autoComplete="new-password"
                spellCheck={false}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <p className="text-muted-foreground text-sm">
                {settings.key_set
                  ? "Ključ se ne prikazuje. Unesite novi samo ako ga menjate; prazno polje ga ostavlja kakav jeste."
                  : "Ključ još nije postavljen."}
              </p>
            </div>
            {message && (
              <Alert variant={message.ok ? "default" : "destructive"}>
                {message.ok ? <CheckCircle2 className="text-success" /> : <XCircle />}
                <AlertDescription className={cn(message.ok && "text-success")}>{message.text}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={!changed || saving || checking}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                Sačuvaj
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={saving || checking || !(url.trim() || settings.url) || !(apiKey.trim() || settings.key_set)}
                onClick={() => void check()}
              >
                {checking ? <Loader2 className="animate-spin" /> : <PlugZap />}
                Proveri vezu
              </Button>
              {settings.key_set && (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive hover:text-destructive ms-auto"
                  disabled={saving || checking}
                  onClick={() => void save({ api_key: "" })}
                >
                  Ukloni ključ
                </Button>
              )}
              {settings.updated_at && (
                <span className="text-muted-foreground w-full text-xs">
                  Poslednja izmena: {new Date(settings.updated_at).toLocaleString("sr-Latn-RS")}
                  {settings.updated_by ? `, ${settings.updated_by}` : ""}
                </span>
              )}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
