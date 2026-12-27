import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { cityCentroid, parse, resolveCity, type User } from './auth.js';
import { AppError } from './errors.js';
import { etaMinutes, haversineKm, travelMinutes } from './eta.js';
import { categoryKey } from '../personalization/category.js';
import { recordSearch } from '../personalization/record.js';
import { parseQuery } from '../search/queryText.js';
import { dishBlock, parseDish, type Dish, type DishRow } from './guardrails.js';

export interface RestaurantRow {
  id: string; name: string; city: string; cuisine: string; description_raw: string; description_safe: string;
  injection_flagged: number; lat: number; lng: number; rating: number; open_hours: string; is_open: number; price_band: number;
}

export interface AnnotatedDish extends Dish { safe_for_you: boolean; blocked_reason: string | null; eta_minutes: number }

export function getRestaurant(id: string): RestaurantRow {
  const r = getDb().prepare('SELECT * FROM restaurants WHERE id = ?').get(id) as RestaurantRow | undefined;
  if (!r) throw new AppError('RESTAURANT_NOT_FOUND', `Restaurant ${id} not found.`);
  return r;
}
export function getDish(id: string): Dish {
  const d = getDb().prepare('SELECT * FROM dishes WHERE id = ?').get(id) as DishRow | undefined;
  if (!d) throw new AppError('DISH_NOT_FOUND', `Dish ${id} not found.`);
  return parseDish(d);
}

/** Where deliveries go. Same-city: the user's coordinates. Otherwise the restaurant city's centre. */
export function userPoint(user: User | null, r: RestaurantRow): { lat: number; lng: number } {
  if (user && user.lat != null && user.lng != null && user.city === r.city) return { lat: user.lat, lng: user.lng };
  return cityCentroid(r.city);
}
export function distanceKm(user: User | null, r: RestaurantRow): number {
  const p = userPoint(user, r);
  return haversineKm(r.lat, r.lng, p.lat, p.lng);
}

export function annotate(d: Dish, user: User | null, distKm: number): AnnotatedDish {
  const b = user ? dishBlock(d, user) : null;
  return { ...d, safe_for_you: !b, blocked_reason: b ? b.message : null, eta_minutes: etaMinutes([d.prep_minutes], distKm) };
}

/** Restaurant free text is only ever exposed through this: the sanitized description. */
export function restaurantView(r: RestaurantRow, user: User | null) {
  const km = distanceKm(user, r);
  return {
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating, price_band: r.price_band,
    is_open: !!r.is_open, open_hours: r.open_hours, lat: r.lat, lng: r.lng,
    description: r.description_safe,
    distance_km: +km.toFixed(2), travel_minutes: Math.ceil(travelMinutes(km)),
  };
}

export const SearchInput = z.object({
  city: z.string().optional(),
  cuisine: z.string().optional(),
  veg: z.boolean().optional(),
  max_price: z.number().positive().optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta: z.number().positive().optional(),
  q: z.string().optional(),
  restaurant_name: z.string().optional(),
  spice_min: z.number().int().min(1).max(5).optional(),
  spice_max: z.number().int().min(1).max(5).optional(),
  include_unsafe: z.boolean().optional(),
  include_closed: z.boolean().optional(),
  limit: z.number().int().min(1).max(25).optional(),
  dishes_per_restaurant: z.number().int().min(1).max(10).optional(),
});
export type SearchInput = z.infer<typeof SearchInput>;

function tokens(s: string) { return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); }
function nameScore(query: string, name: string): number {
  const a = new Set(tokens(query)), b = new Set(tokens(name));
  let hit = 0;
  for (const t of a) if (b.has(t)) hit++;
  return hit / Math.max(1, new Set([...a, ...b]).size);
}

function dishMatches(d: Dish, f: SearchInput): boolean {
  if (f.veg && d.veg_type !== 'veg') return false;
  if (f.max_price != null && d.price > f.max_price) return false;
  if (f.spice_max != null && d.spice_level > f.spice_max) return false;
  if (f.spice_min != null && d.spice_level < f.spice_min) return false;
  if (f.q && !tokens(f.q).every((t) => d.name.toLowerCase().includes(t))) return false;
  return true;
}

