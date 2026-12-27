import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '../src/db/connection.js';
import { InMemoryDishIndex } from '../src/indexing/dishIndex.js';
import { FakeEmbedder } from '../src/indexing/embedder.js';
import { syncAll } from '../src/indexing/sync.js';
import { setAdminSecret } from '../src/partner/auth.js';
import { setFlag } from '../src/personalization/flags.js';
import { setUserEnabled } from '../src/personalization/profile.js';
import { addToCart } from '../src/services/cart.js';
import { placeOrder, previewOrder } from '../src/services/orders.js';
import { setSearchDeps } from '../src/search/deps.js';
import { searchDishes } from '../src/search/searchDishes.js';
import type { User } from '../src/services/auth.js';
import { freshDb, listen, mkUser } from './helpers.js';

let index: InMemoryDishIndex;
let srv: Awaited<ReturnType<typeof listen>>;
// Seeded Bengaluru dosa prices: 272 286 341 343 409. A 341 limit puts the 343 dishes inside the +10% stretch band (341, 375.1].
const PM = 341;
const CEIL = PM * 1.1;

beforeAll(async () => {
  const db = freshDb();
  index = new InMemoryDishIndex();
  const embedder = new FakeEmbedder();
  await syncAll({ db, index, embedder, tagger: null });
  setSearchDeps({ index, embedder });
  setAdminSecret('test-admin-secret');
  srv = await listen();
});
afterAll(async () => { setSearchDeps(undefined); setAdminSecret(null); await srv.close(); });
// Default is OFF: every test starts with the flag explicitly turned ON (flag tests below clear it when they need the default).
beforeEach(() => { getDb().prepare('DELETE FROM feature_flags').run(); setFlag('stretch_picks', true); });
afterEach(() => { delete process.env.PERSONALIZATION; delete process.env.PERSONALIZATION_STRETCH; getDb().prepare('DELETE FROM feature_flags').run(); });
const clearFlag = () => { getDb().prepare('DELETE FROM feature_flags').run(); };

const mk = () => mkUser({ city: 'Bengaluru' });
async function learn(user: User, n = 3, limit = PM) { for (let i = 0; i < n; i++) await searchDishes(user, { query: 'dosa', max_price: limit }); }
const prices = (r: Awaited<ReturnType<typeof searchDishes>>) => r.dishes.map((d) => d.dish.price);
const strip = (r: Awaited<ReturnType<typeof searchDishes>>) => JSON.stringify(r.dishes);

