/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Pure logic for the product cards shown in chat. Card data comes ONLY from the structured output of the tool calls
 * (search_dishes, get_menu, search_restaurants), never from the model's text, so the model cannot add, hide or alter a card.
 * Every field is validated and coerced; entries that do not look like a real dish/restaurant are dropped.
 */
import type { Dish, Restaurant } from "./storefront";

export type CardDish = Dish & { why?: string[]; restaurant_rating?: number };
export type CardRestaurant = Restaurant;
export type CardData = { dishes: CardDish[]; restaurants: CardRestaurant[]; hiddenUnsafe: number; /** a search_dishes result was shaped by learned price habits */ personalized?: boolean; /** learned usual maximum (INR) from the search_dishes result, used for the stretch explanation line */ preferredMax?: number };
export type ToolResultLike = { name: string; data: Record<string, unknown> | null; isError?: boolean; state?: string };

export const CARD_TOOLS = new Set(["search_dishes", "get_menu", "search_restaurants"]);
/** Cards shown before "Show more", and the hard cap per group. */
export const INITIAL_CARDS = 4;
export const MAX_CARDS = 8;

/** "Rasmalai (Large)" -> { base: "Rasmalai", variant: "Large" }. Only a trailing parenthesised suffix counts. */
export function parseVariant(name: string): { base: string; variant: string | null } {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(name.trim());
  if (!m || !m[1].trim() || !m[2].trim()) return { base: name.trim(), variant: null };
  return { base: m[1].trim(), variant: m[2].trim() };
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const VEG = new Set(["veg", "egg", "nonveg"]);

type RestCtx = { id?: string; name?: string; cuisine?: string; rating?: number; open?: boolean };

/** Validate one dish record (a plain Dish, or the dish part of a search hit). Returns null when it is not a usable dish. */
export function normalizeDish(raw: any, ctx: RestCtx, extra: { eta?: unknown; safe?: unknown; blocked?: unknown; why?: unknown; stretch?: unknown; stretchNote?: unknown } = {}): CardDish | null {
  if (!raw || typeof raw !== "object") return null;
  const id = str(raw.id), name = str(raw.name), price = num(raw.price);
  const restaurantId = str(raw.restaurant_id) ?? ctx.id ?? null;
  if (!id || !name || price == null || !restaurantId || !VEG.has(raw.veg_type)) return null;
  const prep = num(raw.prep_minutes) ?? 0;
  const safe = (extra.safe ?? raw.safe_for_you) !== false;
  return {
    id, restaurant_id: restaurantId, name, price, veg_type: raw.veg_type,
    jain_friendly: raw.jain_friendly === true,
    spice_level: Math.min(5, Math.max(0, Math.round(num(raw.spice_level) ?? 0))),
    allergens: Array.isArray(raw.allergens) ? raw.allergens.filter((a: unknown): a is string => typeof a === "string") : [],
    prep_minutes: prep, rating: num(raw.rating) ?? 0,
    safe_for_you: safe,
    blocked_reason: safe ? null : (str(extra.blocked ?? raw.blocked_reason) ?? "Not available for you."),
    eta_minutes: num(extra.eta ?? raw.eta_minutes) ?? prep,
    restaurant_name: ctx.name, restaurant_cuisine: ctx.cuisine, restaurant_open: ctx.open,
    restaurant_rating: ctx.rating,
    // only a real boolean true from the tool output makes a stretch card; the note is shown only with it
    ...(extra.stretch === true ? { stretch: true, stretch_note: str(extra.stretchNote) ?? undefined } : {}),
    why: Array.isArray(extra.why) ? (extra.why as unknown[]).filter((w): w is string => typeof w === "string").slice(0, 6) : undefined,
  };
}

export function normalizeRestaurant(raw: any): CardRestaurant | null {
  if (!raw || typeof raw !== "object") return null;
  const id = str(raw.id), name = str(raw.name);
  if (!id || !name) return null;
  return {
    id, name, city: str(raw.city) ?? "", cuisine: str(raw.cuisine) ?? "", rating: num(raw.rating) ?? 0,
    price_band: num(raw.price_band) ?? 2, is_open: raw.is_open !== false,
    open_hours: str(raw.open_hours) ?? "", description: str(raw.description) ?? "",
    eta_minutes: num(raw.eta_minutes), distance_km: num(raw.distance_km) ?? undefined, travel_minutes: num(raw.travel_minutes) ?? undefined,
  };
}

/** Safe dishes first (best rated first within the same source order is preserved by a stable sort on safety only). */
const safeFirst = (ds: CardDish[]) => [...ds].sort((a, b) => Number(b.safe_for_you) - Number(a.safe_for_you));

/**
 * Web-layer only (the API order is untouched): the API appends stretch picks last, which would hide them behind "Show more".
 * Any safe stretch dish outside the first INITIAL_CARDS is moved to the end of the visible window; everything else keeps its
 * relative order, so dedupe and unsafe-last behaviour are unaffected (unsafe dishes are never surfaced).
 */
export function surfaceStretch<T extends { stretch?: boolean; safe_for_you?: boolean }>(ds: T[]): T[] {
  const hiddenIdx = new Set<number>();
  ds.forEach((d, i) => { if (d.stretch === true && d.safe_for_you !== false && i >= INITIAL_CARDS) hiddenIdx.add(i); });
  if (!hiddenIdx.size) return ds;
  const moved = ds.filter((_, i) => hiddenIdx.has(i));
  const rest = ds.filter((_, i) => !hiddenIdx.has(i));
  const at = Math.max(0, INITIAL_CARDS - moved.length);
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
}

/** The deterministic explanation shown with the cards: how many visible stretch picks, and the usual maximum when known. */
export function stretchSummary(cards: Pick<CardData, "dishes" | "preferredMax">): { count: number; usualMax: number | null } | null {
  const picks = cards.dishes.slice(0, MAX_CARDS).filter((d) => d.stretch === true && d.safe_for_you);
  if (!picks.length) return null;
  const fromNote = picks.map((d) => /about Rs (\d+)/.exec(d.stretch_note ?? "")?.[1]).find(Boolean);
  const usualMax = cards.preferredMax ?? (fromNote ? Number(fromNote) : null);
  return { count: picks.length, usualMax };
}

/** Cards from ONE tool result. Failed or still-running calls yield nothing. */
export function cardsFromResult(v: ToolResultLike): CardData {
  const out: CardData = { dishes: [], restaurants: [], hiddenUnsafe: 0 };
  const d: any = v.data;
  if (v.isError || !d || typeof d !== "object" || !CARD_TOOLS.has(v.name)) return out;
  if (v.name === "search_dishes" && Array.isArray(d.dishes)) {
    for (const h of d.dishes) {
      const r = h?.restaurant ?? {};
      const dish = normalizeDish(h?.dish, { id: str(r.id) ?? undefined, name: str(r.name) ?? undefined, cuisine: str(r.cuisine) ?? undefined, rating: num(r.rating) ?? undefined, open: true },
        { eta: h?.eta_minutes, safe: h?.safe_for_you, blocked: h?.blocked_reason, why: h?.why, stretch: h?.stretch, stretchNote: h?.stretch_note });
      if (dish) out.dishes.push(dish);
    }
    if (d.personalized?.applied === true) { out.personalized = true; const pm = num(d.personalized.preferred_max); if (pm != null) out.preferredMax = pm; }
    out.hiddenUnsafe = num(d.hidden_unsafe_count) ?? 0;
  } else if (v.name === "get_menu" && Array.isArray(d.dishes)) {
    const r = normalizeRestaurant(d.restaurant);
    const ctx = { id: r?.id, name: r?.name, cuisine: r?.cuisine, rating: r?.rating, open: r?.is_open };
    for (const x of d.dishes) { const dish = normalizeDish(x, ctx); if (dish) out.dishes.push(dish); }
    out.dishes = safeFirst(out.dishes);
    if (r) out.restaurants.push(r);
  } else if (v.name === "search_restaurants" && Array.isArray(d.restaurants)) {
    for (const x of d.restaurants) {
      const r = normalizeRestaurant(x);
      if (!r) continue;
      out.restaurants.push(r);
      if (d.restaurants.length > 2) continue; // a broad listing shows restaurants only; a named lookup also shows its top dishes
      for (const m of Array.isArray(x.matching_dishes) ? x.matching_dishes : []) {
        const dish = normalizeDish(m, { id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, open: r.is_open });
        if (dish) out.dishes.push(dish);
      }
    }
    out.hiddenUnsafe = num(d.hidden_unsafe_dishes) ?? 0;
  }
  return out;
}

/**
 * Cards for a run of tool calls in one assistant message. Dishes are de-duplicated by id (first occurrence wins, which
 * keeps the search ranking), unsafe dishes sink to the end, and `seen` carries ids already shown earlier in the message.
 * When a get_menu result is present only its restaurant is listed alongside, so a menu does not also spawn a restaurant carousel.
 */
export function extractCards(views: ToolResultLike[], seen: { dishes?: Set<string>; restaurants?: Set<string> } = {}): CardData {
  const seenD = seen.dishes ?? new Set<string>(), seenR = seen.restaurants ?? new Set<string>();
  const out: CardData = { dishes: [], restaurants: [], hiddenUnsafe: 0 };
  let menuOnly = false;
  for (const v of views) {
    const c = cardsFromResult(v);
    out.hiddenUnsafe += c.hiddenUnsafe;
    if (c.personalized) out.personalized = true;
    if (c.preferredMax != null) out.preferredMax = c.preferredMax;
    for (const d of c.dishes) if (!seenD.has(d.id)) { seenD.add(d.id); out.dishes.push(d); }
    if (v.name === "get_menu" && c.dishes.length) { menuOnly = true; continue; }
    for (const r of c.restaurants) if (!seenR.has(r.id)) { seenR.add(r.id); out.restaurants.push(r); }
  }
  // A restaurant card next to its own dish cards adds little when the dishes name the restaurant; keep it only when no dish shows it.
  if (menuOnly) out.restaurants = [];
  out.dishes = surfaceStretch(safeFirst(out.dishes));
  return out;
}

/** Slice for display: up to MAX_CARDS total, INITIAL_CARDS until expanded. `more` is how many are hidden behind the button. */
export function visibleCards<T>(items: T[], expanded: boolean): { shown: T[]; more: number; overflow: number } {
  const capped = items.slice(0, MAX_CARDS);
  const shown = expanded ? capped : capped.slice(0, INITIAL_CARDS);
  return { shown, more: capped.length - shown.length, overflow: Math.max(0, items.length - MAX_CARDS) };
}
