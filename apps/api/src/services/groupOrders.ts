import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { parse, type User } from './auth.js';
import { addToCart, clearCart, MAX_LINE_QTY } from './cart.js';
import { annotate, getDish, getRestaurant, restaurantView } from './catalog.js';
import { AppError } from './errors.js';
import { assertDishAllowed, assertRestaurantOpen, DIETS, normalizeAllergens, normalizeDiet, parseDish, type Diet, type DishRow } from './guardrails.js';

const GROUP_TTL_MS = 4 * 3600_000;

type Actor = { userId?: string; guestKey?: string };
function guestHash(key?: string) {
  return key && /^[a-f0-9]{48}$/.test(key) ? createHash('sha256').update(key).digest('hex') : null;
}

interface GroupRow {
  code: string;
  host_user_id: string;
  restaurant_id: string;
  title: string;
  status: 'OPEN' | 'IMPORTED' | 'CLOSED';
  created_at: number;
  expires_at: number;
}
interface GroupItemRow {
  id: number;
  group_code: string;
  owner_hash: string | null;
  participant_name: string;
  diet: Diet;
  allergens: string;
  dish_id: string;
  qty: number;
  created_at: number;
  dish_name: string;
  unit_price: number;
  veg_type: string;
  spice_level: number;
}

export const CreateGroupInput = z.object({
  restaurant_id: z.string().min(1),
  title: z.string().trim().max(80).optional(),
});

export const AddGroupItemInput = z.object({
  participant_name: z.string().trim().min(1).max(40),
  dish_id: z.string().min(1),
  qty: z.number().int().min(1).max(20).optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).max(20).optional(),
});

function loadGroup(code: string): GroupRow {
  const g = getDb().prepare('SELECT * FROM group_orders WHERE code = ?').get(code) as GroupRow | undefined;
  if (!g) throw new AppError('GROUP_NOT_FOUND', `Group order ${code} not found.`);
  return g;
}

function assertGroupOpen(g: GroupRow) {
  if (g.status !== 'OPEN') throw new AppError('GROUP_CLOSED', `Group order ${g.code} is already ${g.status.toLowerCase()}.`);
  if (g.expires_at <= Date.now()) throw new AppError('GROUP_CLOSED', `Group order ${g.code} has expired.`);
}

export function createGroupOrder(host: User, input: unknown) {
  const p = parse(CreateGroupInput, input);
  const r = getRestaurant(p.restaurant_id);
  assertRestaurantOpen(r);
  const code = `grp_${randomBytes(6).toString('hex')}`;
  const now = Date.now();
  const title = p.title || `${host.name || 'Friend'}'s order from ${r.name}`;
  getDb().prepare('INSERT INTO group_orders (code,host_user_id,restaurant_id,title,status,created_at,expires_at) VALUES (?,?,?,?,?,?,?)')
    .run(code, host.id, r.id, title, 'OPEN', now, now + GROUP_TTL_MS);
  return getGroupOrder(code, { userId: host.id });
}

