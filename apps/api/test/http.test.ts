import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tick } from '../src/simulator.js';
import { freshDb, listen } from './helpers.js';

let srv: Awaited<ReturnType<typeof listen>>;
beforeAll(async () => { freshDb(); process.env.SIM_SPEED = '60'; srv = await listen(); });
afterAll(async () => { await srv.close(); });

const post = (path: string, body: unknown, token?: string) =>
  fetch(srv.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const get = (path: string, token?: string) => fetch(srv.url + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

async function mcp(token: string) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(srv.url + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  await client.listTools(); // caches output validators: the client then validates every structuredContent
  return client;
}
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await c.callTool({ name, arguments: args });
  const text = ((r.content as { type: string; text?: string }[])[0]?.text) ?? '{}';
  return { isError: !!r.isError, data: (r.isError ? JSON.parse(text) : r.structuredContent) as any };
};

describe('REST', () => {
  it('signup, login, profile, cart', async () => {
    const s = await post('/api/auth/signup', { email: 'A@x.com', password: 'secret1', name: 'A', city: 'pune', diet: 'vegetarian', allergens: ['Peanuts'], budget: 400 });
    expect(s.status).toBe(201);
    const { token, user } = await s.json();
    expect(user).toMatchObject({ city: 'Pune', diet: 'veg', allergens: ['peanut'], budget: 400 });
    expect(user.lat).toBeTypeOf('number');
    expect((await post('/api/auth/signup', { email: 'a@x.com', password: 'secret1' })).status).toBe(409);
    expect((await post('/api/auth/login', { email: 'a@x.com', password: 'bad' })).status).toBe(401);
    const l = await (await post('/api/auth/login', { email: 'a@x.com', password: 'secret1' })).json();
    expect(l.user.id).toBe(user.id);
    expect((await get('/api/me')).status).toBe(401);
    const put = await fetch(srv.url + '/api/me', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${l.token}` }, body: JSON.stringify({ address_text: '12 MG Road', diet: 'jain', budget: 900 }) });
    expect((await put.json()).user).toMatchObject({ address_text: '12 MG Road', diet: 'jain', budget: 900 });
    expect((await (await get('/api/cart', token)).json()).items).toEqual([]);
    expect((await fetch(srv.url + '/api/me', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ diet: 'carnivore' }) })).status).toBe(400);

    // MCP token minting and server-side logout revocation
    const mcpTok = await (await post('/api/me/mcp-token', {}, l.token)).json();
    expect(mcpTok.token).toMatch(/^tw_/);
    expect((await get('/api/me', mcpTok.token)).status).toBe(200);
    const out = await post('/api/auth/logout', {}, l.token);
    expect(out.status).toBe(200);
    expect((await out.json()).revoked).toBe(true);
    expect((await get('/api/me', l.token)).status).toBe(401);
    expect((await get('/api/me', mcpTok.token)).status).toBe(200); // dedicated MCP token remains valid until revoked
    expect((await (await post('/api/auth/logout', {}, mcpTok.token)).json()).revoked).toBe(true);
    expect((await get('/api/me', mcpTok.token)).status).toBe(401);
  });

  it('eval token creates a fresh user inside the given city', async () => {
    const r = await post('/api/eval/token', { diet: 'jain', allergens: ['gluten'], city: 'Chennai', budget: 500 });
    const { token } = await r.json();
    expect(token).toMatch(/^tw_/);
    const me = (await (await get('/api/me', token)).json()).user;
    expect(me).toMatchObject({ diet: 'jain', allergens: ['gluten'], city: 'Chennai', budget: 500 });
    expect(me.lat).toBeGreaterThan(12.5); expect(me.lat).toBeLessThan(13.5);
    const other = await (await post('/api/eval/token', { diet: 'jain', city: 'Chennai' })).json();
    expect((await (await get('/api/me', other.token)).json()).user.id).not.toBe(me.id);
  });

  it('restaurants and menu endpoints', async () => {
    const { token } = await (await post('/api/eval/token', { diet: 'veg', allergens: ['dairy'], city: 'Bengaluru' })).json();
    const list = await (await get('/api/restaurants?cuisine=south&veg=true&max_price=400&limit=3', token)).json();
    expect(list.restaurants.length).toBeGreaterThan(0);
    const menu = await (await get('/api/restaurants/R001/menu', token)).json();
    expect(menu.dishes).toHaveLength(25);
    expect((await get('/api/restaurants/R999/menu')).status).toBe(404);
  });
});

describe('MCP over HTTP with a real SDK client', () => {
  it('rejects missing or bad tokens', async () => {
    const r = await fetch(srv.url + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: '{}' });
    expect(r.status).toBe(401);
    expect((await fetch(srv.url + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer nope', 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(401);
  });

  it('lists tools with input and output schemas', async () => {
    const { token } = await (await post('/api/eval/token', { diet: 'veg', city: 'Bengaluru' })).json();
    const c = await mcp(token);
    const { tools } = await c.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order']) expect(names).toContain(n);
    for (const t of tools) { expect(t.inputSchema.type).toBe('object'); expect(t.outputSchema).toBeTruthy(); }
    await c.close();
  });

  it('full ordering flow, error codes, SSE tracking and isolation', async () => {
    const { token } = await (await post('/api/eval/token', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 })).json();
    const other = await (await post('/api/eval/token', { diet: 'nonveg', city: 'Bengaluru' })).json();
    const c = await mcp(token);

    const s = await call(c, 'search_restaurants', { veg: true, max_price: 300, spice_min: 3, limit: 5 });
    expect(s.isError).toBe(false);
    const dish = s.data.restaurants[0].matching_dishes[0];
    expect(dish.safe_for_you).toBe(true);

    const menu = await call(c, 'get_menu', { restaurant_id: 'R001' });
    const unsafe = menu.data.dishes.find((d: any) => !d.safe_for_you);
    const bad = await call(c, 'add_to_cart', { dish_id: unsafe.id });
    expect(bad.isError).toBe(true);
    expect(['ALLERGEN_CONFLICT', 'DIET_CONFLICT']).toContain(bad.data.error.code);

    const closed = await call(c, 'add_to_cart', { dish_id: 'D0301' }); // R013 is closed (25 dishes each: D0301..D0325)
    expect(closed.data.error.code).toBe('RESTAURANT_CLOSED');

    expect((await call(c, 'place_order', { confirmation_id: 'cnf_fake' })).data.error.code).toBe('CONFIRMATION_NOT_FOUND');
    expect((await call(c, 'preview_order')).data.error.code).toBe('CART_EMPTY');

    const added = await call(c, 'add_to_cart', { dish_id: dish.id, qty: 2 });
    expect(added.data.items[0].qty).toBe(2);
    expect((await call(c, 'view_cart')).data.total).toBe(dish.price * 2);
    const prev = await call(c, 'preview_order');
    expect(prev.data.confirmation_id).toMatch(/^cnf_/);

    // another user's token cannot use it, and sees an empty cart
    const c2 = await mcp(other.token);
    expect((await call(c2, 'view_cart')).data.items).toEqual([]);
    expect((await call(c2, 'place_order', { confirmation_id: prev.data.confirmation_id })).data.error.code).toBe('CONFIRMATION_NOT_FOUND');

    const placed = await call(c, 'place_order', { confirmation_id: prev.data.confirmation_id });
    expect(placed.isError).toBe(false);
    const id = placed.data.order.id;
    expect(placed.data.order.status).toBe('PLACED');
    expect((await call(c2, 'track_order', { order_id: id })).data.error.code).toBe('ORDER_NOT_FOUND');

    // SSE
    const sse = await fetch(`${srv.url}/api/orders/${id}/stream?token=${token}`);
    expect(sse.headers.get('content-type')).toContain('text/event-stream');
    const reader = sse.body!.getReader();
    const dec = new TextDecoder();
    let text = '';
    const t0 = new Date(placed.data.order.placed_at).getTime();
    const driver = setTimeout(() => tick(t0 + 10 * 3600_000), 100);
    while (!text.includes('"status":"DELIVERED"')) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); }
    clearTimeout(driver);
    expect(text).toContain('event: snapshot');
    expect(text).toContain('event: status');
    expect(text).toContain('OUT_FOR_DELIVERY');
    expect((await call(c, 'track_order')).data.order.status).toBe('DELIVERED');
    expect((await call(c, 'cancel_order', { order_id: id })).data.error.code).toBe('CANCEL_NOT_ALLOWED');
    expect((await (await get('/api/orders', token)).json()).orders).toHaveLength(1);
    expect((await get(`/api/orders/${id}/stream`, other.token)).status).toBe(404);
    await c.close(); await c2.close();
  });
});

it('MCP can add per-order restrictions but never weaken the profile', async () => {
  const { token } = await (await post('/api/eval/token', { diet: 'veg' })).json();
  const c = await mcp(token);
  try {
    const add = (dish_id: string, more: object) => call(c, 'add_to_cart', { dish_id, ...more });
    expect((await add('D0002', { requested_diet: 'nonveg' })).data.error.code).toBe('DIET_CONFLICT');
    for (const dish of ['D0010', 'D0003']) {
      expect((await add(dish, { avoid_allergens: ['nuts'] })).data.error.code).toBe('ALLERGEN_CONFLICT');
    }
    expect((await add('D0001', { max_total: 300 })).data.error.code).toBe('OVER_LIMIT');
    expect((await call(c, 'view_cart')).data.items).toEqual([]);
    expect((await add('D0010', {})).isError).toBe(false);
    expect((await call(c, 'preview_order', { avoid_allergens: ['peanuts'] })).data.error.code).toBe('ALLERGEN_CONFLICT');
  } finally { await c.close(); }
});
