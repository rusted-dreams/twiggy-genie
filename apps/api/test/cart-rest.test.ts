import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '../src/db/connection.js';
import { freshDb, listen } from './helpers.js';

let srv: Awaited<ReturnType<typeof listen>>;
beforeAll(async () => { freshDb(); srv = await listen(); });
afterAll(async () => { await srv.close(); });

const req = (method: string, path: string, token?: string, body?: unknown) =>
  fetch(srv.url + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const user = async (p: Record<string, unknown> = {}) => (await (await req('POST', '/api/eval/token', undefined, { city: 'Bengaluru', diet: 'nonveg', ...p })).json()).token as string;

describe('REST cart mutation (same guardrails as MCP)', () => {
  it('requires auth', async () => {
    expect((await req('POST', '/api/cart/items', undefined, { dish_id: 'D0001' })).status).toBe(401);
    expect((await req('GET', '/api/discover')).status).toBe(401);
  });

  it('add, set qty, remove, clear', async () => {
    const t = await user();
    const a = await req('POST', '/api/cart/items', t, { dish_id: 'D0001', qty: 2 });
    expect(a.status).toBe(201);
    expect((await a.json()).items[0]).toMatchObject({ dish_id: 'D0001', qty: 2 });
    expect((await (await req('PATCH', '/api/cart/items/D0001', t, { qty: 5 })).json()).items[0].qty).toBe(5);
    expect((await (await req('PATCH', '/api/cart/items/D0001', t, { qty: 1 })).json()).items[0].qty).toBe(1);
    expect((await (await req('PATCH', '/api/cart/items/D0001', t, { qty: 0 })).json()).items).toEqual([]);
    expect((await req('PATCH', '/api/cart/items/D0001', t, { qty: 1 })).status).toBe(404);
    expect((await req('PATCH', '/api/cart/items/D0001', t, { qty: -1 })).status).toBe(400);
    await req('POST', '/api/cart/items', t, { dish_id: 'D0001' });
    expect((await (await req('DELETE', '/api/cart/items/D0001', t)).json()).items).toEqual([]);
    await req('POST', '/api/cart/items', t, { dish_id: 'D0002' });
    const cleared = await (await req('DELETE', '/api/cart', t)).json();
    expect(cleared.items).toEqual([]); expect(cleared.restaurant).toBeNull();
  });

  it('guardrails: allergen/diet block, closed restaurant, CART_CONFLICT + replace', async () => {
    const t = await user({ diet: 'veg', allergens: ['peanut'] });
    const unsafe = getDb().prepare("SELECT id FROM dishes WHERE veg_type != 'veg' AND restaurant_id IN (SELECT id FROM restaurants WHERE is_open = 1 AND city = 'Bengaluru') LIMIT 1").get() as { id: string };
    const bad = await req('POST', '/api/cart/items', t, { dish_id: unsafe.id });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(['ALLERGEN_CONFLICT', 'DIET_CONFLICT']).toContain((await bad.json()).error.code);
    expect((await (await req('POST', '/api/cart/items', await user(), { dish_id: 'D0301' })).json()).error.code).toBe('RESTAURANT_CLOSED');

    const t2 = await user();
    await req('POST', '/api/cart/items', t2, { dish_id: 'D0001' });
    const other = getDb().prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND r.id != 'R001' AND r.city = 'Bengaluru' LIMIT 1").get() as { id: string };
    const conflict = await req('POST', '/api/cart/items', t2, { dish_id: other.id });
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe('CART_CONFLICT');
    const replaced = await req('POST', '/api/cart/items', t2, { dish_id: other.id, replace_existing: true });
    expect((await replaced.json()).items.map((i: { dish_id: string }) => i.dish_id)).toEqual([other.id]);
  });

  it('GET /api/discover returns city restaurants and annotated dishes', async () => {
    const t = await user({ diet: 'veg', allergens: ['peanut'] });
    const d = await (await req('GET', '/api/discover', t)).json();
    expect(d.city).toBe('Bengaluru');
    expect(d.restaurants.length).toBeGreaterThan(5);
    expect(d.restaurants.every((r: { city: string }) => r.city === 'Bengaluru')).toBe(true);
    expect(d.restaurants[0]).toMatchObject({ is_open: expect.any(Boolean), eta_minutes: expect.any(Number) });
    const blocked = d.dishes.filter((x: { safe_for_you: boolean }) => !x.safe_for_you);
    expect(blocked.length).toBeGreaterThan(0);
    expect(blocked.every((x: { blocked_reason: string }) => !!x.blocked_reason)).toBe(true);
    expect(d.dishes[0]).toHaveProperty('restaurant_name');
  });
});