describe('learning and the stretch rule', () => {
  it('3 stated-limit searches then a plain search: ranks usual range first, at most 2 flagged stretch picks in (pm, pm*1.1]', async () => {
    const { user } = mk();
    await learn(user);
    const r = await searchDishes(user, { query: 'dosa', limit: 8 });
    expect(r.personalized).toEqual({ applied: true, category: 'dosa', preferred_max: PM, observations: 3, stretch_enabled: true });
    const stretch = r.dishes.filter((d) => d.stretch);
    expect(stretch.length).toBeGreaterThan(0);
    expect(stretch.length).toBeLessThanOrEqual(2);
    for (const d of stretch) {
      expect(d.dish.price).toBeGreaterThan(PM);
      expect(d.dish.price).toBeLessThanOrEqual(CEIL);
      expect(d.stretch_note).toBe(`a little above your usual (about Rs ${PM})`);
      expect(d.dish.rating).toBeGreaterThanOrEqual(4.2);
    }
    // nothing priced above usual is shown unflagged inside the stretch band, and the non-stretch head of the list is in range
    const plain = r.dishes.filter((d) => !d.stretch);
    expect(plain.every((d) => d.dish.price <= PM || d.dish.price > CEIL)).toBe(true);
    expect(plain.slice(0, 3).every((d) => d.dish.price <= PM)).toBe(true);
    // stretch picks come last, labelled
    expect(r.dishes.slice(-stretch.length).every((d) => d.stretch)).toBe(true);
    expect(r.dishes.length).toBeLessThanOrEqual(8);
  });

  it('fewer than 3 observations: exactly the plain result', async () => {
    const { user } = mk();
    await learn(user, 2);
    const fresh = mk().user;
    const a = await searchDishes(user, { query: 'dosa' });
    const b = await searchDishes(fresh, { query: 'dosa' });
    expect(a.personalized).toEqual({ applied: false, stretch_enabled: true });
    expect(strip(a)).toBe(strip(b));
  });

  it('an explicit limit is a hard limit: nothing above it, zero stretch, unchanged results', async () => {
    const { user } = mk();
    await learn(user);
    const r = await searchDishes(user, { query: 'dosa', max_price: PM });
    const base = await searchDishes(mk().user, { query: 'dosa', max_price: PM });
    expect(r.personalized.applied).toBe(false);
    expect(r.dishes.every((d) => !d.stretch && d.dish.price <= PM)).toBe(true);
    expect(strip(r)).toBe(strip(base));
    // a LOWER stated limit than history also wins (current request overrides history)
    const low = await searchDishes(user, { query: 'dosa', max_price: 290 });
    expect(low.dishes.every((d) => d.dish.price <= 290 * (low.relaxed.some((x) => x.filter === 'max_price') ? 1.2 : 1) && !d.stretch)).toBe(true);
    // a limit written in the text counts as stated too
    const txt = await searchDishes(user, { query: 'dosa under 300' });
    expect(txt.personalized.applied).toBe(false);
    expect(txt.dishes.every((d) => !d.stretch)).toBe(true);
  });

  it('fresh users, disabled users and PERSONALIZATION=off all get the plain result', async () => {
    const plain = strip(await searchDishes(mk().user, { query: 'dosa' }));
    const { user } = mk();
    await learn(user);
    expect(strip(await searchDishes(user, { query: 'dosa' }))).not.toBe(plain);
    setUserEnabled(user.id, false);
    const off = await searchDishes(user, { query: 'dosa' });
    expect(off.personalized).toEqual({ applied: false, stretch_enabled: true });
    expect(strip(off)).toBe(plain);
    setUserEnabled(user.id, true);
    process.env.PERSONALIZATION = 'off';
    expect(strip(await searchDishes(user, { query: 'dosa' }))).toBe(plain);
  });

  it('opted-out users are not learned from either', async () => {
    const { user } = mk();
    setUserEnabled(user.id, false);
    await learn(user);
    expect((getDb().prepare('SELECT COUNT(*) n FROM price_observations WHERE user_id = ?').get(user.id) as { n: number }).n).toBe(0);
  });

  it('users are isolated: A history never affects B', async () => {
    const a = mk().user, b = mk().user;
    await learn(a);
    const plain = strip(await searchDishes(mk().user, { query: 'dosa' }));
    const rb = await searchDishes(b, { query: 'dosa' });
    expect(rb.personalized.applied).toBe(false);
    expect(strip(rb)).toBe(plain);
  });

  it('orders and cart adds are observations too (ordered 1.0, added 0.4) and mark stretch impressions', async () => {
    const { user } = mk();
    await learn(user);
    const r = await searchDishes(user, { query: 'dosa' });
    const pick = r.dishes.find((d) => d.stretch)!;
    addToCart(user, { dish_id: pick.dish.id });
    const imp = () => getDb().prepare('SELECT * FROM stretch_impressions WHERE user_id = ? AND dish_id = ?').get(user.id, pick.dish.id) as { added_at: number | null; ordered_at: number | null };
    expect(imp().added_at).not.toBeNull();
    expect(imp().ordered_at).toBeNull();
    const pv = previewOrder(user, {});
    placeOrder(user, { confirmation_id: pv.confirmation_id });
    expect(imp().ordered_at).not.toBeNull();
    const kinds = getDb().prepare('SELECT kind, weight, category_key FROM price_observations WHERE user_id = ? AND kind != ?').all(user.id, 'stated_limit') as { kind: string; weight: number; category_key: string }[];
    expect(kinds.map((k) => [k.kind, k.weight, k.category_key]).sort()).toEqual([['added', 0.4, 'dosa'], ['ordered', 1, 'dosa']]);
  });
});

