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
export function ProfileForm({ initial, mcpEndpoint = "http://localhost:4000/mcp" }: { initial: any; mcpEndpoint?: string }) {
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
      <div className="mx-auto max-w-[1400px] p-4 py-6 sm:px-6">
        <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 min-[1380px]:grid-cols-3">
          <Card className="h-full">
            <CardHeader><CardTitle className="text-lg">Your profile</CardTitle><CardDescription>Genie uses this to pick safe, suitable food and where to deliver.</CardDescription></CardHeader>
            <CardContent>
              <form onSubmit={save} className="flex flex-col gap-4">
                <div className="grid gap-1.5"><Label htmlFor="pname">Name</Label><Input id="pname" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></div>
                <div className="grid gap-1.5"><Label htmlFor="addr">Delivery address</Label><Input id="addr" value={p.address_text} onChange={(e) => setP({ ...p, address_text: e.target.value })} /></div>
                <div className="grid gap-1.5"><Label htmlFor="city">City</Label><Input id="city" value={p.city} onChange={(e) => setP({ ...p, city: e.target.value })} /></div>
                <div className="grid gap-1.5">
                  <Label>Diet</Label>
                  <Tabs value={p.diet} onValueChange={(v) => setP({ ...p, diet: String(v) })}>
                    <TabsList className="h-auto w-full flex-wrap">
                      {DIETS.map(([v, l]) => <TabsTrigger key={v} value={v} className="min-w-[45%] flex-1">{l}</TabsTrigger>)}
                    </TabsList>
                  </Tabs>
                </div>
                <div className="grid gap-2">
                  <Label>Allergens <span className="font-normal text-muted-foreground">(Genie will never add these)</span></Label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => (
                      <Toggle key={a} variant="outline" size="sm" pressed={p.allergens.includes(a)} onPressedChange={() => toggle(a)}
                        className="rounded-full px-2.5 text-xs aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary data-[pressed]:border-primary data-[pressed]:bg-primary/10 data-[pressed]:text-primary">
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
          <McpTokenCard mcpEndpoint={mcpEndpoint} />
          <PersonalizationCard />
        </div>
      </div>
    </main>
  );
}

function McpTokenCard({ mcpEndpoint }: { mcpEndpoint: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState<"url" | "token" | "claude" | "prompt" | "cmd" | "json" | null>(null);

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

  async function copy(text: string, kind: "url" | "token" | "claude" | "prompt" | "cmd" | "json") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setErr("Clipboard permission denied. Select and copy manually.");
    }
  }

  const claudeCmd = token
    ? `claude mcp add --transport http twiggy ${mcpEndpoint} --header "Authorization: Bearer ${token}"`
    : "";
  const agentPrompt = token
    ? `Add the Twiggy MCP server ("twiggy") using Streamable HTTP at ${mcpEndpoint} with header "Authorization: Bearer ${token}".`
    : "";
  const cmd = token
    ? `npx @modelcontextprotocol/inspector --cli ${mcpEndpoint} --transport http --header "Authorization: Bearer ${token}" --method tools/list`
    : "";
  const mcpJson = token
    ? JSON.stringify({ mcpServers: { twiggy: { url: mcpEndpoint, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)
    : "";

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><KeyRound className="size-4 text-primary" /> Connect to MCP</CardTitle>
        <CardDescription>1. Generate a token. 2. Copy the one-line command (or prompt) into your AI agent.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <Label htmlFor="mcp-url" className="text-xs">MCP server URL</Label>
          <div className="flex gap-2">
            <Input id="mcp-url" readOnly value={mcpEndpoint} className="font-mono text-xs" />
            <Button type="button" variant="outline" size="icon" aria-label="Copy MCP URL" onClick={() => copy(mcpEndpoint, "url")}>
              {copied === "url" ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={generate} disabled={busy}>
            {busy ? "Generating…" : token ? "Generate new token" : "Generate MCP token"}
          </Button>
          <span className="text-xs text-muted-foreground">Valid 7 days · private</span>
        </div>
        {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
        {token && (
          <div className="space-y-3 rounded-xl border bg-muted/40 p-3">
            <div className="space-y-1">
              <Label className="text-xs">Claude Code (one-line auto setup)</Label>
              <div className="flex items-start gap-2">
                <code className="block flex-1 overflow-x-auto rounded-md border bg-background p-2 font-mono text-[11px] break-all">{claudeCmd}</code>
                <Button type="button" variant="outline" size="icon" aria-label="Copy Claude Code command" onClick={() => copy(claudeCmd, "claude")}>
                  {copied === "claude" ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Paste into any AI agent</Label>
              <div className="flex items-start gap-2">
                <code className="block flex-1 overflow-x-auto rounded-md border bg-background p-2 text-[11px] break-words">{agentPrompt}</code>
                <Button type="button" variant="outline" size="icon" aria-label="Copy agent setup prompt" onClick={() => copy(agentPrompt, "prompt")}>
                  {copied === "prompt" ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="mcp-token" className="text-xs">Bearer token</Label>
              <div className="flex gap-2">
                <Input id="mcp-token" readOnly value={token} className="font-mono text-xs" />
                <Button type="button" variant="outline" size="icon" aria-label="Copy MCP token" onClick={() => copy(token, "token")}>
                  {copied === "token" ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
                </Button>
              </div>
            </div>
            <details className="text-xs">
              <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">Manual JSON config &amp; Inspector CLI</summary>
              <div className="mt-2 space-y-3">
                <div className="space-y-1">
                  <Label className="text-xs">Cursor / Claude JSON config</Label>
                  <div className="flex items-start gap-2">
                    <pre className="block flex-1 overflow-x-auto rounded-md border bg-background p-2 font-mono text-[11px]">{mcpJson}</pre>
                    <Button type="button" variant="outline" size="icon" aria-label="Copy MCP JSON config" onClick={() => copy(mcpJson, "json")}>
                      {copied === "json" ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
                    </Button>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">MCP Inspector command</Label>
                  <div className="flex items-start gap-2">
                    <code className="block flex-1 overflow-x-auto rounded-md border bg-background p-2 font-mono text-[11px] break-all">{cmd}</code>
                    <Button type="button" variant="outline" size="icon" aria-label="Copy MCP command" onClick={() => copy(cmd, "cmd")}>
                      {copied === "cmd" ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
                    </Button>
                  </div>
                </div>
              </div>
            </details>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
