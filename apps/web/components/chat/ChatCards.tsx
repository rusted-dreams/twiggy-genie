"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronLeft, ChevronRight, Clock, Sparkles, Star } from "lucide-react";
import { parseVariant, stretchSummary, visibleCards, type CardData, type CardDish, type CardRestaurant } from "@/lib/cards";
import { priceBand } from "@/lib/storefront";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { VegDot } from "@/components/store/DishCard";
import { useGenie } from "@/components/GenieProvider";
import { AddControl, Chillies, prettyAllergen } from "./DishParts";

/** Navigates the MAIN area; on mobile the chat sheet is closed so the page is visible. The chat lives in the root layout, so it keeps its conversation. */
export function useRestaurantNav() {
  const g = useGenie();
  return () => { if (!g.isDesktop) g.setOpen(false); g.closeDish(); };
}

export function ChatDishCard({ dish }: { dish: CardDish }) {
  const g = useGenie();
  const nav = useRestaurantNav();
  const { base, variant } = parseVariant(dish.name);
  const blocked = !dish.safe_for_you, closed = dish.restaurant_open === false;
  const disabled = blocked || closed;
  const extra = dish.allergens.length - 3;
  return (
    <article data-testid="chat-dish-card" data-dish-id={dish.id} data-blocked={blocked || undefined}
      className={cn("group/card relative flex gap-2.5 rounded-xl border bg-card p-2.5 text-card-foreground shadow-xs transition hover:border-primary/40 hover:shadow-sm", disabled && "bg-muted/40")}>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-1", disabled && "opacity-60")}>
        <div className="flex items-start gap-1.5">
          <span className="mt-0.5"><VegDot type={dish.veg_type} /></span>
          <h4 className="min-w-0 text-sm leading-snug font-semibold break-words">
            <button type="button" onClick={() => g.openDish(dish)} aria-label={`${dish.name}, details`}
              className="text-left after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring/60">
              {base}
            </button>
            {variant && <Badge variant="secondary" className="ml-1.5 h-4 px-1.5 align-middle text-[10px]">{variant}</Badge>}
          </h4>
        </div>
        {dish.restaurant_name && (
          <Link href={`/restaurant/${dish.restaurant_id}`} onClick={nav} className="relative z-10 w-fit max-w-full truncate text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
            {dish.restaurant_name}
          </Link>
        )}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-0.5 font-medium text-foreground"><Star className="size-3 fill-amber-400 text-amber-400" aria-hidden />{dish.rating.toFixed(1)}<span className="sr-only"> rating</span></span>
          <span className="inline-flex items-center gap-0.5"><Clock className="size-3" aria-hidden />{dish.eta_minutes} min</span>
          <Chillies level={dish.spice_level} />
        </div>
        {(dish.jain_friendly || dish.allergens.length > 0) && (
          <div className="flex flex-wrap gap-1">
            {dish.jain_friendly && <Badge variant="secondary" className="h-4 bg-success/15 px-1.5 text-[10px] text-success">Jain</Badge>}
            {dish.allergens.slice(0, 3).map((a) => <Badge key={a} variant="outline" className="h-4 px-1.5 text-[10px] text-muted-foreground">{prettyAllergen(a)}</Badge>)}
            {extra > 0 && <Badge variant="outline" className="h-4 px-1.5 text-[10px] text-muted-foreground">+{extra}</Badge>}
          </div>
        )}
        {dish.stretch && !blocked && <p className="w-fit rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300" data-testid="stretch-badge" title={dish.stretch_note}>A little above your usual</p>}
        {blocked && <p className="text-xs font-medium text-destructive" data-testid="blocked-reason">{dish.blocked_reason}</p>}
      </div>
      <div className="relative z-10 flex shrink-0 flex-col items-end justify-between gap-2">
        <span className={cn("font-mono text-sm font-semibold tabular-nums", disabled && "opacity-60")}>Rs {dish.price}</span>
        <AddControl dish={dish} />
      </div>
    </article>
  );
}

