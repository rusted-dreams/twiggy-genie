import { getDb } from '../db/connection.js';
import type { User } from '../services/auth.js';
import { annotate, distanceKm, type RestaurantRow } from '../services/catalog.js';
import { parseDish, type DishRow } from '../services/guardrails.js';
import type { Scored } from './rank.js';

export interface HydratedDish {
  dish: {
    id: string; restaurant_id: string; name: string; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean;
    spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
  };
  restaurant: { id: string; name: string; rating: number; city: string; cuisine: string; price_band: number; distance_km: number };
  eta_minutes: number;
  safe_for_you: boolean;
  blocked_reason: string | null;
  why: string[];
  /** true only for a labelled personalization pick priced a little above the user's usual (never for a user-stated limit) */
  stretch: boolean;
  stretch_note?: string;
}

export interface HydrateRules {
  city?: string;
  max_price?: number; min_rating?: number; max_eta?: number; veg?: boolean;
  spice_min?: number; spice_max?: number;
}

export interface HydrateResult { entries: { s: Scored; item: HydratedDish }[]; hidden_unsafe: number; dropped_stale: number }

/**
 * The index is a hint, SQLite is the truth. Re-read every candidate, drop anything missing/closed/out of city,
 * re-check the numeric filters against authoritative values, then run the existing guardrail (annotate -> dishBlock).
 * Unsafe dishes are dropped and only counted. Fields are picked explicitly; raw rows never leak.
 */
export function hydrate(user: User | null, picks: Scored[], rules: HydrateRules, why: (s: Scored) => string[]): HydrateResult {
  const db = getDb();
  const dStmt = db.prepare('SELECT * FROM dishes WHERE id = ?');
  const rStmt = db.prepare('SELECT * FROM restaurants WHERE id = ?');
  const entries: { s: Scored; item: HydratedDish }[] = [];
  let hidden = 0;
  let stale = 0;
  for (const s of picks) {
    const raw = dStmt.get(s.dishId) as DishRow | undefined;
    const r = raw ? (rStmt.get(raw.restaurant_id) as RestaurantRow | undefined) : undefined;
    if (!raw || !r || !r.is_open || (rules.city && r.city !== rules.city)) { stale++; continue; }
    const d = parseDish(raw);
    if ((rules.max_price != null && d.price > rules.max_price) || (rules.min_rating != null && d.rating < rules.min_rating)
      || (rules.veg && d.veg_type !== 'veg') || (rules.spice_min != null && d.spice_level < rules.spice_min)
      || (rules.spice_max != null && d.spice_level > rules.spice_max)) { stale++; continue; }
    const km = distanceKm(user, r);
    const a = annotate(d, user, km);
    if (rules.max_eta != null && a.eta_minutes > rules.max_eta) { stale++; continue; }
    if (!a.safe_for_you) { hidden++; continue; }
    entries.push({ s, item: {
      dish: {
        id: d.id, restaurant_id: d.restaurant_id, name: d.name, veg_type: d.veg_type, jain_friendly: d.jain_friendly,
        spice_level: d.spice_level, allergens: d.allergens, price: d.price, prep_minutes: d.prep_minutes, rating: d.rating,
      },
      restaurant: { id: r.id, name: r.name, rating: r.rating, city: r.city, cuisine: r.cuisine, price_band: r.price_band, distance_km: +km.toFixed(2) },
      eta_minutes: a.eta_minutes, safe_for_you: a.safe_for_you, blocked_reason: a.blocked_reason, why: why(s), stretch: false,
    } });
  }
  return { entries, hidden_unsafe: hidden, dropped_stale: stale };
}

/** Past orders (non-cancelled) -> ids used for a small personalisation boost. */
export function orderHistory(user: User | null): { dishes: Set<string>; restaurants: Set<string> } {
  if (!user) return { dishes: new Set(), restaurants: new Set() };
  const db = getDb();
  const rows = db.prepare(`SELECT i.dish_id AS d, o.restaurant_id AS r FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.user_id = ? AND o.status != 'CANCELLED'`).all(user.id) as { d: string; r: string }[];
  return { dishes: new Set(rows.map((x) => x.d)), restaurants: new Set(rows.map((x) => x.r)) };
}
