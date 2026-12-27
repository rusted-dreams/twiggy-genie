"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Toggle } from "@/components/ui/toggle";
import { PersonalizationCard } from "@/components/PersonalizationCard";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "egg", "soy", "shellfish", "fish", "sesame"];
const DIETS = [["veg", "Vegetarian"], ["eggetarian", "Eggetarian"], ["jain", "Jain"], ["nonveg", "Non-vegetarian"]];

/* eslint-disable @typescript-eslint/no-explicit-any */
export function ProfileForm({ initial }: { initial: any }) {
  const [p, setP] = useState({
    name: initial.name ?? "", address_text: initial.address_text ?? "", city: initial.city ?? "", diet: initial.diet ?? "veg",
    allergens: (initial.allergens ?? []) as string[], budget: initial.budget ?? "",
  });
  const [extra, setExtra] = useState("");
  const [msg, setMsg] = useState("");
  const toggle = (a: string) => setP((s) => ({ ...s, allergens: s.allergens.includes(a) ? s.allergens.filter((x) => x !== a) : [...s.allergens, a] }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const extras = extra.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    const body = { ...p, allergens: [...new Set([...p.allergens, ...extras])], budget: Number(p.budget) > 0 ? Math.round(Number(p.budget)) : null };
    const res = await fetch("/api/me", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    setMsg(res.ok ? "Saved." : d?.error?.message || d?.error || "Could not save");
    if (res.ok) { setP((s) => ({ ...s, allergens: body.allergens })); setExtra(""); }
  }
  const custom = p.allergens.filter((a) => !ALLERGENS.includes(a));
  return (
    <main className="min-h-dvh bg-background">
      <header className="flex h-14 items-center gap-3 border-b px-4">
        <Link href="/" className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Back to chat</Link>
        <div className="ml-auto"><ThemeToggle /></div>
      </header>
      <div className="mx-auto max-w-xl p-4 py-8">
        <Card>
          <CardHeader><CardTitle className="text-lg">Your profile</CardTitle><CardDescription>Genie uses this to pick safe, suitable food and where to deliver.</CardDescription></CardHeader>
          <CardContent>
            <form onSubmit={save} className="flex flex-col gap-5">
              <div className="grid gap-1.5"><Label htmlFor="pname">Name</Label><Input id="pname" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="addr">Delivery address</Label><Input id="addr" value={p.address_text} onChange={(e) => setP({ ...p, address_text: e.target.value })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="city">City</Label><Input id="city" value={p.city} onChange={(e) => setP({ ...p, city: e.target.value })} /></div>
              <div className="grid gap-1.5">
                <Label>Diet</Label>
                <Tabs value={p.diet} onValueChange={(v) => setP({ ...p, diet: String(v) })}>
                  <TabsList className="h-auto w-full flex-wrap">
                    {DIETS.map(([v, l]) => <TabsTrigger key={v} value={v} className="min-w-[45%] flex-1 sm:min-w-0">{l}</TabsTrigger>)}
                  </TabsList>
                </Tabs>
              </div>
              <div className="grid gap-2">
                <Label>Allergens <span className="font-normal text-muted-foreground">(Genie will never add these)</span></Label>
                <div className="flex flex-wrap gap-2">
                  {ALLERGENS.map((a) => (
                    <Toggle key={a} variant="outline" size="sm" pressed={p.allergens.includes(a)} onPressedChange={() => toggle(a)}
                      className="rounded-full px-3 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary data-[pressed]:border-primary data-[pressed]:bg-primary/10 data-[pressed]:text-primary">
                      {a.replace("_", " ")}
                    </Toggle>
                  ))}
                </div>
                <Input aria-label="Other allergens" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Other, comma separated (e.g. mustard, coconut)" />
                {custom.length > 0 && <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">Also saved: {custom.map((c) => <Badge key={c} variant="secondary">{c}</Badge>)}</div>}
              </div>
              <div className="grid gap-1.5"><Label htmlFor="budget">Default budget per order (Rs)</Label><Input id="budget" type="number" min={0} value={p.budget} onChange={(e) => setP({ ...p, budget: e.target.value as any })} /></div>
              {msg && <Alert variant={msg === "Saved." ? "default" : "destructive"}><AlertDescription>{msg}</AlertDescription></Alert>}
              <div className="flex items-center gap-3"><Button type="submit" size="lg" className="h-10 px-5">Save profile</Button><Link href="/" className="text-sm text-muted-foreground hover:text-foreground">Back to chat</Link></div>
            </form>
          </CardContent>
        </Card>
        <PersonalizationCard />
      </div>
    </main>
  );
}