export function ChatRestaurantCard({ r }: { r: CardRestaurant }) {
  const nav = useRestaurantNav();
  const hue = (Number(r.id.replace(/\D/g, "")) * 47) % 360;
  return (
    <Link href={`/restaurant/${r.id}`} onClick={nav} data-testid="chat-restaurant-card" data-open={r.is_open}
      className={cn("group flex w-[210px] shrink-0 snap-start flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs transition hover:border-primary/40 hover:shadow-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none", !r.is_open && "opacity-60 grayscale")}>
      <div className="relative grid h-14 place-items-center" style={{ background: `linear-gradient(135deg, oklch(0.82 0.1 ${hue}), oklch(0.62 0.14 ${(hue + 40) % 360}))` }} aria-hidden>
        <span className="text-2xl font-bold text-white/90 drop-shadow">{r.name.charAt(0)}</span>
        <Badge className={cn("absolute top-1.5 left-1.5 h-4 border-0 px-1.5 text-[10px]", r.is_open ? "bg-success text-white dark:text-black" : "bg-foreground text-background")}>{r.is_open ? "Open" : "Closed"}</Badge>
      </div>
      <div className="flex flex-1 flex-col gap-0.5 p-2.5">
        <div className="flex items-start justify-between gap-2">
          <h4 className="min-w-0 text-sm leading-snug font-semibold break-words group-hover:underline">{r.name}</h4>
          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-success px-1 py-0.5 text-[11px] font-semibold text-white dark:text-black"><Star className="size-2.5 fill-current" aria-hidden />{r.rating.toFixed(1)}</span>
        </div>
        <p className="text-xs text-muted-foreground">{r.cuisine}{r.cuisine ? " · " : ""}<span aria-label={`Price band ${r.price_band} of 4`}>{priceBand(r.price_band)}</span></p>
        <p className="inline-flex items-center gap-1 pt-0.5 text-xs text-muted-foreground"><Clock className="size-3" aria-hidden />{r.is_open && r.eta_minutes != null ? `${r.eta_minutes} min` : "Not delivering now"}</p>
      </div>
    </Link>
  );
}

function Carousel({ children, label }: { children: React.ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const update = () => { const el = ref.current; if (el) setEdge({ start: el.scrollLeft < 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 }); };
  useEffect(() => { update(); }, []);
  const by = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * 226, behavior: "smooth" });
  return (
    <div className="relative" role="region" aria-roledescription="carousel" aria-label={label}>
      <div ref={ref} onScroll={update} className="-mx-1 flex snap-x snap-mandatory gap-2 overflow-x-auto scroll-smooth px-1 pb-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{children}</div>
      {!edge.start && <Button size="icon-sm" variant="outline" className="absolute top-1/2 -left-2 -translate-y-1/2 rounded-full bg-background shadow" aria-label="Previous" onClick={() => by(-1)}><ChevronLeft /></Button>}
      {!edge.end && <Button size="icon-sm" variant="outline" className="absolute top-1/2 -right-2 -translate-y-1/2 rounded-full bg-background shadow" aria-label="Next" onClick={() => by(1)}><ChevronRight /></Button>}
    </div>
  );
}

/** Restaurants as a snap carousel, dishes as a compact vertical stack (4, then up to 8 with "Show more"). */
export function CardsBlock({ cards }: { cards: CardData }) {
  const [expanded, setExpanded] = useState(false);
  const rs = visibleCards(cards.restaurants, true);
  const ds = visibleCards(cards.dishes, expanded);
  const stretch = stretchSummary({ dishes: ds.shown, preferredMax: cards.preferredMax });
  if (!rs.shown.length && !ds.shown.length) return null;
  return (
    <div className="flex w-full min-w-0 flex-col gap-2" data-testid="chat-cards">
      {rs.shown.length > 0 && <Carousel label="Restaurants">{rs.shown.map((r) => <ChatRestaurantCard key={r.id} r={r} />)}</Carousel>}
      {ds.shown.length > 0 && (
        <div className="flex flex-col gap-2">
          {cards.personalized && <span className="inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium text-muted-foreground" data-testid="personalized-chip"><Sparkles className="size-3" aria-hidden />Personalized</span>}
          {stretch && (
            <p className="text-xs text-muted-foreground" data-testid="stretch-note">
              Includes {stretch.count} {stretch.count === 1 ? "pick" : "picks"} a little above your usual{stretch.usualMax != null ? ` (about Rs ${stretch.usualMax})` : ""}.
            </p>
          )}
          {ds.shown.map((d) => <ChatDishCard key={d.id} dish={d} />)}
          {ds.more > 0 && (
            <Button variant="ghost" size="sm" className="self-center text-muted-foreground" onClick={() => setExpanded(true)}><ChevronDown /> Show {ds.more} more</Button>
          )}
          {ds.overflow > 0 && expanded && <p className="text-center text-xs text-muted-foreground">{ds.overflow} more not shown. Ask Genie to narrow it down.</p>}
        </div>
      )}
    </div>
  );
}
