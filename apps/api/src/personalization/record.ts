import { getDb } from '../db/connection.js';
import type { User } from '../services/auth.js';
import { dishFamily } from './category.js';
import { KIND_WEIGHT, userEnabled, type ObsKind } from './profile.js';

/** Logging must never break a request: every exported function swallows its own errors. */
function safe(label: string, fn: () => void): void {
  try { fn(); } catch (e) { console.error(`[personalization] ${label} failed:`, (e as Error).message); }
}

const DAY = 86_400_000;

export interface SearchEventArgs {
  tool: 'search_dishes' | 'search_restaurants' | 'get_menu';
  query_text?: string | null; category_key?: string | null; cuisine?: string | null;
  stated_max_price?: number | null; min_rating?: number | null; veg?: boolean | null; result_count?: number | null;
}

export function recordObservation(userId: string, category: string, price: number, kind: ObsKind, sourceRef?: string | null, now = Date.now()): void {
  getDb().prepare('INSERT INTO price_observations (user_id, category_key, price, kind, weight, source_ref, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(userId, category, price, kind, KIND_WEIGHT[kind], sourceRef ?? null, now);
}

/** Search event plus, when the user stated a price limit and the category is known, a stated_limit observation. */
export function recordSearch(user: User, e: SearchEventArgs): void {
  safe('recordSearch', () => {
    if (!userEnabled(user.id)) return;
    const now = Date.now();
    getDb().prepare('INSERT INTO search_events (user_id, created_at, tool, query_text, category_key, cuisine, stated_max_price, min_rating, veg, result_count) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(user.id, now, e.tool, e.query_text ?? null, e.category_key ?? null, e.cuisine ?? null, e.stated_max_price ?? null, e.min_rating ?? null,
        e.veg == null ? null : e.veg ? 1 : 0, e.result_count ?? null);
    if (e.stated_max_price != null && e.category_key && e.category_key !== 'any') recordObservation(user.id, e.category_key, e.stated_max_price, 'stated_limit', e.tool, now);
  });
}

export function recordStretchShown(user: User, items: { dish_id: string; category: string; price: number; preferred_max: number }[]): void {
  safe('recordStretchShown', () => {
    if (!items.length) return;
    const ins = getDb().prepare('INSERT INTO stretch_impressions (user_id, dish_id, category_key, price, preferred_max, shown_at) VALUES (?,?,?,?,?,?)');
    const now = Date.now();
    for (const i of items) ins.run(user.id, i.dish_id, i.category, i.price, i.preferred_max, now);
  });
}

/** add_to_cart: a weak 'added' observation, and mark a recently shown stretch pick as accepted. */
export function recordAdded(user: User, dish: { id: string; name: string; price: number }, now = Date.now()): void {
  safe('recordAdded', () => {
    if (!userEnabled(user.id)) return;
    recordObservation(user.id, dishFamily(dish.name), dish.price, 'added', dish.id, now);
    getDb().prepare('UPDATE stretch_impressions SET added_at = ? WHERE user_id = ? AND dish_id = ? AND added_at IS NULL AND shown_at >= ?')
      .run(now, user.id, dish.id, now - DAY);
  });
}

/** placeOrder: one 'ordered' observation per line (unit price), and mark stretch impressions as ordered. */
export function recordOrdered(user: User, orderId: string, now = Date.now()): void {
  safe('recordOrdered', () => {
    if (!userEnabled(user.id)) return;
    const db = getDb();
    const items = db.prepare('SELECT dish_id, name, price FROM order_items WHERE order_id = ?').all(orderId) as { dish_id: string; name: string; price: number }[];
    for (const i of items) {
      recordObservation(user.id, dishFamily(i.name), i.price, 'ordered', orderId, now);
      db.prepare('UPDATE stretch_impressions SET ordered_at = ? WHERE user_id = ? AND dish_id = ? AND ordered_at IS NULL AND shown_at >= ?')
        .run(now, user.id, i.dish_id, now - 7 * DAY);
    }
  });
}

/** Forget everything learned about this user. The on/off preference itself is kept. */
export function forgetUser(userId: string): { observations: number; searches: number; impressions: number } {
  const db = getDb();
  return db.transaction(() => ({
    observations: db.prepare('DELETE FROM price_observations WHERE user_id = ?').run(userId).changes,
    searches: db.prepare('DELETE FROM search_events WHERE user_id = ?').run(userId).changes,
    impressions: db.prepare('DELETE FROM stretch_impressions WHERE user_id = ?').run(userId).changes,
  }))();
}
