import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { recordOrdered } from '../personalization/record.js';
import { parse, type User } from './auth.js';
import { publishOrderEvent } from './bus.js';
import { distanceKm } from './catalog.js';
import { cartHash, cartView, clearCart, loadCart, validateCartForOrder } from './cart.js';
import { AppError } from './errors.js';
import { etaMinutes } from './eta.js';
import { HIGH_VALUE_THRESHOLD } from './guardrails.js';

export const CONFIRMATION_TTL_MS = () => Number(process.env.CONFIRMATION_TTL_MS ?? 5 * 60_000);
export const STATUSES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export type OrderStatus = (typeof STATUSES)[number] | 'CANCELLED';

interface OrderRow { id: string; user_id: string; restaurant_id: string; status: OrderStatus; total: number; address_text: string; lat: number | null; lng: number | null; eta_minutes: number; created_at: number }

export const PreviewInput = z.object({ max_total: z.number().positive().optional() }).default({});

/** max_total is the spending cap the user stated in this conversation (e.g. "under 350"). Enforced here, in code. */
export function previewOrder(user: User, input: unknown = {}) {
  const p = parse(PreviewInput, input);
  const cart = loadCart(user);
  validateCartForOrder(user, cart);
  const view = cartView(user);
  if (p.max_total !== undefined && view.total > p.max_total) {
    throw new AppError('OVER_LIMIT', `Cart total INR ${view.total} is above the user's stated limit of INR ${p.max_total}. Remove or swap items to get under it, or tell the user it cannot be met.`, { total: view.total, max_total: p.max_total });
  }
  const id = `cnf_${randomBytes(12).toString('hex')}`;
  const expires = Date.now() + CONFIRMATION_TTL_MS();
  const requires = view.total > HIGH_VALUE_THRESHOLD;
  getDb().prepare('INSERT INTO confirmations (id,user_id,cart_hash,total,requires_high_value_ack,expires_at) VALUES (?,?,?,?,?,?)')
    .run(id, user.id, cartHash(user, cart), view.total, requires ? 1 : 0, expires);
  return {
    confirmation_id: id,
    expires_at: new Date(expires).toISOString(),
    expires_in_seconds: Math.round((expires - Date.now()) / 1000),
    restaurant: view.restaurant!,
    items: view.items,
    total: view.total, currency: 'INR' as const,
    eta_minutes: view.eta_minutes!,
    delivery_address: user.address_text,
    budget: user.budget, over_budget: view.over_budget,
    requires_high_value_ack: requires,
    high_value_threshold: HIGH_VALUE_THRESHOLD,
    next_step: requires
      ? 'Show this summary to the user. Total exceeds INR 2000: get explicit confirmation, then call place_order with confirmation_id and acknowledge_high_value=true.'
      : 'Show this summary to the user and wait for an explicit yes, then call place_order with confirmation_id.',
  };
}

export const PlaceInput = z.object({ confirmation_id: z.string(), acknowledge_high_value: z.boolean().optional() });

