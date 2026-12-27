"use client";
import Link from "next/link";
import { Loader2, Minus, Plus, Star } from "lucide-react";
import { cuisineArt, priceBand, type Dish, type Restaurant } from "@/lib/storefront";
import { cn } from "@/lib/utils";
import { useGenie } from "@/components/GenieProvider";
import { CuisineArt } from "./CuisineArt";
import { VegDot } from "./DishCard";

/**
 * Restaurant card. The whole card links to the menu (stretched link); the featured dish row has its own Add control above it.
 * No promo badges: the data has no offers.
 */
export function RestaurantCard({ r, dish }: { r: Restaurant; dish: Dish | null; allVeg?: boolean }) {
  const { cart, addDish, setQty, pending } = useGenie();
  const qty: number = dish ? ((cart?.items ?? []).find((i: { dish_id: string }) => i.dish_id === dish.id)?.qty ?? 0) : 0;
  const busy = !!dish && pending.has(dish.id);
  const pill = "absolute top-3.5 rounded-full px-3 py-1 text-[13px] font-semibold";
  return (
    <article data-testid="restaurant-card" data-open={r.is_open}
      className={cn("group relative flex flex-col overflow-hidden rounded-3xl border bg-card text-card-foreground shadow-xs transition hover:border-primary/40 hover:shadow-md focus-within:ring-3 focus-within:ring-ring/50", !r.is_open && "opacity-70")}>
      <div className="relative h-36 sm:h-40 xl:h-44">
        <CuisineArt kind={cuisineArt(r)} className={cn("size-full", !r.is_open && "grayscale")} />
        <span className={cn(pill, "left-3.5 bg-black/55 text-white backdrop-blur-sm")}>{r.is_open ? (r.eta_minutes != null ? `${r.eta_minutes} min` : "Open") : "Closed"}</span>
      </div>
      <div className="flex flex-1 flex-col px-5 pt-4 pb-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 text-lg leading-snug font-bold tracking-tight break-words">
            <Link href={`/restaurant/${r.id}`} className="outline-none after:absolute after:inset-0 after:z-0 after:content-['']">{r.name}</Link>
          </h3>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-success/15 px-2 py-1 text-sm font-semibold text-success"><Star className="size-3.5 fill-current" aria-hidden />{r.rating.toFixed(1)}<span className="sr-only"> rating</span></span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {r.cuisine} · <span aria-label={`Price band ${r.price_band} of 4`}>{priceBand(r.price_band)}</span>{r.distance_km != null ? ` · ${r.distance_km} km` : ""}
        </p>
        <div className="mt-4 border-t pt-3.5">
          {dish ? (
            <div className="relative z-10 flex items-center gap-3" data-testid="featured-dish">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-medium"><VegDot type={dish.veg_type} /><span className="truncate">{dish.name}</span></div>
                <div className="mt-0.5 pl-6 text-sm text-muted-foreground">Rs {dish.price}</div>
              </div>
              {qty > 0 ? (
                <div className="inline-flex h-9 shrink-0 items-center rounded-full border border-primary/60 text-primary">
                  <button type="button" disabled={busy} aria-label={`Remove one ${dish.name}`} onClick={() => setQty(dish.id, qty - 1)} className="grid size-9 place-items-center rounded-full hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"><Minus className="size-4" /></button>
                  <span className="min-w-4 text-center text-sm font-semibold tabular-nums" aria-live="polite">{busy ? <Loader2 className="mx-auto size-3.5 animate-spin" /> : qty}</span>
                  <button type="button" disabled={busy} aria-label={`Add one more ${dish.name}`} onClick={() => setQty(dish.id, qty + 1)} className="grid size-9 place-items-center rounded-full hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"><Plus className="size-4" /></button>
                </div>
              ) : (
                <button type="button" disabled={busy || !r.is_open} aria-label={`Add ${dish.name} to cart`} onClick={() => addDish({ id: dish.id, name: dish.name })}
                  className="inline-flex h-10 shrink-0 items-center gap-1 rounded-full border border-border bg-transparent px-5 text-sm font-semibold transition hover:border-primary hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Add
                </button>
              )}
            </div>
          ) : <p className="py-2 text-sm text-muted-foreground">No dish matches your filters here.</p>}
        </div>
      </div>
    </article>
  );
}