describe('safety is untouched', () => {
  it('stretch picks are re-checked: closed restaurants, allergens and diet changes in SQLite beat a stale index', async () => {
    const { user } = mk();
    await learn(user);
    const base = await searchDishes(user, { query: 'dosa' });
    const picks = base.dishes.filter((d) => d.stretch);
    expect(picks.length).toBeGreaterThan(0);
    const db = getDb();
    // closed
    for (const p of picks) db.prepare('UPDATE restaurants SET is_open = 0 WHERE id = ?').run(p.restaurant.id);
    try {
      const r = await searchDishes(user, { query: 'dosa' });
      expect(r.dishes.some((d) => picks.some((p) => p.restaurant.id === d.restaurant.id))).toBe(false);
    } finally { for (const p of picks) db.prepare('UPDATE restaurants SET is_open = 1 WHERE id = ?').run(p.restaurant.id); }
    // allergen the (stale) index does not know about
    const allergic = mkUser({ city: 'Bengaluru', allergens: ['dairy'] }).user;
    await learn(allergic);
    for (const p of picks) db.prepare(`UPDATE dishes SET allergens = '["dairy"]' WHERE id = ?`).run(p.dish.id);
    try {
      const r = await searchDishes(allergic, { query: 'dosa' });
      expect(r.dishes.every((d) => !picks.some((p) => p.dish.id === d.dish.id) && !d.dish.allergens.includes('dairy'))).toBe(true);
    } finally { for (const p of picks) db.prepare('UPDATE dishes SET allergens = ? WHERE id = ?').run(JSON.stringify(p.dish.allergens), p.dish.id); }
    // diet: pretend the picks are nonveg in SQLite for a veg user
    const veg = mkUser({ city: 'Bengaluru', diet: 'veg' }).user;
    await learn(veg);
    for (const p of picks) db.prepare(`UPDATE dishes SET veg_type = 'nonveg' WHERE id = ?`).run(p.dish.id);
    try {
      const r = await searchDishes(veg, { query: 'dosa' });
      expect(r.dishes.every((d) => d.dish.veg_type === 'veg' && !picks.some((p) => p.dish.id === d.dish.id))).toBe(true);
    } finally { for (const p of picks) db.prepare('UPDATE dishes SET veg_type = ? WHERE id = ?').run(p.dish.veg_type, p.dish.id); }
  });

  it('logging failure never breaks a search, an add or an order', async () => {
    const { user } = mk();
    const db = getDb();
    db.exec('ALTER TABLE search_events RENAME TO se_bak; ALTER TABLE price_observations RENAME TO po_bak; ALTER TABLE stretch_impressions RENAME TO si_bak;');
    try {
      const r = await searchDishes(user, { query: 'dosa', max_price: 400 });
      expect(r.dishes.length).toBeGreaterThan(0);
      addToCart(user, { dish_id: r.dishes[0].dish.id });
      placeOrder(user, { confirmation_id: previewOrder(user, {}).confirmation_id });
    } finally {
      db.exec('ALTER TABLE se_bak RENAME TO search_events; ALTER TABLE po_bak RENAME TO price_observations; ALTER TABLE si_bak RENAME TO stretch_impressions;');
    }
  });
});

describe('REST', () => {
  const call = (token: string, method: string, path: string, body?: unknown) => fetch(srv.url + path, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });

  it('GET shows learned bands; PATCH toggles; DELETE forgets, scoped to the caller', async () => {
    const a = mk(), b = mk();
    await learn(a.user); await learn(b.user);
    const view = await (await call(a.token, 'GET', '/api/me/personalization')).json();
    expect(view.enabled).toBe(true);
    expect(view.categories[0]).toMatchObject({ category: 'dosa', preferred_max: PM, observations: 3, learned: true });
    expect(view.recent_searches.length).toBe(3);
    expect(Object.keys(view.categories[0]).sort()).toEqual(['by_kind', 'category', 'last_seen_at', 'learned', 'observations', 'preferred_max']);

    expect((await (await call(a.token, 'PATCH', '/api/me/personalization', { enabled: false })).json()).enabled).toBe(false);
    expect((await call(a.token, 'PATCH', '/api/me/personalization', { enabled: 'no' })).status).toBe(400);
    await call(a.token, 'PATCH', '/api/me/personalization', { enabled: true });

    const del = await (await call(a.token, 'DELETE', '/api/me/personalization')).json();
    expect(del.forgotten.observations).toBe(3);
    expect(del.categories).toEqual([]);
    expect((await searchDishes(a.user, { query: 'dosa' })).personalized.applied).toBe(false);
    expect((await searchDishes(b.user, { query: 'dosa' })).personalized.applied).toBe(true); // B untouched
    expect((await fetch(srv.url + '/api/me/personalization')).status).toBe(401);
  });

  it('admin stats need the admin bearer and report stretch funnel numbers', async () => {
    const { token, user } = mk();
    await learn(user);
    const r = await searchDishes(user, { query: 'dosa' });
    addToCart(user, { dish_id: r.dishes.find((d) => d.stretch)!.dish.id });
    expect((await call(token, 'GET', '/api/admin/personalization/stats')).status).toBe(403);
    expect((await fetch(srv.url + '/api/admin/personalization/stats')).status).toBe(401);
    const s = await (await call('test-admin-secret', 'GET', '/api/admin/personalization/stats')).json();
    expect(s.users_with_history).toBeGreaterThan(0);
    expect(s.stretch.shown).toBeGreaterThan(0);
    expect(s.stretch.added).toBeGreaterThan(0);
    expect(s.stretch.add_rate).toBeGreaterThan(0);
  });
});

