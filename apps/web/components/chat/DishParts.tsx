"use client";
import { Flame, Loader2, Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useGenie } from "@/components/GenieProvider";
import type { CardDish } from "@/lib/cards";

export const prettyAllergen = (a: string) => a.replace(/_/g, " ");

export function Chillies({ level, className }: { level: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-px", className)} role="img" aria-label={`Spice level ${level} of 5`} title={`Spice level ${level} of 5`}>
      {Array.from({ length: 5 }, (_, i) => <Flame key={i} className={cn("size-3", i < level ? "fill-orange-500 text-orange-500" : "text-muted-foreground/25")} />)}
    </span>
  );
}

/** Add button that becomes a quantity stepper once the dish is in the cart. Uses the real cart proxies (guardrail toasts, CART_CONFLICT dialog). */
export function AddControl({ dish, size = "sm", className }: { dish: CardDish; size?: "sm" | "lg"; className?: string }) {
  const { cart, addDish, setQty, pending } = useGenie();
  const qty: number = (cart?.items ?? []).find((i: { dish_id: string }) => i.dish_id === dish.id)?.qty ?? 0;
  const busy = pending.has(dish.id);
  const closed = dish.restaurant_open === false;
  if (!dish.safe_for_you || closed) return <Button size={size} variant="outline" disabled className={className}>{!dish.safe_for_you ? "Unavailable" : "Closed"}</Button>;
  if (qty > 0) {
    return (
      <div className={cn("inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-accent p-0.5", className)} role="group" aria-label={`Quantity of ${dish.name}`}>
        <Button size="icon-sm" variant="ghost" aria-label={`Remove one ${dish.name}`} disabled={busy} onClick={() => setQty(dish.id, qty - 1)}><Minus /></Button>
        <span className="grid min-w-6 place-items-center text-sm font-semibold tabular-nums" aria-live="polite" data-testid="qty">{busy ? <Loader2 className="size-3.5 animate-spin" /> : qty}</span>
        <Button size="icon-sm" variant="ghost" aria-label={`Add one more ${dish.name}`} disabled={busy} onClick={() => setQty(dish.id, qty + 1)}><Plus /></Button>
      </div>
    );
  }
  return (
    <Button size={size} variant="outline" className={cn("border-primary/50 font-semibold text-primary hover:bg-accent", className)} disabled={busy}
      aria-label={`Add ${dish.name} to cart`} onClick={() => addDish({ id: dish.id, name: dish.name })}>
      {busy ? <Loader2 className="animate-spin" /> : <Plus />} Add
    </Button>
  );
}
