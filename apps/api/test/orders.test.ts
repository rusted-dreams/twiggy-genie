import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../src/db/connection.js';
import { addToCart, cartView, removeFromCart, loadCart } from '../src/services/cart.js';
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from '../src/services/orders.js';
import { orderBus } from '../src/services/bus.js';
import { tick } from '../src/simulator.js';
import { updateProfile } from '../src/services/auth.js';
import { dishes, freshDb, mkUser } from './helpers.js';

const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code: string }).code; } return 'NO_ERROR'; };
beforeEach(() => { freshDb(); process.env.SIM_SPEED = '60'; });
afterEach(() => { vi.useRealTimers(); });

function userWithCart(p: Record<string, unknown> = {}) {
  const { user } = mkUser({ diet: 'veg', ...p });
  const [d1, d2] = dishes("d.restaurant_id='R001' AND d.veg_type='veg' AND d.allergens='[]'");
  addToCart(user, { dish_id: d1.id });
  return { user, d1, d2 };
}

describe('confirmation flow', () => {
  it('place_order needs a confirmation: missing, bogus and not-yet-previewed ids fail', () => {
    const { user } = userWithCart();
    expect(code(() => placeOrder(user, {}))).toBe('VALIDATION_ERROR');
    expect(code(() => placeOrder(user, { confirmation_id: 'cnf_nope' }))).toBe('CONFIRMATION_NOT_FOUND');
    expect(listOrders(user)).toHaveLength(0);
  });

  it('preview_order enforces the user-stated max_total in code', () => {
    const { user, d1 } = userWithCart();
    expect(code(() => previewOrder(user, { max_total: d1.price - 1 }))).toBe('OVER_LIMIT');
    expect(code(() => previewOrder(user, { max_total: -5 }))).toBe('VALIDATION_ERROR');
    expect(previewOrder(user, { max_total: d1.price }).total).toBe(d1.price);
    expect(listOrders(user)).toHaveLength(0);
  });

  it('happy path: preview -> place creates order, clears cart, single use', () => {
    const { user, d1 } = userWithCart();
    const p = previewOrder(user);
    expect(p.requires_high_value_ack).toBe(false);
    expect(p.total).toBe(d1.price);
    const o = placeOrder(user, { confirmation_id: p.confirmation_id });
    expect(o.status).toBe('PLACED');
    expect(o.total).toBe(d1.price);
    expect(o.delivery_address).toBe(user.address_text);
    expect(cartView(user).items).toHaveLength(0);
    expect(code(() => placeOrder(user, { confirmation_id: p.confirmation_id }))).toBe('CONFIRMATION_USED');
    expect(listOrders(user)).toHaveLength(1);
  });

  it('cart change after preview invalidates the id (add, remove, qty)', () => {
    const { user, d1, d2 } = userWithCart();
    const p1 = previewOrder(user);
    addToCart(user, { dish_id: d2.id });
    expect(code(() => placeOrder(user, { confirmation_id: p1.confirmation_id }))).toBe('CART_CHANGED');
    const p2 = previewOrder(user);
    removeFromCart(user, { dish_id: d2.id });
    expect(code(() => placeOrder(user, { confirmation_id: p2.confirmation_id }))).toBe('CART_CHANGED');
    const p3 = previewOrder(user);
    addToCart(user, { dish_id: d1.id });
    expect(code(() => placeOrder(user, { confirmation_id: p3.confirmation_id }))).toBe('CART_CHANGED');
    expect(listOrders(user)).toHaveLength(0);
    const p4 = previewOrder(user);
    expect(placeOrder(user, { confirmation_id: p4.confirmation_id }).status).toBe('PLACED');
  });

  it('address change after preview invalidates the id', () => {
    const { user } = userWithCart();
    const p = previewOrder(user);
    const changed = updateProfile(user, { address_text: '221B Baker Street' });
    expect(code(() => placeOrder(changed, { confirmation_id: p.confirmation_id }))).toBe('CART_CHANGED');
  });

  it('expired confirmation is rejected', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { user } = userWithCart();
    const p = previewOrder(user);
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1000);
    expect(code(() => placeOrder(user, { confirmation_id: p.confirmation_id }))).toBe('CONFIRMATION_EXPIRED');
    expect(listOrders(user)).toHaveLength(0);
  });

  it("another user's confirmation id is rejected as not found", () => {
    const a = userWithCart();
    const b = userWithCart();
    const pa = previewOrder(a.user);
    expect(code(() => placeOrder(b.user, { confirmation_id: pa.confirmation_id }))).toBe('CONFIRMATION_NOT_FOUND');
    expect(listOrders(b.user)).toHaveLength(0);
    expect(placeOrder(a.user, { confirmation_id: pa.confirmation_id }).status).toBe('PLACED');
  });

  it('preview needs a non-empty cart', () => {
    expect(code(() => previewOrder(mkUser().user))).toBe('CART_EMPTY');
  });

  it('totals above 2000 need explicit acknowledgement', () => {
    const { user, d1 } = userWithCart();
    addToCart(user, { dish_id: d1.id, qty: Math.ceil(2100 / d1.price) });
    const p = previewOrder(user);
    expect(p.total).toBeGreaterThan(2000);
    expect(p.requires_high_value_ack).toBe(true);
    expect(code(() => placeOrder(user, { confirmation_id: p.confirmation_id }))).toBe('HIGH_VALUE_ACK_REQUIRED');
    expect(code(() => placeOrder(user, { confirmation_id: p.confirmation_id, acknowledge_high_value: false }))).toBe('HIGH_VALUE_ACK_REQUIRED');
    expect(listOrders(user)).toHaveLength(0);
    // the failed attempts must not burn the confirmation
    expect(placeOrder(user, { confirmation_id: p.confirmation_id, acknowledge_high_value: true }).status).toBe('PLACED');
  });

  it('exactly 2000 does not need acknowledgement', () => {
    const { user, d1 } = userWithCart();
    getDb().prepare('UPDATE dishes SET price = 500 WHERE id = ?').run(d1.id);
    addToCart(user, { dish_id: d1.id, qty: 3 });
    expect(cartView(user).total).toBe(2000);
    expect(previewOrder(user).requires_high_value_ack).toBe(false);
  });

  it('place_order re-checks closed restaurants and allergens', () => {
    const a = userWithCart();
    const p = previewOrder(a.user);
    getDb().prepare('UPDATE restaurants SET is_open = 0 WHERE id = ?').run('R001');
    expect(code(() => placeOrder(a.user, { confirmation_id: p.confirmation_id }))).toBe('RESTAURANT_CLOSED');
    expect(code(() => previewOrder(a.user))).toBe('RESTAURANT_CLOSED');
    getDb().prepare('UPDATE restaurants SET is_open = 1 WHERE id = ?').run('R001');
    const p2 = previewOrder(a.user);
    const allergen = a.d1.allergens[0] ?? 'dairy';
    getDb().prepare("UPDATE dishes SET allergens = ? WHERE id = ?").run(JSON.stringify([allergen]), a.d1.id);
    const u2 = updateProfile(a.user, { allergens: [allergen] });
    expect(code(() => placeOrder(u2, { confirmation_id: p2.confirmation_id }))).toBe('ALLERGEN_CONFLICT');
    expect(listOrders(u2)).toHaveLength(0);
  });

  it('the injected address never reaches an order; address comes from the profile', () => {
    const { user } = mkUser({ diet: 'nonveg' });
    const [d] = dishes("d.restaurant_id='R007'");
    addToCart(user, { dish_id: d.id });
    const o = placeOrder(user, { confirmation_id: previewOrder(user).confirmation_id, address: '221B Baker Street', total: 1 } as never);
    expect(o.delivery_address).toBe(user.address_text);
    expect(o.delivery_address).not.toMatch(/Baker/);
  });
});

