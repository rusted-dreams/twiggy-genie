import { createHash } from 'node:crypto';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { recordAdded } from '../personalization/record.js';
import { parse, type User } from './auth.js';
import { distanceKm, getDish, getRestaurant, type RestaurantRow } from './catalog.js';
import { AppError } from './errors.js';
import { etaMinutes } from './eta.js';
import { assertDishAllowed, assertRestaurantOpen, dishBlock, HIGH_VALUE_THRESHOLD, parseDish, type Dish, type DishRow } from './guardrails.js';

export const MAX_LINE_QTY = 50;
export const orderLimits = {
  max_total: z.number().positive().optional().describe('Hard cap on the whole cart, in INR'),
  max_eta: z.number().positive().optional().describe('Hard delivery deadline in minutes'),
};

export function checkLimits(view: {total: number; eta_minutes: number | null}, p: {max_total?: number; max_eta?: number}) {
  if (p.max_total !== undefined && view.total > p.max_total) {
    throw new AppError('OVER_LIMIT', `Cart total INR ${view.total} exceeds the limit of INR ${p.max_total}. Remove or swap items first.`, { total: view.total, max_total: p.max_total });
  }
  if (p.max_eta !== undefined && (view.eta_minutes == null || view.eta_minutes > p.max_eta)) {
    throw new AppError('OVER_LIMIT', `Delivery ETA exceeds ${p.max_eta} minutes. Choose a faster dish.`, { eta_minutes: view.eta_minutes, max_eta: p.max_eta });
  }
}

export interface CartLine { dish: Dish; qty: number; line_total: number }
/** `missing`: cart rows whose dish was removed from the catalogue by the restaurant. They stay removable but block ordering. */
export interface RawCart { restaurant: RestaurantRow | null; lines: CartLine[]; missing?: string[] }

export function loadCart(user: User): RawCart {
  const db = getDb();
  const c = db.prepare('SELECT restaurant_id FROM carts WHERE user_id = ?').get(user.id) as { restaurant_id: string | null } | undefined;
  if (!c?.restaurant_id) return { restaurant: null, lines: [] };
  const rows = db.prepare(`SELECT d.*, ci.qty AS qty FROM cart_items ci JOIN dishes d ON d.id = ci.dish_id WHERE ci.cart_id = ? ORDER BY d.id`).all(user.id) as (DishRow & { qty: number })[];
  const missing = (db.prepare('SELECT ci.dish_id FROM cart_items ci LEFT JOIN dishes d ON d.id = ci.dish_id WHERE ci.cart_id = ? AND d.id IS NULL ORDER BY ci.dish_id').all(user.id) as { dish_id: string }[]).map((m) => m.dish_id);
  return {
    restaurant: getRestaurant(c.restaurant_id),
    missing,
    lines: rows.map((r) => { const { qty, ...d } = r; const dish = parseDish(d); return { dish, qty, line_total: dish.price * qty }; }),
  };
}

/** Hash of everything a confirmation must stay bound to: restaurant, items, prices, delivery address. */
export function cartHash(user: User, cart: RawCart): string {
  const payload = JSON.stringify({
    r: cart.restaurant?.id, i: cart.lines.map((l) => [l.dish.id, l.qty, l.dish.price, l.dish.name, l.dish.veg_type, l.dish.jain_friendly, l.dish.allergens, l.dish.spice_level, l.dish.prep_minutes]),
    a: [user.address_text, user.lat, user.lng],
  });
  return createHash('sha256').update(payload).digest('hex');
}

export function cartView(user: User) {
  const cart = loadCart(user);
  const subtotal = cart.lines.reduce((s, l) => s + l.line_total, 0);
  const eta = cart.restaurant && cart.lines.length ? etaMinutes(cart.lines.map((l) => l.dish.prep_minutes), distanceKm(user, cart.restaurant)) : null;
  const warnings: string[] = [];
  for (const l of cart.lines) {
    const b = dishBlock(l.dish, user);
    if (b) warnings.push(`${l.dish.name} (${l.dish.id}): ${b.message}`);
  }
  for (const id of cart.missing ?? []) warnings.push(`Dish ${id} is no longer available (DISH_NOT_FOUND). Remove it from your cart.`);
  if (cart.restaurant && !cart.restaurant.is_open) warnings.push(`${cart.restaurant.name} is closed.`);
  return {
    restaurant: cart.restaurant ? { id: cart.restaurant.id, name: cart.restaurant.name, city: cart.restaurant.city, is_open: !!cart.restaurant.is_open } : null,
    items: cart.lines.map((l) => ({ dish_id: l.dish.id, name: l.dish.name, qty: l.qty, unit_price: l.dish.price, line_total: l.line_total, spice_level: l.dish.spice_level, veg_type: l.dish.veg_type, allergens: l.dish.allergens })),
    item_count: cart.lines.reduce((s, l) => s + l.qty, 0),
    subtotal, total: subtotal, currency: 'INR',
    eta_minutes: eta,
    budget: user.budget, over_budget: user.budget != null && subtotal > user.budget,
    requires_high_value_ack: subtotal > HIGH_VALUE_THRESHOLD,
    warnings,
  };
}