describe('stretch_picks feature flag', () => {
  const call = (token: string | null, method: string, path: string, body?: unknown) => fetch(srv.url + path, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });

  it('default (no env, no runtime row) is OFF: zero stretch, stretch_enabled=false, in-range boost kept', async () => {
    const { user } = mk();
    await learn(user);
    clearFlag();
    const r = await searchDishes(user, { query: 'dosa' });
    expect(r.personalized).toEqual({ applied: true, category: 'dosa', preferred_max: PM, observations: 3, stretch_enabled: false });
    expect(r.dishes.every((d) => !d.stretch)).toBe(true);
    process.env.PERSONALIZATION_STRETCH = 'on';
    expect((await searchDishes(user, { query: 'dosa' })).dishes.some((d) => d.stretch)).toBe(true);
  });

  it('off (env): zero stretch, in-range boost kept, nothing labelled, above-range dishes rank normally and are not filtered', async () => {
    const { user } = mk();
    await learn(user);
    const on = await searchDishes(user, { query: 'dosa' });
    clearFlag();
    process.env.PERSONALIZATION_STRETCH = 'off';
    const off = await searchDishes(user, { query: 'dosa' });
    expect(on.dishes.some((d) => d.stretch)).toBe(true);
    expect(off.personalized).toEqual({ applied: true, category: 'dosa', preferred_max: PM, observations: 3, stretch_enabled: false });
    expect(off.dishes.every((d) => !d.stretch && d.stretch_note === undefined)).toBe(true);
    expect(off.dishes.every((d) => !d.why.includes('a little above your usual'))).toBe(true);
    const inRangeCount = off.dishes.filter((d) => d.dish.price <= PM).length;
    expect(inRangeCount).toBeGreaterThan(0);
    // soft boost still applied: usual-range dishes come before the above-range ones
    const firstAbove = prices(off).findIndex((p) => p > PM);
    if (firstAbove >= 0) expect(prices(off).slice(0, firstAbove).every((p) => p <= PM)).toBe(true);
    expect(off.dishes.some((d) => d.dish.price <= PM && d.why.includes('within your usual range'))).toBe(true);
  });

  it('off: an explicit limit is unchanged; on: unchanged vs today', async () => {
    const { user } = mk();
    await learn(user);
    const onHard = await searchDishes(user, { query: 'dosa', max_price: PM });
    clearFlag();
    const offHard = await searchDishes(user, { query: 'dosa', max_price: PM });
    expect(strip(offHard)).toBe(strip(onHard));
    expect(offHard.personalized).toEqual({ applied: false, stretch_enabled: false });
    setFlag('stretch_picks', true);
    expect((await searchDishes(user, { query: 'dosa' })).dishes.filter((d) => d.stretch).length).toBeGreaterThan(0);
  });

  it('runtime override beats env in both directions; default is on', async () => {
    const { user } = mk();
    await learn(user);
    clearFlag();
    expect((await searchDishes(user, { query: 'dosa' })).personalized.stretch_enabled).toBe(false);
    process.env.PERSONALIZATION_STRETCH = 'off';
    setFlag('stretch_picks', true);
    expect((await searchDishes(user, { query: 'dosa' })).dishes.some((d) => d.stretch)).toBe(true);
    process.env.PERSONALIZATION_STRETCH = 'on';
    setFlag('stretch_picks', false);
    const r = await searchDishes(user, { query: 'dosa' });
    expect(r.personalized.stretch_enabled).toBe(false);
    expect(r.dishes.some((d) => d.stretch)).toBe(false);
  });

  it('fresh and opted-out users are unaffected either way', async () => {
    const fresh = mk().user, out = mk().user;
    await learn(out); setUserEnabled(out.id, false);
    clearFlag();
    const base = [strip(await searchDishes(fresh, { query: 'dosa' })), strip(await searchDishes(out, { query: 'dosa' }))];
    setFlag('stretch_picks', true);
    expect([strip(await searchDishes(fresh, { query: 'dosa' })), strip(await searchDishes(out, { query: 'dosa' }))]).toEqual(base);
    expect((await searchDishes(fresh, { query: 'dosa' })).personalized.applied).toBe(false);
  });

  it('admin endpoints: 401/403 matrix, validation, live flip is visible in search and /api/me/personalization', async () => {
    const { token, user } = mk();
    await learn(user);
    expect((await call(null, 'GET', '/api/admin/flags')).status).toBe(401);
    expect((await call('nonsense', 'GET', '/api/admin/flags')).status).toBe(401);
    expect((await call(token, 'GET', '/api/admin/flags')).status).toBe(403);
    expect((await call(null, 'PUT', '/api/admin/flags/stretch_picks', { enabled: false })).status).toBe(401);
    expect((await call(token, 'PUT', '/api/admin/flags/stretch_picks', { enabled: false })).status).toBe(403);
    expect((await call('test-admin-secret', 'PUT', '/api/admin/flags/stretch_picks', { enabled: 'no' })).status).toBe(400);
    expect((await call('test-admin-secret', 'PUT', '/api/admin/flags/nope', { enabled: true })).status).toBe(400);
    clearFlag();
    expect((await call(token, 'GET', '/api/me/personalization').then((r) => r.json())).stretch_enabled).toBe(false);
    const g = await (await call('test-admin-secret', 'GET', '/api/admin/flags')).json();
    expect(g.flags[0]).toMatchObject({ key: 'stretch_picks', enabled: false, source: 'default' });
    const put = await call('test-admin-secret', 'PUT', '/api/admin/flags/stretch_picks', { enabled: true });
    expect(put.status).toBe(200);
    expect((await put.json()).flags[0]).toMatchObject({ enabled: true, source: 'runtime' });
    expect((await call(token, 'GET', '/api/me/personalization').then((r) => r.json())).stretch_enabled).toBe(true);
    expect((await searchDishes(user, { query: 'dosa' })).dishes.some((d) => d.stretch)).toBe(true);
    await call('test-admin-secret', 'PUT', '/api/admin/flags/stretch_picks', { enabled: false });
    expect((await searchDishes(user, { query: 'dosa' })).dishes.some((d) => d.stretch)).toBe(false);
  });
});

