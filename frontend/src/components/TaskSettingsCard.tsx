import { useState, type FormEvent } from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { klasaTitle, tasksByKlasa } from "@/components/PreClosingTasks";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApi, useLoaded, type Task } from "@/hooks/use-stages";
import { cn } from "@/lib/utils";

const API = "/api/settings/tasks";
const OTHER = "ostalo"; // the select's value for a task without a konto class
type Draft = Omit<Task, "id"> & { id: number | null };
const NEW: Draft = { id: null, klasa: null, konta: null, title: "", instructions: "", active: true };

/**
 * The tasks of "Predzaključne radnje" (user, 2026-12-20): one list for every company and year, added,
 * changed, switched off or deleted here. A task some company already has a state for is only switched off.
 */
export function TaskSettingsCard() {
  const api = useApi();
  const { data, error, reload } = useLoaded<Task[]>(API);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<Task | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailed(null);
    setNotice(null);
    try {
      await work();
      await reload();
    } catch (err) {
      setFailed((err as Error).message);
    }
    setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft || !draft.title.trim()) return;
    const { id, ...body } = draft;
    void run(async () => {
      await api(id === null ? API : `${API}/${id}`, id === null ? "POST" : "PUT", body);
      setDraft(null);
    });
  };
  const remove = (task: Task) => {
    setRemoving(null);
    void run(async () => {
      const { deleted } = await api<{ deleted: boolean }>(`${API}/${task.id}`, "DELETE");
      setNotice(
        deleted
          ? `Zadatak „${task.title}“ je obrisan.`
          : `Zadatak „${task.title}“ je isključen, jer ga neke firme već imaju popunjen.`,
      );
    });
  };
  const failure = failed && (
    <Alert variant="destructive">
      <AlertDescription>{failed}</AlertDescription>
    </Alert>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Zadaci predzaključnih radnji</CardTitle>
        <CardDescription>
          Lista zadataka koju svaka firma prolazi pre obrasca. Ista je za sve firme i sve godine; isključeni zadaci se ne
          prikazuju.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <Button
          variant="outline"
          size="sm"
          className="justify-self-start"
          disabled={!data}
          onClick={() => {
            setFailed(null);
            setDraft(NEW);
          }}
        >
          <Plus />
          Dodaj zadatak
        </Button>
        {!draft && failure}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {notice && <p className="text-muted-foreground text-sm">{notice}</p>}
        {!data && !error && (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" /> Učitavanje…
          </p>
        )}
        {data && (
          <div className="max-h-[32rem] overflow-auto rounded-md border">
            {tasksByKlasa(data).map((group) => (
              <section key={group.klasa ?? OTHER}>
                <h3 className="bg-muted sticky top-0 z-10 border-b px-3 py-1.5 text-sm font-semibold">{klasaTitle(group.klasa)}</h3>
                {group.tasks.map((t) => (
                  <div key={t.id} className="flex items-start gap-3 border-b px-3 py-1.5 text-sm">
                    <div className={cn("min-w-0 flex-1", !t.active && "opacity-50")}>
                      <span className="font-medium">{t.title}</span>
                      {t.konta && <span className="text-muted-foreground font-mono"> · {t.konta}</span>}
                      {!t.active && " · isključen"}
                      {t.instructions && <p className="text-muted-foreground">{t.instructions}</p>}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={`Izmeni: ${t.title}`}
                      disabled={busy}
                      onClick={() => {
                        setFailed(null);
                        setDraft(t);
                      }}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive hover:text-destructive size-7"
                      aria-label={`Obriši: ${t.title}`}
                      disabled={busy}
                      onClick={() => setRemoving(t)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))}
              </section>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={draft !== null} onOpenChange={(open) => !open && !busy && setDraft(null)}>
        {draft && (
          <DialogContent className="sm:max-w-lg">
            <form onSubmit={submit} className="grid gap-4">
              <DialogHeader>
                <DialogTitle>{draft.id === null ? "Dodaj zadatak" : "Izmeni zadatak"}</DialogTitle>
                <DialogDescription>Izmena važi za sve firme i sve godine.</DialogDescription>
              </DialogHeader>
              {failure}
              <div className="grid gap-2">
                <Label htmlFor="task-title">Naziv</Label>
                <Input
                  id="task-title"
                  autoFocus
                  maxLength={200}
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="task-klasa">Klasa</Label>
                  <Select
                    value={draft.klasa === null ? OTHER : String(draft.klasa)}
                    onValueChange={(v) => setDraft({ ...draft, klasa: v === OTHER ? null : Number(v) })}
                  >
                    <SelectTrigger id="task-klasa" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: 10 }, (_, k) => (
                        <SelectItem key={k} value={String(k)}>
                          {klasaTitle(k)}
                        </SelectItem>
                      ))}
                      <SelectItem value={OTHER}>{klasaTitle(null)}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="task-konta">Konta</Label>
                  <Input
                    id="task-konta"
                    maxLength={100}
                    placeholder="npr. 4350, 4360"
                    value={draft.konta ?? ""}
                    onChange={(e) => setDraft({ ...draft, konta: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="task-text">Uputstvo</Label>
                <textarea
                  id="task-text"
                  rows={4}
                  maxLength={2000}
                  className="border-input focus-visible:border-ring focus-visible:ring-ring/50 rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
                  value={draft.instructions}
                  onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox checked={draft.active} onCheckedChange={(v) => setDraft({ ...draft, active: v === true })} />
                Uključen
              </label>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setDraft(null)}>
                  Otkaži
                </Button>
                <Button type="submit" disabled={busy || !draft.title.trim()}>
                  {busy && <Loader2 className="animate-spin" />}
                  Sačuvaj
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Obrisati zadatak?</AlertDialogTitle>
            <AlertDialogDescription>
              „{removing?.title}“ se uklanja iz liste svih firmi. Ako ga neka firma već ima popunjen, samo se isključuje.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Otkaži</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90 text-white"
              onClick={() => removing && remove(removing)}
            >
              Obriši
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
