"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Loader2, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { ScrollArea } from "@/components/ui/scroll-area";

export function cartCount(cart: any): number {
  return cart?.item_count ?? ((cart?.items ?? []) as any[]).reduce((n, i) => n + Number(i.qty ?? i.quantity ?? 0), 0);
}

/**
 * Cart body (inside a Sheet). Quantity edits go through the real cart API; "Review order" only asks the agent to
 * preview, so placing an order still needs the preview card + Confirm button in the chat.
 */
export function CartPanel({ cart, loading, pending, onQty, onClear, onReview }: {
  cart: any; loading: boolean; pending?: ReadonlySet<string>;
  onQty?: (dishId: string, qty: number) => void; onClear?: () => void; onReview?: () => void;
}) {
  const items: any[] = cart?.items ?? [];
  const rest = cart?.restaurant?.name ?? cart?.restaurant_name;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 px-5 pt-5 pb-3">
        <ShoppingBag className="size-4 text-muted-foreground" />
        <h2 className="font-semibold">Your cart</h2>
        {items.length > 0 && <Badge variant="secondary">{cartCount(cart)}</Badge>}
        {loading && cart && <span className="ml-auto text-xs text-muted-foreground">updating…</span>}
        {items.length > 0 && onClear && <Button variant="ghost" size="xs" className="mr-8 ml-auto text-muted-foreground" onClick={onClear} disabled={pending?.has("__cart")}><Trash2 /> Clear</Button>}
      </div>
      <Separator />
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-5">
          {loading && !cart ? (
            <div className="space-y-3"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-full" /></div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
              <div className="grid size-12 place-items-center rounded-full bg-muted"><ShoppingBag className="size-5" /></div>
              Your cart is empty. Add a dish or ask Genie.
            </div>
          ) : (
            <>
              {rest && <div className="mb-3 text-sm font-medium">{rest}</div>}
              <ul className="space-y-3">
                {items.map((i, k) => {
                  const q = Number(i.qty ?? i.quantity);
                  const busy = pending?.has(i.dish_id);
                  return (
                    <li key={i.dish_id ?? k} className="flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0 break-words">{i.name}<span className="block font-mono text-xs text-muted-foreground tabular-nums">Rs {i.unit_price ?? i.price} each</span></span>
                      <span className="flex shrink-0 items-center gap-3">
                        {onQty ? (
                          <span className="inline-flex items-center gap-0.5 rounded-lg border p-0.5" role="group" aria-label={`Quantity of ${i.name}`}>
                            <Button size="icon-xs" variant="ghost" aria-label={`Remove one ${i.name}`} disabled={busy} onClick={() => onQty(i.dish_id, q - 1)}><Minus /></Button>
                            <span className="grid min-w-5 place-items-center text-xs font-semibold tabular-nums">{busy ? <Loader2 className="size-3 animate-spin" /> : q}</span>
                            <Button size="icon-xs" variant="ghost" aria-label={`Add one more ${i.name}`} disabled={busy} onClick={() => onQty(i.dish_id, q + 1)}><Plus /></Button>
                          </span>
                        ) : <span className="rounded-md bg-muted px-1.5 text-xs font-medium tabular-nums">{q}×</span>}
                        <span className="w-16 text-right font-mono tabular-nums">Rs {i.line_total ?? (i.unit_price ?? i.price) * q}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <Separator className="my-4" />
              <div className="flex items-baseline justify-between"><span className="font-medium">Total</span><span className="font-mono text-lg font-semibold tabular-nums">Rs {cart.total ?? cart.subtotal}</span></div>
              {cart.eta_minutes != null && <div className="mt-1 text-xs text-muted-foreground">Estimated delivery ~{cart.eta_minutes} min</div>}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {cart.over_budget && cart.budget != null && <Badge variant="destructive">Over your budget of Rs {cart.budget}</Badge>}
                {cart.requires_high_value_ack && <Badge className="bg-warning-bg text-warning">High-value order (above Rs 2000)</Badge>}
                {(cart.warnings ?? []).map((w: string, k: number) => <Badge key={k} className="h-auto whitespace-normal bg-warning-bg py-0.5 text-warning">{w}</Badge>)}
              </div>
              {onReview && (
                <>
                  <Button className="mt-5 w-full" size="lg" onClick={onReview}>Review order</Button>
                  <p className="mt-2 text-center text-xs text-muted-foreground">Genie shows a preview first. Nothing is ordered until you confirm.</p>
                </>
              )}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
