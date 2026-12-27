"use client";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type Band = { category: string; preferred_max: number | null; observations: number; learned: boolean };
type View = { enabled: boolean; stretch_enabled?: boolean; globally_enabled: boolean; min_observations: number; categories: Band[] };

const label = (c: string) => c.replace(/-/g, " ").replace(/^./, (x) => x.toUpperCase());

/** "What Genie learned": per-category usual price range, an on/off switch and a confirmed "Forget my data". */
export function PersonalizationCard() {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const load = useCallback(async () => {
    const res = await fetch("/api/me/personalization", { cache: "no-store" }).catch(() => null);
    if (res?.ok) setV(await res.json()); else setErr("Could not load what Genie learned.");
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function toggle(enabled: boolean) {
    setBusy(true); setErr("");
    const res = await fetch("/api/me/personalization", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled }) }).catch(() => null);
    if (res?.ok) setV(await res.json()); else setErr("Could not update the setting.");
    setBusy(false);
  }
  async function forget() {
    setBusy(true); setErr("");
    const res = await fetch("/api/me/personalization", { method: "DELETE" }).catch(() => null);
    if (res?.ok) setV(await res.json()); else setErr("Could not forget your data.");
    setBusy(false);
  }
  const on = v?.enabled ?? false;
  return (
    <Card className="h-full" data-testid="personalization-card">
      <CardHeader>
        <CardTitle className="text-lg">What Genie learned</CardTitle>
        <CardDescription>Your usual price range for each kind of food, from limits you state and what you order. A limit you state in a request always wins.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
        {v && !v.globally_enabled && <p className="text-sm text-muted-foreground">Personalization is switched off on this server.</p>}
        <div className="flex items-center justify-between gap-3">
          <div><p className="text-sm font-medium" id="pz-label">Use my price habits</p><p className="text-xs text-muted-foreground">{v?.stretch_enabled === true ? "Rank my usual range first and occasionally show a pick slightly above it, clearly labelled." : "Rank dishes in my usual range first."}</p></div>
          <button type="button" role="switch" aria-checked={on} aria-labelledby="pz-label" disabled={!v || busy || !v.globally_enabled} onClick={() => toggle(!on)}
            className={cn("relative h-6 w-11 shrink-0 rounded-full border transition disabled:opacity-50", on ? "border-primary bg-primary" : "bg-muted")}>
            <span className={cn("absolute top-0.5 size-4.5 rounded-full bg-background shadow transition-all", on ? "left-5.5" : "left-0.5")} />
          </button>
        </div>
        {v && v.categories.length === 0 && <p className="text-sm text-muted-foreground">Nothing learned yet. Search and order a few times and your usual ranges will show up here.</p>}
        {v && v.categories.length > 0 && (
          <ul className="divide-y rounded-lg border text-sm" data-testid="learned-bands">
            {v.categories.map((c) => (
              <li key={c.category} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="font-medium">{label(c.category)}</span>
                <span className="text-muted-foreground">
                  {c.learned ? <>usually up to <span className="font-mono font-semibold text-foreground">Rs {c.preferred_max}</span></> : <>still learning ({c.observations}/{v.min_observations})</>}
                  {c.learned && <span className="ml-2 text-xs">{c.observations} signals</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div><Button type="button" variant="outline" disabled={busy || !v || v.categories.length === 0} onClick={() => setConfirm(true)}>Forget my data</Button></div>
      </CardContent>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Forget what Genie learned?</AlertDialogTitle>
            <AlertDialogDescription>This deletes your learned price ranges and search history used for personalization. Your orders and profile stay as they are.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirm(false); void forget(); }}>Forget my data</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
