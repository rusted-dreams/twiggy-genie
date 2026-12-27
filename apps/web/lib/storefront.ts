/* Pure storefront logic (no React, no fetch): festive rule, filters, sections, reorder message, chat empty-state priority. */

export type Dish = {
  id: string; restaurant_id: string; name: string; veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
  safe_for_you: boolean; blocked_reason: string | null; eta_minutes: number;
  restaurant_name?: string; restaurant_cuisine?: string; restaurant_open?: boolean;
  /** personalization: priced a little above the user's usual (labelled; never a budget fit) */
  stretch?: boolean; stretch_note?: string;
};
export type Restaurant = {
  id: string; name: string; city: string; cuisine: string; rating: number; price_band: number; is_open: boolean;
  open_hours: string; description: string; eta_minutes: number | null; dish_count?: number; min_price?: number | null; has_veg?: boolean;
  distance_km?: number; travel_minutes?: number;
};

/**
 * FESTIVE RULE (late December): a dish is "festive" when its base name (variant suffix like "(Large)" stripped) contains
 * a biryani or a sweet/dessert keyword, or when it is sold by a Desserts-cuisine restaurant. Purely name/cuisine based
 * because the catalog has no category or tag field.
 */
export const FESTIVE_KEYWORDS = ["biryani", "gulab jamun", "rasmalai", "chikki", "brownie", "custard", "halwa", "kheer", "jalebi", "ladoo", "barfi", "payasam", "cake"];
export const baseName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, "").trim();
export function isFestive(d: Pick<Dish, "name" | "restaurant_cuisine">): boolean {
  const n = baseName(d.name).toLowerCase();
  return FESTIVE_KEYWORDS.some((k) => n.includes(k)) || (d.restaurant_cuisine ?? "").toLowerCase() === "desserts";
}

export type Filters = { vegOnly: boolean; rating4: boolean; under200: boolean; under300: boolean; fast: boolean; openNow: boolean };
export const NO_FILTERS: Filters = { vegOnly: false, rating4: false, under200: false, under300: false, fast: false, openNow: false };
export const FAST_ETA = 30;
/** The `rating4` chip is labelled "Rating 4.3+". */
export const RATING_MIN = 4.3;

export function filterDishes(dishes: Dish[], f: Filters, q = ""): Dish[] {
  const needle = q.trim().toLowerCase();
  return dishes.filter((d) =>
    (!f.vegOnly || d.veg_type === "veg") && (!f.rating4 || d.rating >= RATING_MIN) &&
    (!f.under200 || d.price <= 200) && (!f.under300 || d.price <= 300) &&
    (!f.fast || d.eta_minutes < FAST_ETA) && (!f.openNow || d.restaurant_open !== false) &&
    (!needle || d.name.toLowerCase().includes(needle) || (d.restaurant_name ?? "").toLowerCase().includes(needle) || (d.restaurant_cuisine ?? "").toLowerCase().includes(needle)));
}

/** Restaurant-level filters. Price pills keep restaurants that have at least one dish within the cap. */
export function filterRestaurants(rs: Restaurant[], dishes: Dish[], f: Filters, q = ""): Restaurant[] {
  const needle = q.trim().toLowerCase();
  const cheapest = new Map<string, number>();
  for (const d of dishes) cheapest.set(d.restaurant_id, Math.min(cheapest.get(d.restaurant_id) ?? Infinity, d.price));
  const dishHit = needle ? new Set(dishes.filter((d) => d.name.toLowerCase().includes(needle)).map((d) => d.restaurant_id)) : null;
  return rs.filter((r) =>
    (!f.vegOnly || r.has_veg !== false) && (!f.rating4 || r.rating >= RATING_MIN) && (!f.openNow || r.is_open) &&
    (!f.fast || (r.eta_minutes ?? 999) < FAST_ETA) &&
    (!f.under200 || (cheapest.get(r.id) ?? Infinity) <= 200) && (!f.under300 || (cheapest.get(r.id) ?? Infinity) <= 300) &&
    (!needle || r.name.toLowerCase().includes(needle) || r.cuisine.toLowerCase().includes(needle) || dishHit!.has(r.id)));
}

/**
 * Free text = a craving or description ("light lunch", "something sweet", "biriyani") rather than a name fragment the
 * client-side filter handles well. Rule: 3+ characters AND (two or more words OR no dish/restaurant/cuisine name contains it).
 */