export function getGroupOrder(code: string, opts: Actor & { diet?: string; allergens?: string[] } = {}) {
  const g = loadGroup(code);
  const r = getRestaurant(g.restaurant_id);
  const db = getDb();
  const items = db.prepare(`
    SELECT gi.*, d.name AS dish_name, d.price AS unit_price, d.veg_type, d.spice_level
    FROM group_order_items gi
    JOIN dishes d ON d.id = gi.dish_id
    WHERE gi.group_code = ?
    ORDER BY gi.id
  `).all(g.code) as GroupItemRow[];

  const byPerson = new Map<string, { name: string; total: number; item_count: number }>();
  let total = 0;
  let itemCount = 0;
  const formatted = items.map((i) => {
    const lineTotal = i.unit_price * i.qty;
    total += lineTotal;
    itemCount += i.qty;
    const prev = byPerson.get(i.participant_name) ?? { name: i.participant_name, total: 0, item_count: 0 };
    prev.total += lineTotal;
    prev.item_count += i.qty;
    byPerson.set(i.participant_name, prev);
    return {
      id: i.id,
      participant_name: i.participant_name,
      diet: i.diet,
      can_remove: opts.userId === g.host_user_id || (!!i.owner_hash && i.owner_hash === guestHash(opts.guestKey)),
      dish_id: i.dish_id,
      name: i.dish_name,
      qty: i.qty,
      unit_price: i.unit_price,
      line_total: lineTotal,
      veg_type: i.veg_type,
      spice_level: i.spice_level,
    };
  });

  const diet = normalizeDiet(opts.diet) ?? 'nonveg';
  const allergens = normalizeAllergens(opts.allergens ?? []);
  const profileUser = { id: 'guest', email: null, name: '', address_text: '', lat: null, lng: null, city: r.city, diet, allergens, budget: null } satisfies User;
  const menu = (db.prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, id').all(r.id) as DishRow[])
    .map((d) => annotate(parseDish(d), profileUser, 0));

  const expired = g.expires_at <= Date.now();
  return {
    code: g.code,
    title: g.title,
    status: expired && g.status === 'OPEN' ? 'CLOSED' : g.status,
    is_host: !!opts.userId && g.host_user_id === opts.userId,
    share_path: `/group/${g.code}`,
    expires_at: new Date(g.expires_at).toISOString(),
    restaurant: restaurantView(r, null),
    items: formatted,
    participants: [...byPerson.values()],
    item_count: itemCount,
    total,
    currency: 'INR' as const,
    menu,
  };
}

export function addGroupItem(code: string, input: unknown, actor: Actor = {}) {
  const g = loadGroup(code);
  assertGroupOpen(g);
  const p = parse(AddGroupItemInput, input);
  const r = getRestaurant(g.restaurant_id);
  assertRestaurantOpen(r);
  const dish = getDish(p.dish_id);
  if (dish.restaurant_id !== r.id) {
    throw new AppError('CART_CONFLICT', `This group order is only for ${r.name} (${r.id}).`);
  }
  const diet: Diet = p.diet === undefined ? 'nonveg' : (normalizeDiet(p.diet) ?? (() => {
    throw new AppError('VALIDATION_ERROR', `Invalid diet "${p.diet}". Use one of: ${DIETS.join(', ')}.`);
  })());
  const allergens = normalizeAllergens(p.allergens ?? []);
  assertDishAllowed(dish, { diet, allergens });

  const qty = p.qty ?? 1;
  const existing = getDb().prepare('SELECT COALESCE(SUM(qty),0) AS qty FROM group_order_items WHERE group_code = ? AND dish_id = ?').get(g.code, dish.id) as { qty: number };
  if (existing.qty + qty > MAX_LINE_QTY) throw new AppError('VALIDATION_ERROR', `At most ${MAX_LINE_QTY} portions per dish across the group.`);
  getDb().prepare('INSERT INTO group_order_items (group_code,participant_name,diet,allergens,dish_id,qty,created_at,owner_hash) VALUES (?,?,?,?,?,?,?,?)')
    .run(g.code, p.participant_name, diet, JSON.stringify(allergens), dish.id, qty, Date.now(), guestHash(actor.guestKey));
  return getGroupOrder(g.code, { ...actor, diet, allergens });
}

export function removeGroupItem(code: string, itemId: number, actor: Actor) {
  const g = loadGroup(code);
  assertGroupOpen(g);
  const db = getDb();
  const row = db.prepare('SELECT id, owner_hash FROM group_order_items WHERE id = ? AND group_code = ?').get(itemId, g.code) as
    { id: number; owner_hash: string | null } | undefined;
  if (!row) throw new AppError('DISH_NOT_FOUND', `Group item ${itemId} not found.`);
  const isHost = !!actor.userId && actor.userId === g.host_user_id;
  const isOwner = !!row.owner_hash && guestHash(actor.guestKey) === row.owner_hash;
  if (!isHost && !isOwner) {
    throw new AppError('FORBIDDEN', 'Only the host or the person who added this item can remove it.');
  }
  db.prepare('DELETE FROM group_order_items WHERE id = ?').run(itemId);
  return getGroupOrder(g.code, actor);
}

/** Host imports all group items into their cart so standard preview_order -> confirm -> place_order applies. */
export function importGroupOrderToCart(host: User, code: string) {
  const g = loadGroup(code);
  if (g.host_user_id !== host.id) throw new AppError('FORBIDDEN', 'Only the host can import this group order.');
  assertGroupOpen(g);
  const r = getRestaurant(g.restaurant_id);
  assertRestaurantOpen(r);

  const db = getDb();
  return db.transaction(() => {
    const rows = db.prepare('SELECT dish_id, qty, diet, allergens FROM group_order_items WHERE group_code = ?').all(g.code) as
      { dish_id: string; qty: number; diet: Diet; allergens: string }[];
    if (!rows.length) throw new AppError('CART_EMPTY', 'No items in this group order yet.');

    // The partner may have edited its menu since a guest chose a dish.
    const quantities = new Map<string, number>();
    for (const row of rows) {
      const dish = getDish(row.dish_id);
      if (dish.restaurant_id !== r.id) throw new AppError('CART_CONFLICT', 'A group item is no longer on this menu.');
      assertDishAllowed(dish, { diet: row.diet, allergens: JSON.parse(row.allergens) });
      assertDishAllowed(dish, host);
      quantities.set(dish.id, (quantities.get(dish.id) ?? 0) + row.qty);
    }
    clearCart(host);
    for (const [dish_id, qty] of quantities) addToCart(host, { dish_id, qty });
    db.prepare("UPDATE group_orders SET status = 'IMPORTED' WHERE code = ?").run(g.code);
    return getGroupOrder(g.code, { userId: host.id });
  })();
}
