"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Clock, MapPin, Star, Users } from "lucide-react";
import { toast } from "sonner";
import { priceBand, type Dish, type Restaurant } from "@/lib/storefront";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { DishGrid } from "./StoreHome";

/** Menu groups: dishes are not categorised in the catalog, so group by top picks (rating 4.5+), then diet type; unavailable-for-you dishes go last, disabled with the reason. */
export function groupMenu(dishes: Dish[]): { title: string; dishes: Dish[] }[] {
  const by = (a: Dish, b: Dish) => b.rating - a.rating || a.price - b.price;
  const safe = dishes.filter((d) => d.safe_for_you);
  const picks = safe.filter((d) => d.rating >= 4.5).sort(by);
  const rest = safe.filter((d) => d.rating < 4.5);
  const groups = [
    { title: "Top picks", dishes: picks },
    { title: "Vegetarian", dishes: rest.filter((d) => d.veg_type === "veg").sort(by) },
    { title: "Egg dishes", dishes: rest.filter((d) => d.veg_type === "egg").sort(by) },
    { title: "Non-vegetarian", dishes: rest.filter((d) => d.veg_type === "nonveg").sort(by) },
    { title: "Not available for you", dishes: dishes.filter((d) => !d.safe_for_you).sort(by) },
  ];
  return groups.filter((g) => g.dishes.length);
}

export function RestaurantMenu({ restaurant, dishes }: { restaurant: Restaurant; dishes: Dish[] }) {
  const router = useRouter();
  const [vegOnly, setVegOnly] = useState(false);
  const [groupBusy, setGroupBusy] = useState(false);
  const all = useMemo(() => dishes.map((d) => ({ ...d, restaurant_name: restaurant.name, restaurant_cuisine: restaurant.cuisine, restaurant_open: restaurant.is_open })), [dishes, restaurant]);
  const groups = useMemo(() => groupMenu(vegOnly ? all.filter((d) => d.veg_type === "veg") : all), [all, vegOnly]);

  async function startGroupOrder() {
    setGroupBusy(true);
    try {
      const r = await fetch("/api/group-orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ restaurant_id: restaurant.id }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.code) {
        toast.error(data?.error?.message || "Could not start group order.");
        return;
      }
      router.push(`/group/${data.code}`);
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setGroupBusy(false);
    }
  }
  return (
    <div className="bg-background pb-28">
      <main className="mx-auto w-full max-w-7xl space-y-6 px-4 pt-5">
        <Link href="/" className="inline-flex items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"><ArrowLeft className="size-4" /> All restaurants</Link>
        <section className="space-y-2 rounded-3xl border bg-card p-5 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">{restaurant.name}</h1>
            <Badge className={restaurant.is_open ? "bg-success text-white dark:text-black" : "bg-foreground text-background"}>{restaurant.is_open ? "Open" : "Closed"}</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1 font-semibold text-foreground"><Star className="size-4 fill-amber-400 text-amber-400" aria-hidden />{restaurant.rating.toFixed(1)}</span>
            <span>{restaurant.cuisine} · {priceBand(restaurant.price_band)}</span>
            <span className="inline-flex items-center gap-1"><MapPin className="size-4" aria-hidden />{restaurant.city}{restaurant.distance_km != null ? ` · ${restaurant.distance_km} km` : ""}</span>
            {restaurant.travel_minutes != null && <span className="inline-flex items-center gap-1"><Clock className="size-4" aria-hidden />~{restaurant.travel_minutes} min away</span>}
            <span>Hours {restaurant.open_hours}</span>
          </div>
          {/* Untrusted text: React escapes it; it is rendered as plain text only, never HTML or markdown. */}
          {restaurant.description && <p className="max-w-3xl text-sm whitespace-pre-line text-muted-foreground" data-testid="restaurant-description">{restaurant.description}</p>}
          {!restaurant.is_open && <p className="text-sm font-medium text-destructive">This restaurant is closed right now. You can browse the menu but not order.</p>}
        </section>
        <div className="flex flex-wrap items-center gap-2">
          <Toggle pressed={vegOnly} onPressedChange={setVegOnly} variant="outline" aria-label="Veg only">Veg only</Toggle>
          <span className="text-xs text-muted-foreground">{all.length} dishes</span>
          {restaurant.is_open && (
            <Button type="button" variant="outline" size="sm" className="ml-auto rounded-full" disabled={groupBusy} onClick={startGroupOrder}>
              <Users className="size-4" /> {groupBusy ? "Starting…" : "Start group order"}
            </Button>
          )}
        </div>
        {groups.length === 0 && <p className="rounded-2xl border border-dashed py-8 text-center text-sm text-muted-foreground">No dishes match.</p>}
        {groups.map((gr) => (
          <section key={gr.title} aria-label={gr.title} className="space-y-3">
            <h2 className="text-lg font-bold tracking-tight">{gr.title} <span className="text-sm font-normal text-muted-foreground">({gr.dishes.length})</span></h2>
            <DishGrid dishes={gr.dishes} />
          </section>
        ))}
      </main>
    </div>
  );
}
