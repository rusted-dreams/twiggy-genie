"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, CloudRain, Flame, ShieldCheck, Snowflake, Sparkles, Star, Sun, X } from "lucide-react";
import { toast } from "sonner";
import {
  anyFilter, applyPills, featuredDish, filterDishes, filterRestaurants, FILTER_CHIPS, firstName, heroSuggestion, hiddenCount, hitsToDishes,
  isFreeText, NO_FILTERS, safetySummary, toggleFilter, topRatedRestaurants,
  type Dish, type Filters, type Restaurant, type SearchResponse,
} from "@/lib/storefront";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { AgentOrb } from "@/components/AgentOrb";
import { useGenie } from "@/components/GenieProvider";
import Link from "next/link";
import { DishCard } from "./DishCard";
import { RestaurantCard } from "./RestaurantCard";
import { useSearch } from "./SearchContext";

type Discover = { city: string; restaurants: Restaurant[]; dishes: Dish[] };
type Suggestions = { title: string; subtitle: string; meal_period: string; weather: string | null; suggested_prompt: string; dishes: Dish[] };
type InitialUser = { name?: string; city?: string; diet?: string; allergens?: string[] } | null;
const WEATHER_OPTIONS = [
  { key: "", label: "Auto", icon: Sparkles },
  { key: "rainy", label: "Rainy", icon: CloudRain },
  { key: "hot", label: "Hot", icon: Sun },
  { key: "cold", label: "Chilly", icon: Snowflake },
] as const;

