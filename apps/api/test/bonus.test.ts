import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseQuery } from '../src/search/queryText.js';
import { freshDb, listen } from './helpers.js';

let srv: Awaited<ReturnType<typeof listen>>;
beforeAll(async () => { freshDb(); srv = await listen(); });
afterAll(async () => { await srv.close(); });

const post = (path: string, body: unknown, token?: string) =>
  fetch(srv.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const get = (path: string, token?: string) =>
  fetch(srv.url + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
const del = (path: string, token?: string) =>
  fetch(srv.url + path, { method: 'DELETE', headers: token ? { Authorization: `Bearer ${token}` } : {} });

describe('Hinglish query parsing', () => {
  it('expands common Hinglish food and spice terms', () => {
    const spicy = parseQuery('kuch teekha mirchi bhejo');
    expect(spicy.wantsSpicy).toBe(true);
    expect(spicy.tags).toContain('spicy-forward');

    const mild = parseQuery('kam teekha khana');
    expect(mild.wantsMild).toBe(true);
    expect(mild.wantsSpicy).toBe(false);

    expect(parseQuery('subah ka nashta').tags).toContain('breakfast');
    expect(parseQuery('dophar ka khana').tags).toContain('lunch');
    expect(parseQuery('raat ka khana').tags).toContain('dinner');
    expect(parseQuery('kuch meetha').tags).toContain('sweet');
  });
});

describe('Time-of-day and weather suggestions', () => {
  it('returns only safe dishes from open restaurants for the user profile', async () => {
    const { token } = await (await post('/api/eval/token', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 300 })).json();
    const breakfast = await (await get('/api/suggestions?hour=8&weather=hot&limit=6', token)).json();
    expect(breakfast.meal_period).toBe('breakfast');
    expect(breakfast.weather).toBe('hot');
    expect(breakfast.dishes.length).toBeGreaterThan(0);
    for (const d of breakfast.dishes) {
      expect(d.safe_for_you).toBe(true);
      expect(d.veg_type).toBe('veg');
      expect(d.allergens).not.toContain('peanut');
      expect(d.restaurant_open).toBe(true);
    }

    const rainy = await (await get('/api/suggestions?hour=17&weather=rainy&limit=4', token)).json();
    expect(rainy.meal_period).toBe('evening_snack');
    expect(rainy.subtitle).toMatch(/rainy/i);
  });
});

describe('Group orders', () => {
  it('lets friends add safe items via shared link and lets host import into cart', async () => {
    const host = await (await post('/api/eval/token', { diet: 'nonveg', allergens: [], city: 'Bengaluru', name: 'Asha' })).json();
    const other = await (await post('/api/eval/token', { diet: 'nonveg', allergens: [], city: 'Bengaluru', name: 'Other' })).json();

    // Closed restaurant R013 cannot start a group order
    expect((await post('/api/group-orders', { restaurant_id: 'R013' }, host.token)).status).toBe(409);

    const createdRes = await post('/api/group-orders', { restaurant_id: 'R001', title: 'Team Lunch' }, host.token);
    expect(createdRes.status).toBe(201);
    const created = await createdRes.json();
    expect(created.code).toMatch(/^grp_/);
    expect(created.is_host).toBe(true);

    const vegDish = created.menu.find((d: any) => d.veg_type === 'veg');
    const unsafeCandidate = created.menu.find((d: any) => d.veg_type === 'nonveg' || d.allergens.length > 0);
    expect(vegDish).toBeTruthy();

    // Friend can add a safe dish without logging in
    const addedRes = await post(`/api/group-orders/${created.code}/items`, {
      participant_name: 'Priya',
      dish_id: vegDish.id,
      qty: 2,
      diet: 'veg',
      allergens: [],
    });
    expect(addedRes.status).toBe(201);
    const added = await addedRes.json();
    expect(added.total).toBe(vegDish.price * 2);
    expect(added.participants[0]).toMatchObject({ name: 'Priya', item_count: 2 });

    // Friend's own diet/allergen guardrails block unsafe items
    if (unsafeCandidate) {
      const blocked = await post(`/api/group-orders/${created.code}/items`, {
        participant_name: 'Ravi',
        dish_id: unsafeCandidate.id,
        diet: 'veg',
        allergens: unsafeCandidate.allergens,
      });
      expect(blocked.status).toBe(409);
      const err = await blocked.json();
      expect(['ALLERGEN_CONFLICT', 'DIET_CONFLICT']).toContain(err.error.code);
    }

    // Wrong dish restaurant is rejected
    expect((await post(`/api/group-orders/${created.code}/items`, { participant_name: 'Priya', dish_id: 'D0026' })).status).toBe(409);

    // Non-host cannot import or delete someone else's item
    expect((await post(`/api/group-orders/${created.code}/import`, {}, other.token)).status).toBe(403);
    const itemId = added.items[0].id;
    expect((await del(`/api/group-orders/${created.code}/items/${itemId}?participant_name=Stranger`)).status).toBe(403);

    // Host imports into their cart and can preview via standard flow
    const impRes = await post(`/api/group-orders/${created.code}/import`, {}, host.token);
    expect(impRes.status).toBe(200);
    expect((await impRes.json()).status).toBe('IMPORTED');

    const cart = await (await get('/api/cart', host.token)).json();
    expect(cart.items[0]).toMatchObject({ dish_id: vegDish.id, qty: 2 });
    expect((await post(`/api/group-orders/${created.code}/items`, { participant_name: 'Late', dish_id: vegDish.id })).status).toBe(409);
  });
});

it('a guest needs their private key to remove an item, even with the correct display name', async () => {
  const host = await (await post('/api/eval/token', {})).json();
  const { code } = await (await post('/api/group-orders', { restaurant_id: 'R001' }, host.token)).json();
  const path = '/api/group-orders/' + code + '/items';
  const headers = { 'X-Group-Key': 'b'.repeat(48), 'Content-Type': 'application/json' };
  const add = (qty: number) => fetch(srv.url + path, { method: 'POST', headers,
    body: JSON.stringify({ dish_id: 'D0001', participant_name: 'Priya', qty }) });
  const item = (await (await add(20)).json()).items[0];
  expect(item.can_remove).toBe(true);
  expect(item.allergens).toBeUndefined();
  const remove = path + '/' + item.id;
  expect((await del(remove + '?participant_name=Priya')).status).toBe(403);
  expect((await add(20)).status).toBe(201);
  expect((await add(20)).status).toBe(400);
  expect((await fetch(srv.url + remove, { method: 'DELETE', headers })).status).toBe(200);
});