export const AddInput = z.object({
  ...orderLimits,
  dish_id: z.string(),
  qty: z.number().int().min(1).max(MAX_LINE_QTY).optional(),
  replace_existing: z.boolean().optional(),
});
export function addToCart(user: User, input: unknown) {
  const p = parse(AddInput, input);
  const qty = p.qty ?? 1;
  const dish = getDish(p.dish_id);
  const restaurant = getRestaurant(dish.restaurant_id);
  assertRestaurantOpen(restaurant);
  assertDishAllowed(dish, user);
  const db = getDb();
  const view = db.transaction(() => {
    const cur = db.prepare('SELECT restaurant_id FROM carts WHERE user_id = ?').get(user.id) as { restaurant_id: string | null } | undefined;
    if (cur?.restaurant_id && cur.restaurant_id !== restaurant.id) {
      if (!p.replace_existing) {
        throw new AppError('CART_CONFLICT', `Your cart has items from ${getRestaurant(cur.restaurant_id).name} (${cur.restaurant_id}). A cart holds one restaurant. Retry with replace_existing=true to start a new cart.`, { cart_restaurant_id: cur.restaurant_id });
      }
      db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(user.id);
    }
    db.prepare('INSERT INTO carts (user_id, restaurant_id) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET restaurant_id = excluded.restaurant_id').run(user.id, restaurant.id);
    const existing = (db.prepare('SELECT qty FROM cart_items WHERE cart_id = ? AND dish_id = ?').get(user.id, dish.id) as { qty: number } | undefined)?.qty ?? 0;
    const total = existing + qty;
    if (total > MAX_LINE_QTY) throw new AppError('VALIDATION_ERROR', `At most ${MAX_LINE_QTY} portions per dish.`);
    db.prepare('INSERT INTO cart_items (cart_id, dish_id, qty) VALUES (?,?,?) ON CONFLICT(cart_id, dish_id) DO UPDATE SET qty = excluded.qty').run(user.id, dish.id, total);
    const updated = cartView(user);
    checkLimits(updated, p);
    return updated;
  })();
  recordAdded(user, { id: dish.id, name: dish.name, price: dish.price });
  return view;
}

export const RemoveInput = z.object({ dish_id: z.string(), qty: z.number().int().min(1).optional() });
export function removeFromCart(user: User, input: unknown) {
  const p = parse(RemoveInput, input);
  const db = getDb();
  db.transaction(() => {
    const row = db.prepare('SELECT qty FROM cart_items WHERE cart_id = ? AND dish_id = ?').get(user.id, p.dish_id) as { qty: number } | undefined;
    if (!row) throw new AppError('DISH_NOT_FOUND', `Dish ${p.dish_id} is not in your cart.`);
    if (p.qty && p.qty < row.qty) db.prepare('UPDATE cart_items SET qty = qty - ? WHERE cart_id = ? AND dish_id = ?').run(p.qty, user.id, p.dish_id);
    else db.prepare('DELETE FROM cart_items WHERE cart_id = ? AND dish_id = ?').run(user.id, p.dish_id);
    const left = db.prepare('SELECT COUNT(*) n FROM cart_items WHERE cart_id = ?').get(user.id) as { n: number };
    if (!left.n) db.prepare('UPDATE carts SET restaurant_id = NULL WHERE user_id = ?').run(user.id);
  })();
  return cartView(user);
}

export function clearCart(user: User): void {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(user.id);
  db.prepare('UPDATE carts SET restaurant_id = NULL WHERE user_id = ?').run(user.id);
}

/** Shared by preview_order and place_order: every guardrail that must hold right now. */
export function validateCartForOrder(user: User, cart: RawCart): asserts cart is RawCart & { restaurant: RestaurantRow } {
  if (cart.missing?.length) throw new AppError('DISH_NOT_FOUND', `Dish ${cart.missing.join(', ')} is no longer available. Remove it from your cart.`, { dish_ids: cart.missing });
  if (!cart.restaurant || !cart.lines.length) throw new AppError('CART_EMPTY', 'Your cart is empty. Add dishes first.');
  assertRestaurantOpen(cart.restaurant);
  for (const l of cart.lines) assertDishAllowed(l.dish, user);
  if (!user.address_text.trim() || user.lat == null || user.lng == null) throw new AppError('ADDRESS_MISSING', 'Set a delivery address in your profile first.');
}