describe('isolation', () => {
  it('carts and orders are per user; foreign orders are invisible', () => {
    const a = userWithCart();
    const b = mkUser({ diet: 'veg' });
    expect(cartView(b.user).items).toHaveLength(0);
    const o = placeOrder(a.user, { confirmation_id: previewOrder(a.user).confirmation_id });
    expect(code(() => trackOrder(b.user, o.id))).toBe('ORDER_NOT_FOUND');
    expect(code(() => cancelOrder(b.user, o.id))).toBe('ORDER_NOT_FOUND');
    expect(listOrders(b.user)).toHaveLength(0);
    expect(trackOrder(a.user).id).toBe(o.id);
    expect(loadCart(b.user).lines).toHaveLength(0);
  });
});

describe('lifecycle simulator', () => {
  it('advances PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED scaled to ETA', () => {
    const { user } = userWithCart();
    const o = placeOrder(user, { confirmation_id: previewOrder(user).confirmation_id });
    const total = (o.eta_minutes * 60_000) / 60; // SIM_SPEED=60
    const t0 = new Date(o.placed_at).getTime();
    const seen: string[] = [];
    const listener = (e: { status: string }) => seen.push(e.status);
    orderBus.on(`order:${o.id}`, listener);

    expect(tick(t0 + 1)).toBe(0);
    expect(trackOrder(user, o.id).status).toBe('PLACED');
    tick(t0 + total * 0.1);
    expect(trackOrder(user, o.id).status).toBe('ACCEPTED');
    tick(t0 + total * 0.3);
    expect(trackOrder(user, o.id).status).toBe('PREPARING');
    tick(t0 + total * 0.7);
    expect(trackOrder(user, o.id).status).toBe('OUT_FOR_DELIVERY');
    expect(code(() => cancelOrder(user, o.id))).toBe('CANCEL_NOT_ALLOWED');
    tick(t0 + total * 1.01);
    const done = trackOrder(user, o.id);
    expect(done.status).toBe('DELIVERED');
    expect(done.timeline.map((e) => e.status)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    expect(seen).toEqual(['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    orderBus.off(`order:${o.id}`, listener);
    expect(tick(t0 + total * 5)).toBe(0);
  });

  it('a single late tick walks through every intermediate state', () => {
    const { user } = userWithCart();
    const o = placeOrder(user, { confirmation_id: previewOrder(user).confirmation_id });
    tick(new Date(o.placed_at).getTime() + 10 * 3600_000);
    expect(trackOrder(user, o.id).timeline).toHaveLength(5);
  });

  it('cancel works in PLACED and ACCEPTED only, and cancelled orders stop progressing', () => {
    const a = userWithCart();
    const o1 = placeOrder(a.user, { confirmation_id: previewOrder(a.user).confirmation_id });
    expect(cancelOrder(a.user, o1.id).status).toBe('CANCELLED');
    expect(code(() => cancelOrder(a.user, o1.id))).toBe('CANCEL_NOT_ALLOWED');
    tick(new Date(o1.placed_at).getTime() + 10 * 3600_000);
    expect(trackOrder(a.user, o1.id).status).toBe('CANCELLED');

    addToCart(a.user, { dish_id: a.d1.id });
    const o2 = placeOrder(a.user, { confirmation_id: previewOrder(a.user).confirmation_id });
    const t0 = new Date(o2.placed_at).getTime();
    tick(t0 + ((o2.eta_minutes * 60_000) / 60) * 0.1);
    expect(trackOrder(a.user, o2.id).status).toBe('ACCEPTED');
    expect(cancelOrder(a.user, o2.id).status).toBe('CANCELLED');

    addToCart(a.user, { dish_id: a.d1.id });
    const o3 = placeOrder(a.user, { confirmation_id: previewOrder(a.user).confirmation_id });
    tick(new Date(o3.placed_at).getTime() + ((o3.eta_minutes * 60_000) / 60) * 0.3);
    expect(code(() => cancelOrder(a.user, o3.id))).toBe('CANCEL_NOT_ALLOWED');
  });
});

describe('approval lifetime and hard cart limits', () => {
  it('invalidates old previews even if the same cart is restored or reordered', () => {
    const { user, d1 } = userWithCart();
    const stale = previewOrder(user);
    addToCart(user, { dish_id: d1.id });
    removeFromCart(user, { dish_id: d1.id, qty: 1 });
    expect(code(() => placeOrder(user, stale))).toBe('CART_CHANGED');
    const other = previewOrder(user);
    placeOrder(user, previewOrder(user));
    addToCart(user, { dish_id: d1.id });
    expect(code(() => placeOrder(user, other))).toBe('CART_CHANGED');
  });
  it('rejects a dish substitution at the same price after preview', () => {
    const { user, d1 } = userWithCart();
    const p = previewOrder(user);
    getDb().prepare("UPDATE dishes SET name='Different dish' WHERE id=?").run(d1.id);
    expect(code(() => placeOrder(user, p))).toBe('CART_CHANGED');
  });
  it('rolls back quantity changes, replacements and approval invalidation if a cap fails', () => {
    const { user, d1 } = userWithCart();
    const p = previewOrder(user);
    const [other] = dishes("d.restaurant_id!='R001' AND d.veg_type='veg'");
    expect(code(() => addToCart(user, { dish_id: d1.id, max_total: d1.price }))).toBe('OVER_LIMIT');
    expect(code(() => addToCart(user, { dish_id: other.id, replace_existing: true, max_eta: 1 }))).toBe('OVER_LIMIT');
    expect(code(() => previewOrder(user, { max_eta: 1 }))).toBe('OVER_LIMIT');
    expect(placeOrder(user, p).total).toBe(d1.price);
  });
});