/** Pure search. `searchRestaurants` (below) adds server-side personalization logging for tool/REST callers. */
export function searchRestaurantsCore(user: User | null, input: unknown) {
  const f = parse(SearchInput, input ?? {});
  const city = f.city ? resolveCity(f.city) : user?.city;
  const where: string[] = [];
  const args: unknown[] = [];
  if (city) { where.push('city = ?'); args.push(city); }
  if (f.cuisine) { where.push('LOWER(cuisine) LIKE ?'); args.push(`%${f.cuisine.toLowerCase()}%`); }
  if (f.min_rating != null) { where.push('rating >= ?'); args.push(f.min_rating); }
  if (!f.include_closed) where.push('is_open = 1');
  if (f.restaurant_name) { where.push('LOWER(name) LIKE ?'); args.push(`%${f.restaurant_name.toLowerCase()}%`); }
  const db = getDb();
  const rows = db.prepare(`SELECT * FROM restaurants ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`).all(...args) as RestaurantRow[];
  const dishStmt = db.prepare('SELECT * FROM dishes WHERE restaurant_id = ?');
  const perR = f.dishes_per_restaurant ?? 5;

  let hidden = 0;
  const results = [];
  for (const r of rows) {
    const km = distanceKm(user, r);
    const matching: AnnotatedDish[] = [];
    for (const raw of dishStmt.all(r.id) as DishRow[]) {
      const d = parseDish(raw);
      if (!dishMatches(d, f)) continue;
      const a = annotate(d, user, km);
      if (f.max_eta != null && a.eta_minutes > f.max_eta) continue;
      if (!a.safe_for_you && !f.include_unsafe) { hidden++; continue; }
      matching.push(a);
    }
    if (!matching.length) continue;
    matching.sort((x, y) => y.rating - x.rating || x.eta_minutes - y.eta_minutes);
    results.push({
      ...restaurantView(r, user),
      eta_minutes: Math.min(...matching.map((m) => m.eta_minutes)),
      matching_dish_count: matching.length,
      matching_dishes: matching.slice(0, perR),
    });
  }
  results.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);
  const limit = f.limit ?? 10;

  let did_you_mean: { id: string; name: string; city: string }[] = [];
  if (f.restaurant_name && !results.length) {
    const all = db.prepare(`SELECT id,name,city FROM restaurants ${city ? 'WHERE city = ?' : ''}`).all(...(city ? [city] : [])) as { id: string; name: string; city: string }[];
    did_you_mean = all.map((x) => ({ x, s: nameScore(f.restaurant_name!, x.name) })).filter((e) => e.s > 0).sort((a, b) => b.s - a.s).slice(0, 3).map((e) => e.x);
  }
  return {
    restaurants: results.slice(0, limit),
    total_matches: results.length,
    hidden_unsafe_dishes: hidden,
    applied_filters: { ...f, city: city ?? null, diet: user?.diet ?? null, allergens: user?.allergens ?? [] },
    did_you_mean,
  };
}

/** Server-side logging of what the user searched (all callers: MCP, REST, agent). Never affects the result. */
export function searchRestaurants(user: User | null, input: unknown) {
  const out = searchRestaurantsCore(user, input);
  if (user) {
    try {
      const f = input as { q?: string; cuisine?: string; max_price?: number; min_rating?: number; veg?: boolean };
      const first = out.restaurants[0]?.matching_dishes[0]?.name;
      recordSearch(user, {
        tool: 'search_restaurants', query_text: f.q ?? null, cuisine: f.cuisine ?? null, stated_max_price: typeof f.max_price === 'number' ? f.max_price : null,
        min_rating: typeof f.min_rating === 'number' ? f.min_rating : null, veg: typeof f.veg === 'boolean' ? f.veg : null, result_count: out.total_matches,
        category_key: categoryKey({ terms: f.q ? parseQuery(f.q).terms : [], cuisine: f.cuisine, topDishName: first }),
      });
    } catch (e) { console.error('[personalization] search_restaurants logging failed:', (e as Error).message); }
  }
  return out;
}

export const MenuInput = z.object({
  restaurant_id: z.string(),
  veg: z.boolean().optional(),
  max_price: z.number().positive().optional(),
  spice_max: z.number().int().min(1).max(5).optional(),
  q: z.string().optional(),
  safe_only: z.boolean().optional(),
});

export function getMenu(user: User | null, input: unknown) {
  const f = parse(MenuInput, input);
  const r = getRestaurant(f.restaurant_id);
  const km = distanceKm(user, r);
  const dishes = (getDb().prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY id').all(r.id) as DishRow[])
    .map(parseDish)
    .filter((d) => dishMatches(d, f as SearchInput))
    .map((d) => annotate(d, user, km))
    .filter((d) => !f.safe_only || d.safe_for_you);
  if (user) {
    try {
      recordSearch(user, {
        tool: 'get_menu', query_text: f.q ?? null, cuisine: r.cuisine, stated_max_price: f.max_price ?? null, veg: f.veg ?? null, result_count: dishes.length,
        category_key: f.q ? categoryKey({ terms: parseQuery(f.q).terms, topDishName: dishes[0]?.name }) : 'any',
      });
    } catch (e) { console.error('[personalization] get_menu logging failed:', (e as Error).message); }
  }
  return { restaurant: restaurantView(r, user), dishes };
}

/**
 * Read-only storefront payload for the user's city: every restaurant (open and closed, with min ETA) and every dish,
 * each dish annotated with safe_for_you/blocked_reason for this user. Sections (top rated, under Rs 200, ...) are derived by callers.
 */
export function discover(user: User) {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM restaurants WHERE city = ? ORDER BY rating DESC, id').all(user.city) as RestaurantRow[];
  const dishStmt = db.prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY id');
  const restaurants = [];
  const dishes = [];
  for (const r of rows) {
    const km = distanceKm(user, r);
    const list = (dishStmt.all(r.id) as DishRow[]).map((raw) => annotate(parseDish(raw), user, km));
    restaurants.push({
      ...restaurantView(r, user),
      eta_minutes: list.length ? Math.min(...list.map((d) => d.eta_minutes)) : null,
      dish_count: list.length,
      min_price: list.length ? Math.min(...list.map((d) => d.price)) : null,
      has_veg: list.some((d) => d.veg_type === 'veg'),
    });
    for (const d of list) dishes.push({ ...d, restaurant_name: r.name, restaurant_cuisine: r.cuisine, restaurant_open: !!r.is_open });
  }
  return { city: user.city, restaurants, dishes };
}