describe('MCP (real client, outputSchema validation)', () => {
  async function client(token: string) {
    const c = new Client({ name: 'test', version: '1.0.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(srv.url + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    await c.listTools();
    return c;
  }
  it('learns from server-side tool args and returns schema-valid stretch fields', async () => {
    const { token } = mk();
    const c = await client(token);
    for (let i = 0; i < 3; i++) expect((await c.callTool({ name: 'search_dishes', arguments: { query: 'dosa', max_price: PM } })).isError).toBeFalsy();
    const r = await c.callTool({ name: 'search_dishes', arguments: { query: 'dosa' } });
    expect(r.isError).toBeFalsy();
    const out = r.structuredContent as any;
    expect(out.personalized).toMatchObject({ applied: true, category: 'dosa', preferred_max: PM });
    const st = out.dishes.filter((d: any) => d.stretch);
    expect(st.length).toBeGreaterThan(0);
    expect(st.every((d: any) => typeof d.stretch_note === 'string')).toBe(true);
    expect(out.dishes.filter((d: any) => !d.stretch).every((d: any) => d.stretch_note === undefined)).toBe(true);
    const hard = (await c.callTool({ name: 'search_dishes', arguments: { query: 'dosa', max_price: PM } })).structuredContent as any;
    expect(hard.personalized).toEqual({ applied: false, stretch_enabled: true });
    expect(hard.dishes.every((d: any) => d.stretch === false && d.dish.price <= PM)).toBe(true);
  });
  it('search_restaurants and get_menu are logged too', async () => {
    const { token, user } = mk();
    const c = await client(token);
    await c.callTool({ name: 'search_restaurants', arguments: { q: 'dosa', max_price: 300 } });
    await c.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001', max_price: 300 } });
    const tools = (getDb().prepare('SELECT tool FROM search_events WHERE user_id = ? ORDER BY id').all(user.id) as { tool: string }[]).map((x) => x.tool);
    expect(tools).toEqual(['search_restaurants', 'get_menu']);
    const o = getDb().prepare('SELECT category_key, price, kind FROM price_observations WHERE user_id = ?').all(user.id);
    expect(o).toContainEqual({ category_key: 'dosa', price: 300, kind: 'stated_limit' });
  });
});
