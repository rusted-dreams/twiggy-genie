"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from "react";
import Link from "next/link";
import { Clock, ExternalLink, Info, Star, Timer } from "lucide-react";
import { normalizeDish, normalizeRestaurant, parseVariant, type CardDish, type CardRestaurant } from "@/lib/cards";
import { priceBand } from "@/lib/storefront";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { VegDot } from "@/components/store/DishCard";
import { useGenie } from "@/components/GenieProvider";
import { AddControl, Chillies, prettyAllergen } from "./DishParts";
import { useRestaurantNav } from "./ChatCards";

const DIET = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" } as const;
type Menu = { restaurant: CardRestaurant | null; dishes: CardDish[] };

/** Detail view for a dish clicked in the chat. "More from this restaurant" comes from the existing menu proxy. */
export function DishDetailSheet() {
  const g = useGenie();
  const [current, setCurrent] = useState<CardDish | null>(null);
  const [menu, setMenu] = useState<{ id: string; data: Menu | null } | null>(null);
  const nav = useRestaurantNav();

  useEffect(() => { setCurrent(g.detail); }, [g.detail]);
  const rid = current?.restaurant_id;
  useEffect(() => {
    if (!rid) return;
    let live = true;
    fetch(`/api/restaurants/${encodeURIComponent(rid)}/menu`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: any) => {
        if (!live) return;
        const r = normalizeRestaurant(j?.restaurant);
        const ctx = { id: r?.id, name: r?.name, cuisine: r?.cuisine, rating: r?.rating, open: r?.is_open };
        const dishes = ((j?.dishes ?? []) as unknown[]).map((d) => normalizeDish(d, ctx)).filter((d): d is CardDish => !!d);
        setMenu({ id: rid, data: j ? { restaurant: r, dishes } : null });
      })
      .catch(() => live && setMenu({ id: rid, data: null }));
    return () => { live = false; };
  }, [rid]);

  const d = current;
  const m = menu && menu.id === rid ? menu.data : null;
  const loadingMenu = !!d && (!menu || menu.id !== rid);
  const more = (m?.dishes ?? []).filter((x) => x.id !== d?.id && x.safe_for_you).sort((a, b) => b.rating - a.rating).slice(0, 6);
  // The live menu is the freshest source for restaurant open state and the user's safety flags.
  const live = d && m?.dishes.find((x) => x.id === d.id);
  const dish = d ? { ...d, ...(live ? { safe_for_you: live.safe_for_you, blocked_reason: live.blocked_reason, restaurant_open: live.restaurant_open } : {}) } : null;
  const r = m?.restaurant;
  const side = g.isDesktop ? "right" : "bottom";
  const v = dish ? parseVariant(dish.name) : null;
  return (
    <Sheet open={!!g.detail} onOpenChange={(o) => { if (!o) g.closeDish(); }}>
      <SheetContent side={side} className={g.isDesktop ? "w-[440px] max-w-[440px] gap-0 p-0 sm:max-w-[440px]" : "max-h-[88dvh] gap-0 rounded-t-2xl p-0"}>
        {dish && v && (
          <>
            <SheetHeader className="gap-1.5 border-b p-5 pr-12">
              <div className="flex items-center gap-2"><VegDot type={dish.veg_type} /><span className="text-xs text-muted-foreground">{DIET[dish.veg_type]}</span></div>
              <SheetTitle className="text-2xl leading-tight font-bold tracking-tight">
                {v.base}{v.variant && <Badge variant="secondary" className="ml-2 align-middle">{v.variant}</Badge>}
              </SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-x-1.5">
                from
                <Link href={`/restaurant/${dish.restaurant_id}`} onClick={nav} className="font-medium text-foreground underline-offset-2 hover:underline">{dish.restaurant_name ?? "the restaurant"}</Link>
                <ExternalLink className="size-3" aria-hidden />
              </SheetDescription>
            </SheetHeader>
            <ScrollArea className="min-h-0 flex-1">
              <div className="space-y-5 p-5">
                <div className="flex items-end justify-between gap-3">
                  <span className="font-mono text-3xl font-semibold tabular-nums">Rs {dish.price}</span>
                  <AddControl dish={dish} size="lg" />
                </div>
                {!dish.safe_for_you && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" data-testid="blocked-reason">{dish.blocked_reason}</p>}
                {dish.restaurant_open === false && <p className="rounded-lg bg-muted px-3 py-2 text-sm font-medium">This restaurant is closed right now.</p>}
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <Fact label="Rating"><Star className="size-4 fill-amber-400 text-amber-400" aria-hidden />{dish.rating.toFixed(1)}</Fact>
                  <Fact label="Delivery"><Clock className="size-4" aria-hidden />~{dish.eta_minutes} min</Fact>
                  <Fact label="Prep time"><Timer className="size-4" aria-hidden />{dish.prep_minutes} min</Fact>
                  <Fact label="Spice"><Chillies level={dish.spice_level} /></Fact>
                </dl>
                <div className="flex flex-wrap items-center gap-1.5">
                  {dish.jain_friendly && <Badge variant="secondary" className="bg-success/15 text-success">Jain friendly</Badge>}
                  {dish.allergens.length === 0 ? <span className="text-xs text-muted-foreground">No listed allergens</span> : (
                    <>
                      <span className="text-xs text-muted-foreground">Allergens:</span>
                      {dish.allergens.map((a) => <Badge key={a} variant="outline" className="text-muted-foreground">{prettyAllergen(a)}</Badge>)}
                    </>
                  )}
                </div>
                {dish.why && dish.why.length > 0 && (
                  <div className="rounded-xl bg-muted/60 p-3 text-sm">
                    <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Info className="size-3.5" /> Why it matched</div>
                    <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">{dish.why.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  </div>
                )}
                {r && (
                  <div className="text-xs text-muted-foreground">{r.cuisine} · {priceBand(r.price_band)} · {r.is_open ? "Open" : "Closed"}{r.distance_km != null ? ` · ${r.distance_km} km` : ""}</div>
                )}
                <Link href={`/restaurant/${dish.restaurant_id}`} onClick={nav} className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-2 hover:underline">View restaurant <ExternalLink className="size-3.5" aria-hidden /></Link>
                <section aria-label="More from this restaurant" className="space-y-2 border-t pt-4">
                  <h3 className="text-sm font-semibold">More from {dish.restaurant_name ?? "this restaurant"}</h3>
                  {loadingMenu ? <Skeleton className="h-16 w-full rounded-xl" /> : more.length === 0 ? <p className="text-xs text-muted-foreground">No other dishes to show.</p> : (
                    <ul className="space-y-2">
                      {more.map((x) => {
                        const xv = parseVariant(x.name);
                        return (
                          <li key={x.id} className="flex items-center gap-2 rounded-xl border p-2.5">
                            <VegDot type={x.veg_type} />
                            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setCurrent({ ...x, restaurant_name: dish.restaurant_name })}>
                              <div className="truncate text-sm font-medium">{xv.base}{xv.variant && <span className="ml-1 text-xs font-normal text-muted-foreground">({xv.variant})</span>}</div>
                              <div className="text-xs text-muted-foreground">Rs {x.price} · {x.rating.toFixed(1)} ★</div>
                            </button>
                            <AddControl dish={{ ...x, restaurant_name: dish.restaurant_name }} />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>
            </ScrollArea>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="rounded-xl border p-2.5"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-0.5 flex items-center gap-1.5 font-medium">{children}</dd></div>
);
