"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Copy, Plus, ShoppingBag, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { REVIEW_ORDER_MESSAGE } from "@/lib/storefront";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Toggle } from "@/components/ui/toggle";
import { useGenie } from "@/components/GenieProvider";

const DIETS = [["nonveg", "Any"], ["veg", "Veg"], ["eggetarian", "Egg"], ["jain", "Jain"]] as const;
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "tree_nut", "egg", "shellfish"] as const;

export function GroupOrderView({ initial }: { initial: any }) {
  const router = useRouter();
  const g = useGenie();
  const [group, setGroup] = useState<any>(initial);
  const [name, setName] = useState("");
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [busyDish, setBusyDish] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    const qs = new URLSearchParams({ diet, ...(allergens.length ? { allergens: allergens.join(",") } : {}) });
    const res = await fetch(`/api/group-orders/${encodeURIComponent(group.code)}?${qs}`, { cache: "no-store" });
    if (res.ok) setGroup(await res.json());
  }, [group.code, diet, allergens]);

  useEffect(() => {
    refresh().catch(() => {});
    const t = setInterval(() => { refresh().catch(() => {}); }, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  async function copyLink() {
    const url = `${window.location.origin}${group.share_path}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success("Share link copied!");
    } catch {
      toast.error("Could not copy link.");
    }
  }

  async function addItem(dishId: string) {
    if (!name.trim()) {
      toast.error("Enter your name first so the host knows whose dish this is.");
      return;
    }
    setBusyDish(dishId);
    try {
      const res = await fetch(`/api/group-orders/${encodeURIComponent(group.code)}/items`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ participant_name: name.trim(), dish_id: dishId, qty: 1, diet, allergens }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error?.message || "Could not add dish.");
        return;
      }
      setGroup(data);
      toast.success("Added to group order!");
    } finally {
      setBusyDish(null);
    }
  }

  async function removeItem(itemId: number) {
    const qs = name.trim() ? `?${new URLSearchParams({ participant_name: name.trim() })}` : "";
    const res = await fetch(`/api/group-orders/${encodeURIComponent(group.code)}/items/${itemId}${qs}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data?.error?.message || "Could not remove item.");
      return;
    }
    setGroup(data);
  }

  async function importAndReview() {
    setImporting(true);
    try {
      const res = await fetch(`/api/group-orders/${encodeURIComponent(group.code)}/import`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error?.message || "Could not import group order.");
        return;
      }
      setGroup(data);
      await g.refetchCart();
      toast.success("Group items imported to your cart!");
      router.push("/");
      g.askGenie(REVIEW_ORDER_MESSAGE);
    } finally {
      setImporting(false);
    }
  }

  const open = group.status === "OPEN" && group.restaurant?.is_open;

  return (
    <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Back to Twiggy
        </Link>
        <Button type="button" variant="outline" size="sm" onClick={copyLink}>
          {copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
          {copied ? "Copied" : "Copy share link"}
        </Button>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="flex items-center gap-2 text-xl"><Users className="size-5 text-primary" /> {group.title}</CardTitle>
            <Badge variant={open ? "default" : "secondary"}>{group.status}</Badge>
          </div>
          <CardDescription>
            {group.restaurant?.name} · {group.restaurant?.cuisine} · {group.restaurant?.city} — friends can add items with their own diet and allergen checks.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {group.items?.length ? (
            <div className="space-y-2">
              {group.items.map((item: any) => (
                <div key={item.id} className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <span className="font-medium">{item.name}</span> <span className="text-muted-foreground">× {item.qty}</span>
                    <div className="text-xs text-muted-foreground">Added by <span className="font-medium text-foreground">{item.participant_name}</span> ({item.diet})</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono tabular-nums">Rs {item.line_total}</span>
                    {open && (group.is_host || item.participant_name.toLowerCase() === name.trim().toLowerCase()) && (
                      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${item.name}`} onClick={() => removeItem(item.id)}>
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
                <div className="text-sm text-muted-foreground">
                  {group.participants?.map((p: any) => `${p.name}: Rs ${p.total}`).join(" · ")}
                </div>
                <div className="font-mono text-lg font-semibold tabular-nums">Total: Rs {group.total}</div>
              </div>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed py-6 text-center text-sm text-muted-foreground">No items added yet. Enter your name below and pick dishes.</p>
          )}
          {group.is_host && open && group.items?.length > 0 && (
            <Button type="button" className="w-full sm:w-auto" size="lg" disabled={importing} onClick={importAndReview}>
              <ShoppingBag className="size-4" /> {importing ? "Importing…" : "Import to my cart & review with Genie"}
            </Button>
          )}
        </CardContent>
      </Card>

      {open && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add your items</CardTitle>
            <CardDescription>Allergen and diet guardrails check every dish against the profile you select here.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="guest-name">Your name</Label>
                <Input id="guest-name" placeholder="e.g. Priya" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label>Your diet</Label>
                <div className="flex flex-wrap gap-1.5">
                  {DIETS.map(([v, label]) => (
                    <Button key={v} type="button" size="sm" variant={diet === v ? "default" : "outline"} onClick={() => setDiet(v)}>{label}</Button>
                  ))}
                </div>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Allergens to avoid</Label>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGENS.map((a) => (
                  <Toggle key={a} size="sm" variant="outline" pressed={allergens.includes(a)} onPressedChange={() => toggleAllergen(a)} className="rounded-full px-3">
                    {a.replace("_", " ")}
                  </Toggle>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(group.menu ?? []).map((dish: any) => (
                <div key={dish.id} className="flex flex-col justify-between gap-3 rounded-2xl border p-4">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-medium leading-snug">{dish.name}</div>
                      <span className="shrink-0 font-mono text-sm tabular-nums">Rs {dish.price}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1 text-xs text-muted-foreground">
                      <Badge variant="secondary">{dish.veg_type}</Badge>
                      {dish.jain_friendly && <Badge variant="secondary">Jain</Badge>}
                      <span>Spice {dish.spice_level}/5</span>
                    </div>
                    {!dish.safe_for_you && <p className="mt-2 text-xs text-destructive">{dish.blocked_reason}</p>}
                  </div>
                  <Button type="button" size="sm" variant={dish.safe_for_you ? "default" : "outline"} disabled={!dish.safe_for_you || busyDish === dish.id} onClick={() => addItem(dish.id)}>
                    <Plus className="size-4" /> {busyDish === dish.id ? "Adding…" : dish.safe_for_you ? "Add" : "Blocked"}
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
