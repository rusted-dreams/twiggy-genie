"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Copy, KeyRound } from "lucide-react";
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
        <McpTokenCard />
      </div>
    </main>
  );
}

function McpTokenCard() {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState<"token" | "cmd" | null>(null);

  async function generate() {
    setBusy(true); setErr("");
    try {
      const res = await fetch("/api/me/mcp-token", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) {
        setErr(data?.error?.message || "Could not create MCP token.");
        return;
      }
      setToken(String(data.token));
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, kind: "token" | "cmd") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setErr("Clipboard permission denied. Select and copy manually.");
    }
  }

  const cmd = token
    ? `npx @modelcontextprotocol/inspector --cli <API_URL>/mcp --transport http --header "Authorization: Bearer ${token}" --method tools/list`
    : "";

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><KeyRound className="size-4 text-primary" /> Connect an AI assistant (MCP)</CardTitle>
        <CardDescription>Generate a personal bearer token for Claude Desktop, Cursor, or MCP Inspector. Keep it private — it acts as your account.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={generate} disabled={busy}>
            {busy ? "Generating…" : token ? "Generate new token" : "Generate MCP token"}
          </Button>
          <span className="text-xs text-muted-foreground">Valid for 7 days.</span>
        </div>
        {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
        {token && (
          <div className="space-y-3 rounded-xl border bg-muted/40 p-3">
            <div className="space-y-1">
              <Label htmlFor="mcp-token" className="text-xs">Bearer token</Label>
              <div className="flex gap-2">
                <Input id="mcp-token" readOnly value={token} className="font-mono text-xs" />
                <Button type="button" variant="outline" size="icon" aria-label="Copy MCP token" onClick={() => copy(token, "token")}>
                  {copied === "token" ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">MCP Inspector command</Label>
              <div className="flex items-start gap-2">
                <code className="block flex-1 overflow-x-auto rounded-md border bg-background p-2 font-mono text-[11px]">{cmd}</code>
                <Button type="button" variant="outline" size="icon" aria-label="Copy MCP command" onClick={() => copy(cmd, "cmd")}>
                  {copied === "cmd" ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
                </Button>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