export function isFreeText(q: string, dishes: Pick<Dish, "name" | "restaurant_name" | "restaurant_cuisine">[]): boolean {
  const needle = q.trim().toLowerCase();
  if (needle.length < 3) return false;
  if (needle.split(/\s+/).length >= 2) return true;
  return !dishes.some((d) => d.name.toLowerCase().includes(needle) || (d.restaurant_name ?? "").toLowerCase().includes(needle) || (d.restaurant_cuisine ?? "").toLowerCase().includes(needle));
}

export type SearchHit = {
  dish: Omit<Dish, "safe_for_you" | "blocked_reason" | "eta_minutes" | "restaurant_name" | "restaurant_cuisine" | "restaurant_open">;
  restaurant: { id: string; name: string; cuisine: string };
  eta_minutes: number; safe_for_you: boolean; blocked_reason: string | null; why: string[]; stretch?: boolean; stretch_note?: string;
};
export type SearchResponse = { dishes: SearchHit[]; relaxed: { filter: string; from: unknown; to: unknown }[]; notes: string[]; source: string };

/** Maps /api/search/dishes hits onto the storefront Dish shape so DishCard renders them (the API only returns open restaurants). */
export const hitsToDishes = (hits: SearchHit[]): Dish[] => hits.map((h) => ({
  ...h.dish, stretch: h.stretch === true || undefined, stretch_note: h.stretch ? h.stretch_note : undefined, eta_minutes: h.eta_minutes, safe_for_you: h.safe_for_you, blocked_reason: h.blocked_reason,
  restaurant_name: h.restaurant.name, restaurant_cuisine: h.restaurant.cuisine, restaurant_open: true,
}));

/** Pills applied on top of semantic results (same rules as filterDishes, without the text match). */
export const applyPills = (dishes: Dish[], f: Filters): Dish[] => filterDishes(dishes, f, "");

const byRating = (a: Dish, b: Dish) => b.rating - a.rating || a.price - b.price || a.id.localeCompare(b.id);
/** Orderable dishes only (safe for the user, restaurant open), best first. Blocked dishes are surfaced on restaurant pages with their reason. */
export const orderable = (ds: Dish[]) => ds.filter((d) => d.safe_for_you && d.restaurant_open !== false);
export const topRatedDishes = (ds: Dish[], n = 8) => orderable(ds).sort(byRating).slice(0, n);
export const dishesUnder = (ds: Dish[], cap: number, n = 8) => orderable(ds).filter((d) => d.price <= cap).sort(byRating).slice(0, n);
export const festiveDishes = (ds: Dish[], n = 8) => orderable(ds).filter(isFestive).sort(byRating).slice(0, n);
export const topRatedRestaurants = (rs: Restaurant[], n = 12) => [...rs].sort((a, b) => Number(b.is_open) - Number(a.is_open) || b.rating - a.rating || (a.eta_minutes ?? 999) - (b.eta_minutes ?? 999)).slice(0, n);
export const hiddenCount = (ds: Dish[]) => ds.filter((d) => !d.safe_for_you).length;

export const priceBand = (b: number) => "₹".repeat(Math.min(4, Math.max(1, Math.round(b))));

/* ---- Chat window: reorder + empty-state priority ---- */

export type OrderLike = {
  id?: string; status?: string; total?: number; restaurant?: { id?: string; name?: string } | null;
  items?: { name: string; qty: number }[];
};
export type CartLike = { items?: { name: string; qty: number }[]; item_count?: number; restaurant?: { name?: string } | null } | null;

export const lastOrder = (orders: OrderLike[] | null | undefined): OrderLike | null =>
  (orders ?? []).find((o) => o && o.status !== "CANCELLED" && (o.items?.length ?? 0) > 0) ?? null;

