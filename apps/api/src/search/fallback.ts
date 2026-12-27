import type { User } from '../services/auth.js';
import { searchRestaurantsCore as searchRestaurants } from '../services/catalog.js';
import type { HydratedDish } from './hydrate.js';
import type { SearchDishesInput } from './input.js';
import { parseQuery } from './queryText.js';

export interface FallbackResult { items: HydratedDish[]; hidden_unsafe: number; total: number }

/** Existing SQLite substring search (catalog.searchRestaurants), flattened to dishes. No tags, no semantics. */
export function substringSearch(user: User | null, input: SearchDishesInput, q: string | undefined, limit: number): FallbackResult {
  const res = searchRestaurants(user, {
    city: input.city, cuisine: input.cuisine, veg: input.veg, max_price: input.max_price,
    max_eta: input.max_eta, q, spice_min: input.spice_min, spice_max: input.spice_max, limit: 25, dishes_per_restaurant: 10,
  });
  const skip = new Set(input.exclude_dish_ids ?? []);
  const items: HydratedDish[] = [];
  for (const r of res.restaurants) {
    if (input.restaurant_id && r.id !== input.restaurant_id) continue;
    for (const d of r.matching_dishes) {
      if (skip.has(d.id) || (input.min_rating != null && d.rating < input.min_rating)) continue;
      items.push({
        dish: {
          id: d.id, restaurant_id: d.restaurant_id, name: d.name, veg_type: d.veg_type, jain_friendly: d.jain_friendly,
          spice_level: d.spice_level, allergens: d.allergens, price: d.price, prep_minutes: d.prep_minutes, rating: d.rating,
        },
        restaurant: { id: r.id, name: r.name, rating: r.rating, city: r.city, cuisine: r.cuisine, price_band: r.price_band, distance_km: r.distance_km },
        eta_minutes: d.eta_minutes, safe_for_you: d.safe_for_you, blocked_reason: d.blocked_reason, why: q ? ['name match'] : [], stretch: false,
      });
    }
  }
  items.sort((a, b) => b.dish.rating - a.dish.rating || a.eta_minutes - b.eta_minutes);
  return { items: items.slice(0, limit), hidden_unsafe: res.hidden_unsafe_dishes, total: items.length };
}

/** Fallback strategy: the exact free text first; if that finds nothing, the significant terms one by one; then filters only. */
export function fallbackSearch(user: User | null, input: SearchDishesInput, limit: number): FallbackResult & { note: string | null } {
  const text = input.query?.trim();
  if (!text) return { ...substringSearch(user, input, undefined, limit), note: null };
  const parsed = parseQuery(text);
  const attempts = [...new Set([text, parsed.terms.join(' '), ...[...parsed.terms].sort((a, b) => b.length - a.length)])].filter(Boolean);
  let hidden = 0;
  for (const q of attempts) {
    const r = substringSearch(user, input, q, limit);
    hidden = Math.max(hidden, r.hidden_unsafe);
    if (r.items.length) return { ...r, note: q === text ? null : `no exact name match; matched on "${q}"` };
  }
  return { items: [], hidden_unsafe: hidden, total: 0, note: 'no dish names matched the query' };
}