export function StoreHome({ initialUser }: { initialUser: InitialUser }) {
  const g = useGenie();
  const user = g.user ?? initialUser;
  const { search: q, setSearch } = useSearch();
  const [data, setData] = useState<Discover | null>(null);
  const [failed, setFailed] = useState(false);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [dq, setDq] = useState(q);
  // Free-text queries ("light lunch", "biriyani", "kuch meetha") use the hybrid search endpoint; chips stay client-side on top.
  const [sem, setSem] = useState<{ q: string; dishes: Dish[]; relaxed: SearchResponse["relaxed"]; notes: string[] } | null>(null);
  const [semBusy, setSemBusy] = useState(false);
  const [weather, setWeather] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);

  useEffect(() => { const t = setTimeout(() => setDq(q), 250); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    let live = true;
    fetch("/api/discover", { cache: "no-store" })
      .then(async (r) => { if (r.status === 401) { window.location.assign("/login"); return null; } if (!r.ok) throw new Error(); return r.json() as Promise<Discover>; })
      .then((d) => { if (live && d) setData(d); })
      .catch(() => { if (live) { setFailed(true); toast.error("Could not load restaurants."); } });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    const qs = new URLSearchParams({ limit: "3", ...(weather ? { weather } : {}) });
    fetch(`/api/suggestions?${qs}`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Suggestions>) : null))
      .then((s) => { if (live && s) setSuggestions(s); })
      .catch(() => {});
    return () => { live = false; };
  }, [weather]);

  const freeText = !!data && isFreeText(dq, data.dishes);
  useEffect(() => {
    if (!freeText) { setSem(null); setSemBusy(false); return; }
    const ctl = new AbortController();
    const query = dq.trim();
    setSemBusy(true);
    fetch(`/api/search/dishes?${new URLSearchParams({ q: query, limit: "24" })}`, { cache: "no-store", signal: ctl.signal })
      .then(async (r) => { if (!r.ok) throw new Error(); return r.json() as Promise<SearchResponse>; })
      .then((r) => { setSem({ q: query, dishes: hitsToDishes(r.dishes), relaxed: r.relaxed ?? [], notes: r.notes ?? [] }); setSemBusy(false); })
      .catch((e) => { if ((e as Error).name !== "AbortError") { setSem(null); setSemBusy(false); } }); // any failure: client-side filtering below
    return () => ctl.abort();
  }, [dq, freeText]);

  const city = data?.city ?? user?.city ?? "your city";
  const searching = dq.trim() !== "";
  const name = firstName(user?.name);

  const view = useMemo(() => {
    if (!data) return null;
    const { restaurants, dishes } = data;
    const byRest = new Map<string, Dish[]>();
    for (const d of dishes) (byRest.get(d.restaurant_id) ?? byRest.set(d.restaurant_id, []).get(d.restaurant_id)!).push(d);
    const openCount = restaurants.filter((r) => r.is_open).length;
    const hidden = hiddenCount(dishes);
    const cards = (rs: Restaurant[]) => rs.map((r) => ({ r, dish: featuredDish(byRest.get(r.id) ?? [], filters) }));
    if (!searching) return { openCount, hidden, top: cards(topRatedRestaurants(filterRestaurants(restaurants, dishes, filters), 24)), results: null };
    const rs = topRatedRestaurants(filterRestaurants(restaurants, dishes, filters, dq), 24);
    if (freeText && sem && sem.q === dq.trim()) return { openCount, hidden, top: null, results: { rs: cards(rs), ds: applyPills(sem.dishes, filters).slice(0, 24), semantic: sem } };
    const ds = filterDishes(dishes, filters, dq).sort((a, b) => Number(b.safe_for_you) - Number(a.safe_for_you) || b.rating - a.rating).slice(0, 24);
    return { openCount, hidden, top: null, results: { rs: cards(rs), ds, semantic: null } };
  }, [data, searching, filters, dq, freeText, sem]);

  const safety = data ? safetySummary(user, view?.hidden ?? 0) : null;
  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-6 px-4 pt-6 pb-28 sm:px-6 lg:px-8 lg:pb-10">
      <section aria-label="Welcome" className="relative overflow-hidden rounded-3xl border border-primary/20 bg-linear-to-br from-orange-100 via-orange-50 to-amber-50 p-6 sm:p-8 lg:px-9 lg:py-10 dark:border-primary/15 dark:from-[oklch(0.3_0.07_45)] dark:via-[oklch(0.2_0.03_45)] dark:to-[oklch(0.16_0.01_50)]">
        <div className="flex flex-col gap-6 xl:flex-row xl:items-center xl:justify-between">
          <div className="max-w-xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-3.5 py-1.5 text-sm font-medium text-primary dark:text-primary" data-testid="live-pill">
              <span className="size-2 rounded-full bg-primary" aria-hidden />
              {view ? `${view.openCount} kitchen${view.openCount === 1 ? "" : "s"} open in ${city}` : `Live kitchens open in ${city}`}
            </span>
            <h1 className="mt-4 text-4xl font-bold tracking-tight whitespace-nowrap lg:text-[42px]">Hungry{name ? `, ${name}` : ""}?</h1>
            <p className="mt-3 max-w-md text-base text-muted-foreground lg:text-[17px]">Discover top kitchens in {city} or tell Genie what you&apos;re craving.</p>
          </div>
          <div className="flex flex-wrap items-center gap-3 xl:flex-nowrap">
            <button type="button" onClick={() => g.askGenie("Find me dinner")}
              className="inline-flex h-12 shrink-0 items-center gap-2.5 rounded-full bg-linear-to-r from-[oklch(0.7_0.18_45)] to-[oklch(0.78_0.15_60)] px-5 text-[15px] font-semibold whitespace-nowrap text-[oklch(0.2_0.03_50)] shadow-lg shadow-primary/25 transition hover:brightness-105 focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:outline-none">
              <AgentOrb state="idle" size="xs" className="shrink-0" label="Genie" />
              Ask Genie: Find me dinner <ArrowRight className="size-5" aria-hidden />
            </button>
            <button type="button" onClick={() => g.askGenie(heroSuggestion(user?.diet))}
              className="inline-flex h-12 items-center rounded-full border bg-background/30 px-5 text-[15px] whitespace-nowrap text-foreground/90 transition hover:border-primary/60 hover:bg-background/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
              &ldquo;{heroSuggestion(user?.diet)}&rdquo;
            </button>
          </div>
        </div>
      </section>

      <div className="flex flex-wrap gap-3" role="group" aria-label="Filters">
        {FILTER_CHIPS.map((c) => (
          <button key={c.key} type="button" aria-pressed={filters[c.key]} onClick={() => setFilters((f) => toggleFilter(f, c.key))}
            className={cn("inline-flex h-10 items-center gap-2.5 rounded-full border px-4 text-sm font-medium transition focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
              filters[c.key] ? "border-primary bg-primary/15 text-primary" : "bg-card/50 text-foreground/90 hover:border-primary/50 hover:bg-accent")}>
            {c.key === "vegOnly" && <span className="size-2.5 rounded-full bg-success" aria-hidden />}
            {c.label}
          </button>
        ))}
        {anyFilter(filters) && <button type="button" onClick={() => setFilters(NO_FILTERS)} className="h-11 rounded-full px-3 text-sm text-muted-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">Clear filters</button>}
      </div>

      {safety && (
        <div role="note" data-testid="safety-banner" className="flex items-center gap-3 rounded-2xl border bg-card/60 px-5 py-3.5 text-[15px]">
          <ShieldCheck className="size-5 shrink-0 text-primary" aria-hidden />
          <p className="min-w-0 flex-1 text-muted-foreground">{safety.title} <span aria-hidden>·</span> <span className="font-semibold text-foreground">{safety.detail}</span>
            {(user?.allergens?.length ?? 0) > 0 && <span className="ml-2 hidden text-xs sm:inline">({user!.allergens!.join(", ")})</span>}</p>
          <Link href="/profile" className="inline-flex h-9 shrink-0 items-center rounded-full border px-4 text-sm font-semibold hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">Manage</Link>
        </div>
      )}

      {failed ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Could not load the menu right now. Refresh to try again.</p>
      ) : !view ? <HomeSkeleton /> : view.results ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <h2 className="min-w-0 truncate text-2xl font-bold tracking-tight">Results for &ldquo;{dq.trim()}&rdquo;</h2>
            <button type="button" onClick={() => setSearch("")} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none" aria-label="Clear search and go back"><X className="size-4" /> Clear</button>
          </div>
          <Section title={`Restaurants (${view.results.rs.length})`} icon={<Star className="size-5" />}>
            {view.results.rs.length ? <Grid>{view.results.rs.map((c) => <RestaurantCard key={c.r.id} {...c} />)}</Grid> : <Empty>No restaurants match.</Empty>}
          </Section>
          <Section title={`Dishes (${view.results.ds.length}${view.results.ds.length === 24 ? "+" : ""})`} icon={<Flame className="size-5" />}
            hint={view.results.semantic ? "Smart search" : semBusy ? "Searching…" : undefined}>
            {view.results.semantic?.relaxed.length ? (
              <p role="note" className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">Nothing matched exactly, so we loosened: {view.results.semantic.relaxed.map((x) => x.filter.replace("_", " ")).join(", ")}.</p>
            ) : null}
            {view.results.ds.length ? <Grid>{view.results.ds.map((d) => <DishCard key={d.id} dish={d} />)}</Grid> : <Empty>{semBusy ? "Searching…" : "No dishes match."}</Empty>}
          </Section>
        </>
      ) : (
        <>
          {suggestions && suggestions.dishes.length > 0 && (
            <section aria-label={suggestions.title} className="space-y-3" data-testid="contextual-suggestions">
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div>
                  <h2 className="flex items-center gap-2 text-[20px] font-bold tracking-tight"><Sparkles className="size-5 text-primary" aria-hidden />{suggestions.title}</h2>
                  <p className="text-xs text-muted-foreground">{suggestions.subtitle}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Weather mood">
                  {WEATHER_OPTIONS.map((w) => {
                    const Icon = w.icon;
                    const active = weather === w.key;
                    return (
                      <button key={w.key || "auto"} type="button" aria-pressed={active} onClick={() => setWeather(w.key)}
                        className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition",
                          active ? "border-primary bg-primary/15 text-primary" : "bg-card/50 text-muted-foreground hover:text-foreground")}>
                        <Icon className="size-3.5" aria-hidden />{w.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <Grid>{suggestions.dishes.map((d) => <DishCard key={d.id} dish={d} />)}</Grid>
            </section>
          )}
          <section aria-label={`Top rated in ${city}`} className="space-y-4">
            <div className="flex items-center justify-between gap-3 pt-2">
              <h2 className="flex items-center gap-3 text-[22px] font-bold tracking-tight"><Star className="size-6 text-primary" aria-hidden />Top rated in {city}</h2>
              <span className="text-sm text-muted-foreground" data-testid="kitchen-count">{view.top!.length} kitchen{view.top!.length === 1 ? "" : "s"}</span>
            </div>
            {view.top!.length ? <Grid>{view.top!.map((c) => <RestaurantCard key={c.r.id} {...c} />)}</Grid> : <Empty>No kitchens match these filters.</Empty>}
          </section>
        </>
      )}
    </div>
  );
}

function Section({ title, hint, icon, children }: { title: string; hint?: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex items-baseline gap-2"><span className="self-center text-primary">{icon}</span><h2 className="text-lg font-bold tracking-tight">{title}</h2>{hint && <span className="text-xs text-muted-foreground">{hint}</span>}</div>
      {children}
    </section>
  );
}
const Grid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 gap-5 min-[620px]:grid-cols-2 min-[1280px]:grid-cols-3">{children}</div>;
export const DishGrid = ({ dishes }: { dishes: Dish[] }) => <Grid>{dishes.map((d) => <DishCard key={d.id} dish={d} />)}</Grid>;
const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-2xl border border-dashed py-8 text-center text-sm text-muted-foreground">{children}</p>;

function HomeSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading restaurants">
      <Skeleton className="h-8 w-64" />
      <Grid>{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-80 rounded-3xl" />)}</Grid>
    </div>
  );
}
