"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AgentOrb } from "@/components/AgentOrb";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    const res = await fetch(`/api/auth/${mode}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(f) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data?.error?.message || data?.error || "Authentication failed");
    router.push(mode === "signup" ? "/profile?welcome=1" : "/");
    router.refresh();
  }
  return (
    <main className="relative grid min-h-dvh place-items-center bg-background p-4">
      <div className="absolute top-4 right-4"><ThemeToggle /></div>
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <AgentOrb state={busy ? "thinking" : "idle"} size="xl" />
          <div><h1 className="text-2xl font-semibold tracking-tight">Genie</h1><p className="text-sm text-muted-foreground">Order food by chatting. By Twiggy.</p></div>
        </div>
        <Card>
          <CardHeader>
            <Tabs value={mode} onValueChange={(v) => { setMode(v as "login" | "signup"); setErr(""); }}>
              <TabsList className="w-full"><TabsTrigger value="login">Log in</TabsTrigger><TabsTrigger value="signup">Sign up</TabsTrigger></TabsList>
            </Tabs>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="flex flex-col gap-4">
              {mode === "signup" && <div className="grid gap-1.5"><Label htmlFor="name">Name</Label><Input id="name" required autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>}
              <div className="grid gap-1.5"><Label htmlFor="email">Email</Label><Input id="email" type="email" required autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="password">Password</Label><Input id="password" type="password" required minLength={6} autoComplete={mode === "login" ? "current-password" : "new-password"} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
              {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
              <Button type="submit" size="lg" className="h-10" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}</Button>
              <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">Demo account (veg, no peanuts)</span>
                  <button
                    type="button"
                    className="font-medium text-primary underline-offset-2 hover:underline"
                    onClick={() => { setMode("login"); setErr(""); setF({ name: "", email: "demo@twiggy.app", password: "TwiggyDemo123!" }); }}
                  >
                    Fill demo
                  </button>
                </div>
                <div className="mt-1 font-mono text-[11px]">
                  demo@twiggy.app · TwiggyDemo123!
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
