"use client";
import Link from "next/link";
import { Clock, Flame, Loader2, Minus, Plus, Star } from "lucide-react";
import type { Dish } from "@/lib/storefront";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useGenie } from "@/components/GenieProvider";

const DOT = { veg: ["border-green-600", "bg-green-600", "Vegetarian"], egg: ["border-amber-500", "bg-amber-500", "Contains egg"], nonveg: ["border-red-600", "bg-red-600", "Non-vegetarian"] } as const;
export function VegDot({ type }: { type: Dish["veg_type"] }) {
  const [b, f, label] = DOT[type];
  return <span role="img" aria-label={label} title={label} className={cn("grid size-4 shrink-0 place-items-center rounded-[3px] border-2", b)}><span className={cn("size-1.5 rounded-full", f)} /></span>;
}

export function DishCard({ dish }: { dish: Dish }) {
  const { cart, addDish, setQty, pending } = useGenie();
  const qty: number = (cart?.items ?? []).find((i: { dish_id: string }) => i.dish_id === dish.id)?.qty ?? 0;
  const busy = pending.has(dish.id);
  const closed = dish.restaurant_open === false;
  const blocked = !dish.safe_for_you;
  const disabled = closed || blocked;
  return (
    <article data-testid="dish-card" data-dish-id={dish.id} data-blocked={blocked || undefined}
      className={cn("flex h-full flex-col gap-2 rounded-2xl border bg-card p-3.5 text-card-foreground shadow-xs transition hover:shadow-md", disabled && "bg-muted/40")}>
      <div className={cn("flex flex-1 flex-col gap-2", disabled && "opacity-60")}>
        <div className="flex items-start gap-2">
          <VegDot type={dish.veg_type} />
          <h3 className="min-w-0 flex-1 text-sm leading-snug font-semibold break-words">{dish.name}</h3>
          <span className="shrink-0 font-mono text-sm font-semibold tabular-nums">Rs {dish.price}</span>
        </div>
        {dish.restaurant_name && (
          <Link href={`/restaurant/${dish.restaurant_id}`} className="w-fit text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">{dish.restaurant_name}</Link>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1 font-medium text-foreground"><Star className="size-3.5 fill-amber-400 text-amber-400" aria-hidden />{dish.rating.toFixed(1)}<span className="sr-only"> rating</span></span>
          <span className="inline-flex items-center gap-1"><Clock className="size-3.5" aria-hidden />{dish.prep_minutes} min prep</span>
          <span className="inline-flex items-center gap-0.5" role="img" aria-label={`Spice level ${dish.spice_level} of 5`} title={`Spice level ${dish.spice_level} of 5`}>
            {Array.from({ length: 5 }, (_, i) => <Flame key={i} className={cn("size-3", i < dish.spice_level ? "fill-orange-500 text-orange-500" : "text-muted-foreground/30")} />)}
          </span>
        </div>
        {dish.stretch && !blocked && <p className="w-fit rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300" data-testid="stretch-badge" title={dish.stretch_note}>A little above your usual</p>}
        {(dish.allergens.length > 0 || dish.jain_friendly) && (
          <div className="flex flex-wrap gap-1">
            {dish.jain_friendly && <Badge variant="secondary" className="bg-success/15 text-success">Jain</Badge>}
            {dish.allergens.map((a) => <Badge key={a} variant="outline" className="text-muted-foreground">{a.replace("_", " ")}</Badge>)}
          </div>
        )}
      </div>
      {blocked && <p className="text-xs font-medium text-destructive" data-testid="blocked-reason">{dish.blocked_reason ?? "Not available for you."}</p>}
      <div className="mt-auto flex items-center justify-end pt-1">
        {disabled ? (
          <Button size="sm" variant="outline" disabled>{blocked ? "Unavailable" : "Closed"}</Button>
        ) : qty > 0 ? (
          <div className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-accent p-0.5" role="group" aria-label={`Quantity of ${dish.name}`}>
            <Button size="icon-sm" variant="ghost" aria-label={`Remove one ${dish.name}`} disabled={busy} onClick={() => setQty(dish.id, qty - 1)}><Minus /></Button>
            <span className="grid min-w-6 place-items-center text-sm font-semibold tabular-nums" aria-live="polite">{busy ? <Loader2 className="size-3.5 animate-spin" /> : qty}</span>
            <Button size="icon-sm" variant="ghost" aria-label={`Add one more ${dish.name}`} disabled={busy} onClick={() => setQty(dish.id, qty + 1)}><Plus /></Button>
          </div>
        ) : (
          <Button size="sm" variant="outline" className="border-primary/50 font-semibold text-primary hover:bg-accent" disabled={busy} aria-label={`Add ${dish.name} to cart`} onClick={() => addDish({ id: dish.id, name: dish.name })}>
            {busy ? <Loader2 className="animate-spin" /> : <Plus />} Add
          </Button>
        )}
      </div>
    </article>
  );
}