export function placeOrder(user: User, input: unknown) {
  const p = parse(PlaceInput, input);
  const db = getDb();
  const orderId = db.transaction(() => {
    const c = db.prepare('SELECT * FROM confirmations WHERE id = ? AND user_id = ?').get(p.confirmation_id, user.id) as
      { id: string; cart_hash: string; total: number; requires_high_value_ack: number; expires_at: number; used_at: number | null } | undefined;
    // Foreign ids look exactly like missing ones.
    if (!c) throw new AppError('CONFIRMATION_NOT_FOUND', 'Unknown confirmation_id. Call preview_order first and use the id it returns.');
    if (c.used_at) throw new AppError('CONFIRMATION_USED', 'This confirmation was already used. Call preview_order again for a new order.');
    if (c.expires_at <= Date.now()) throw new AppError('CONFIRMATION_EXPIRED', 'This confirmation expired. Call preview_order again.');
    const cart = loadCart(user);
    if (cart.missing?.length) validateCartForOrder(user, cart); // a dish vanished from the catalogue: DISH_NOT_FOUND, not CART_CHANGED
    if (!cart.lines.length || cartHash(user, cart) !== c.cart_hash) {
      throw new AppError('CART_CHANGED', 'Your cart or delivery address changed after the preview. Call preview_order again and re-confirm.');
    }
    validateCartForOrder(user, cart);
    const total = cart.lines.reduce((s, l) => s + l.line_total, 0);
    if (total > HIGH_VALUE_THRESHOLD && p.acknowledge_high_value !== true) {
      throw new AppError('HIGH_VALUE_ACK_REQUIRED', `Order total INR ${total} exceeds INR ${HIGH_VALUE_THRESHOLD}. Ask the user to explicitly confirm, then retry with acknowledge_high_value=true.`, { total });
    }
    const used = db.prepare('UPDATE confirmations SET used_at = ? WHERE id = ? AND used_at IS NULL').run(Date.now(), c.id);
    if (used.changes !== 1) throw new AppError('CONFIRMATION_USED', 'This confirmation was already used.');
    const eta = etaMinutes(cart.lines.map((l) => l.dish.prep_minutes), distanceKm(user, cart.restaurant));
    const id = `ORD-${randomBytes(4).toString('hex').toUpperCase()}`;
    const now = Date.now();
    db.prepare('INSERT INTO orders (id,user_id,restaurant_id,status,total,address_text,lat,lng,eta_minutes,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, user.id, cart.restaurant.id, 'PLACED', total, user.address_text, user.lat, user.lng, eta, now);
    const ins = db.prepare('INSERT INTO order_items (order_id,dish_id,name,qty,price) VALUES (?,?,?,?,?)');
    for (const l of cart.lines) ins.run(id, l.dish.id, l.dish.name, l.qty, l.dish.price);
    db.prepare('INSERT INTO order_events (order_id,status,at) VALUES (?,?,?)').run(id, 'PLACED', now);
    clearCart(user);
    return id;
  })();
  recordOrdered(user, orderId);
  publishOrderEvent({ order_id: orderId, status: 'PLACED', at: Date.now() });
  return orderView(user, orderId);
}

export function orderView(user: User, id: string) {
  const db = getDb();
  const o = db.prepare('SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = ? AND o.user_id = ?').get(id, user.id) as (OrderRow & { restaurant_name: string }) | undefined;
  if (!o) throw new AppError('ORDER_NOT_FOUND', `Order ${id} not found.`);
  const items = db.prepare('SELECT dish_id, name, qty, price FROM order_items WHERE order_id = ?').all(id) as { dish_id: string; name: string; qty: number; price: number }[];
  const events = db.prepare('SELECT status, at FROM order_events WHERE order_id = ? ORDER BY id').all(id) as { status: string; at: number }[];
  const eta_at = o.created_at + o.eta_minutes * 60_000 / simSpeed();
  const terminal = o.status === 'DELIVERED' || o.status === 'CANCELLED';
  return {
    id: o.id, status: o.status,
    restaurant: { id: o.restaurant_id, name: o.restaurant_name },
    items: items.map((i) => ({ dish_id: i.dish_id, name: i.name, qty: i.qty, unit_price: i.price, line_total: i.price * i.qty })),
    total: o.total, currency: 'INR' as const,
    delivery_address: o.address_text,
    eta_minutes: o.eta_minutes,
    placed_at: new Date(o.created_at).toISOString(),
    estimated_delivery_at: new Date(eta_at).toISOString(),
    minutes_remaining: terminal ? 0 : Math.max(0, Math.ceil((eta_at - Date.now()) * simSpeed() / 60_000)),
    can_cancel: o.status === 'PLACED' || o.status === 'ACCEPTED',
    timeline: events.map((e) => ({ status: e.status, at: new Date(e.at).toISOString() })),
  };
}
export const simSpeed = () => Math.max(0.01, Number(process.env.SIM_SPEED ?? 10));

export function listOrders(user: User) {
  const ids = getDb().prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC, rowid DESC').all(user.id) as { id: string }[];
  return ids.map((r) => orderView(user, r.id));
}

export function trackOrder(user: User, orderId?: string) {
  if (orderId) return orderView(user, orderId);
  const last = getDb().prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(user.id) as { id: string } | undefined;
  if (!last) throw new AppError('ORDER_NOT_FOUND', 'You have no orders yet.');
  return orderView(user, last.id);
}

export function cancelOrder(user: User, orderId: string) {
  const db = getDb();
  db.transaction(() => {
    const o = db.prepare('SELECT status FROM orders WHERE id = ? AND user_id = ?').get(orderId, user.id) as { status: OrderStatus } | undefined;
    if (!o) throw new AppError('ORDER_NOT_FOUND', `Order ${orderId} not found.`);
    if (o.status !== 'PLACED' && o.status !== 'ACCEPTED') {
      throw new AppError('CANCEL_NOT_ALLOWED', `Order ${orderId} is ${o.status} and can no longer be cancelled (only PLACED or ACCEPTED).`, { status: o.status });
    }
    const now = Date.now();
    db.prepare("UPDATE orders SET status = 'CANCELLED' WHERE id = ?").run(orderId);
    db.prepare("INSERT INTO order_events (order_id,status,at) VALUES (?,?,?)").run(orderId, 'CANCELLED', now);
  })();
  publishOrderEvent({ order_id: orderId, status: 'CANCELLED', at: Date.now() });
  return orderView(user, orderId);
}

/** G2: favourites derived from past (non-cancelled) orders. */
export function preferences(user: User) {
  const db = getDb();
  const restaurants = db.prepare(`SELECT o.restaurant_id AS id, r.name, COUNT(*) AS orders FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.user_id = ? AND o.status != 'CANCELLED' GROUP BY o.restaurant_id ORDER BY orders DESC, MAX(o.created_at) DESC LIMIT 5`).all(user.id);
  const dishes = db.prepare(`SELECT i.dish_id, i.name, SUM(i.qty) AS qty FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.user_id = ? AND o.status != 'CANCELLED' GROUP BY i.dish_id ORDER BY qty DESC LIMIT 5`).all(user.id);
  return { favourite_restaurants: restaurants, favourite_dishes: dishes };
}

/** Used by the SSE route: ownership-checked existence. */
export function assertOrderOwned(user: User, id: string) { orderView(user, id); }