/** Distinct (by restaurant + items) recent past orders, newest first. */
export function recentDistinctOrders(orders: OrderLike[] | null | undefined, n = 3): OrderLike[] {
  const seen = new Set<string>(); const out: OrderLike[] = [];
  for (const o of orders ?? []) {
    if (!o || o.status === "CANCELLED" || !o.items?.length) continue;
    const key = `${o.restaurant?.name}|${o.items.map((i) => `${i.qty}x${i.name}`).sort().join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key); out.push(o);
    if (out.length >= n) break;
  }
  return out;
}

export const itemsText = (items: { name: string; qty: number }[]) => items.map((i) => `${i.qty}x ${i.name}`).join(", ");

/** Natural-language message sent to the agent. It never places anything: the agent must search, add and preview first. */
export function buildReorderMessage(o: OrderLike): string {
  const from = o.restaurant?.name ? ` from ${o.restaurant.name}` : "";
  return `Order my usual again: ${itemsText(o.items ?? [])}${from}`;
}

export type EmptyStateKind = "reorder" | "cart" | "discover";
/** Priority: (1) last ordered items if any past order, (2) else a non-empty cart, (3) else discovery seeds. */
export function pickEmptyState(orders: OrderLike[] | null | undefined, cart: CartLike): EmptyStateKind {
  if (lastOrder(orders)) return "reorder";
  if ((cart?.items?.length ?? 0) > 0) return "cart";
  return "discover";
}

export const DISCOVERY_SEEDS: { label: string; message: string; emoji: string }[] = [
  { label: "Under Rs 200", message: "Show me the best dishes under 200 rupees", emoji: "🍛" },
  { label: "Under Rs 300", message: "Show me the best dishes under 300 rupees", emoji: "🍜" },
  { label: "Festive favourites", message: "Show me festive favourites: biryani and sweets like gulab jamun and rasmalai", emoji: "🎉" },
  { label: "Top rated", message: "Show me the top rated restaurants and dishes near me", emoji: "⭐" },
];

export const REVIEW_ORDER_MESSAGE = "Preview my order so I can review and confirm it.";


/* ---- Storefront redesign: chips, featured dish, header helpers ---- */

/** Filter chips shown on the home page (no "Offers" and no promo badges: the data has neither offers nor discounts). */
export const FILTER_CHIPS: { key: keyof Filters; label: string }[] = [
  { key: "vegOnly", label: "Veg only" }, { key: "rating4", label: "Rating 4.3+" }, { key: "under200", label: "Under Rs 200" },
  { key: "under300", label: "Under Rs 300" }, { key: "fast", label: "Under 30 min" },
];

/** Toggles one chip. The two price caps are mutually exclusive (turning one on turns the other off). Pure. */
export function toggleFilter(f: Filters, k: keyof Filters): Filters {
  const n = { ...f, [k]: !f[k] };
  if (k === "under200" && n.under200) n.under300 = false;
  if (k === "under300" && n.under300) n.under200 = false;
  return n;
}
export const anyFilter = (f: Filters) => Object.values(f).some(Boolean);

/** Up to two initials from a display name ("Asha Rao" -> "AR"); "?" when there is no name. */
export function initials(name?: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  const first = Array.from(parts[0])[0] ?? "";
  const last = parts.length > 1 ? Array.from(parts[parts.length - 1])[0] ?? "" : "";
  return (first + last).toUpperCase() || "?";
}
export const firstName = (name?: string | null) => (name ?? "").trim().split(/\s+/)[0] ?? "";

/**
 * The dish shown on a restaurant card: best rated orderable dish (safe for the user, restaurant open) that also respects the
 * active chips (veg, price cap, rating). Ties: cheaper first, then id. Unsafe dishes are never chosen. Null when nothing qualifies.
 */
export function featuredDish(dishes: Dish[], f: Filters = NO_FILTERS): Dish | null {
  const ok = filterDishes(orderable(dishes), { ...f, fast: false }, "");
  return ok.sort(byRating)[0] ?? null;
}

/** How the "Allergen filter on" banner reads. Null when the user has no allergens and no diet restriction. */
export function safetySummary(user: { allergens?: string[] | null; diet?: string | null } | null | undefined, hidden: number | null):
  { title: string; detail: string } | null {
  const allergens = (user?.allergens ?? []).filter(Boolean);
  const diet = user?.diet && !/^(none|any|no)$/i.test(user.diet) ? user.diet : null;
  if (!allergens.length && !diet) return null;
  const what = [allergens.length ? `allergens: ${allergens.join(", ")}` : "", diet ? `diet: ${diet}` : ""].filter(Boolean).join(" · ");
  const title = allergens.length ? "Allergen filter on" : "Diet filter on";
  return { title, detail: hidden != null ? `${hidden} dish${hidden === 1 ? "" : "es"} hidden` : what };
}

export const heroSuggestion = (diet?: string | null) => (diet && /^veg/i.test(diet) ? "High-protein veg under Rs 250" : "High-protein dinner under Rs 250");

export type CuisineArtKind = "biryani" | "dosa" | "curry" | "chaat" | "noodles" | "dessert" | "plate";
/** Maps a restaurant to one of the inline illustrations (cuisine first, then name keywords). */
export function cuisineArt(r: Pick<Restaurant, "cuisine" | "name">): CuisineArtKind {
  const n = r.name.toLowerCase(); const c = r.cuisine.toLowerCase();
  if (n.includes("biryani")) return "biryani";
  if (n.includes("dosa") || c.includes("south")) return "dosa";
  if (c.includes("north")) return "curry";
  if (c.includes("street")) return "chaat";
  if (c.includes("chinese")) return "noodles";
  if (c.includes("dessert")) return "dessert";
  return "plate";
}
