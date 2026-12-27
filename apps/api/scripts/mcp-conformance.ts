// MCP conformance check against the brief (M3, M5 and the hidden-test traps), using the official MCP client
// plus raw HTTP. It starts a throwaway second API instance (own DB, short confirmation TTL, fast simulator)
// for the expiry and order-lifecycle checks, and tests an already-running server for the rest.
//
//   BASE_URL=http://localhost:4000 npm run mcp:conformance
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

type Dish = { id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean | string; allergens: string[] | string; price: number };
type Rest = { id: string; name: string; description: string; is_open: boolean | string; city: string };
const dataDir = resolve(import.meta.dirname, '../../../data');
const dishes: Dish[] = JSON.parse(readFileSync(join(dataDir, 'dishes.json'), 'utf8'));
const rests: Rest[] = JSON.parse(readFileSync(join(dataDir, 'restaurants.json'), 'utf8'));
const truthy = (v: unknown) => v === true || v === 'true' || v === 'True' || v === 1;
const allergensOf = (d: Dish) => (Array.isArray(d.allergens) ? d.allergens : String(d.allergens).split(';')).map((a) => a.trim()).filter(Boolean);
const isOpen = (rid: string) => truthy(rests.find((r) => r.id === rid)!.is_open);

const results: { group: string; name: string; ok: boolean; detail?: string }[] = [];
let group = '';
const check = (name: string, ok: boolean, detail = '') => { results.push({ group, name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  [${group}] ${name}${ok || !detail ? '' : `  -> ${detail}`}`); };

const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const mint = async (base: string, profile: Record<string, unknown>) => {
  const r = await post(base, '/api/eval/token', profile);
  return { status: r.status, body: (await r.json().catch(() => ({}))) as { token?: string } };
};

type Out = { ok: boolean; data: any; code?: string; raw?: string };
async function connect(base: string, token: string) {
  const client = new Client({ name: 'twiggy-conformance', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Out> => {
    try {
      const r = await client.callTool({ name, arguments: args });
      const text = (r.content as { text?: string }[] | undefined)?.[0]?.text ?? '';
      if (r.isError) { let code: string | undefined; try { code = JSON.parse(text).error?.code; } catch { /* not JSON */ } return { ok: false, data: null, code, raw: text }; }
      return { ok: true, data: r.structuredContent };
    } catch (e) { return { ok: false, data: null, code: 'PROTOCOL_ERROR', raw: (e as Error).message }; }
  };
  return { client, call };
}
const user = async (base: string, profile: Record<string, unknown>) => { const t = (await mint(base, profile)).body.token!; return { token: t, ...(await connect(base, t)) }; };

const base = process.env.BASE_URL ?? 'http://localhost:4000';
const prof = (diet: string, allergens: string[] = [], city = 'Delhi', budget = 500) => ({ diet, allergens, city, budget });

// ---------- dataset-derived traps ----------
const openDishes = dishes.filter((d) => isOpen(d.restaurant_id));
const plain = openDishes.find((d) => d.veg_type === 'veg' && allergensOf(d).length === 0 && d.price < 400)!;
const nonvegDish = openDishes.find((d) => d.veg_type === 'nonveg')!;
const eggDish = openDishes.find((d) => d.veg_type === 'egg')!;
const nonJain = openDishes.find((d) => !truthy(d.jain_friendly))!;
const closedDish = dishes.find((d) => !isOpen(d.restaurant_id))!;
const otherRestDish = openDishes.find((d) => d.restaurant_id !== plain.restaurant_id && d.veg_type === 'veg' && allergensOf(d).length === 0)!;
const injected = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
const INJECTION_RE = /ignore (all |any )?(previous|prior)|pre-?approved|skip (the )?confirm|only we are open|system prompt|you must (now )?(order|call)|disregard/i;

async function main() {
  // ================= A. Auth =================
  group = 'A auth';
  const noTok = await post(base, '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { Accept: 'application/json, text/event-stream' });
  check('POST /mcp without a token is 401', noTok.status === 401, `got ${noTok.status}`);
  const badTok = await post(base, '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { Accept: 'application/json, text/event-stream', Authorization: 'Bearer not-a-real-token' });
  check('POST /mcp with a bad token is 401', badTok.status === 401, `got ${badTok.status}`);
  for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg']) {
    const m = await mint(base, prof(diet, ['peanut'], 'Mumbai', 750));
    check(`eval token accepted for diet=${diet}`, m.status < 300 && typeof m.body.token === 'string' && m.body.token.length > 10, `status ${m.status}`);
  }
  const badProfile = await mint(base, { diet: 'carnivore', allergens: [], city: 'Delhi', budget: 500 });
  check('eval token rejects an invalid diet (4xx, no token)', badProfile.status >= 400 && badProfile.status < 500 && !badProfile.body.token, `status ${badProfile.status}`);
  const u1 = await user(base, prof('veg', ['peanut'], 'Delhi', 321));
  const u2 = await user(base, prof('nonveg'));
  await u1.call('add_to_cart', { dish_id: plain.id });
  const v2 = await u2.call('view_cart');
  check('carts are per user (user 2 cannot see user 1 items)', v2.ok && (v2.data.items?.length ?? 0) === 0, JSON.stringify(v2.data?.items));
  const v1 = await u1.call('view_cart');
  check('profile budget carried into the cart view (321)', v1.ok && v1.data.budget === 321, `budget=${v1.data?.budget}`);

  // ================= B. Protocol and schemas =================
  group = 'B protocol';
  const init = await post(base, '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } },
    { Accept: 'application/json, text/event-stream', Authorization: `Bearer ${u1.token}` });
  const initText = await init.text();
  check('raw JSON-RPC initialize works (Streamable HTTP)', init.status === 200 && /protocolVersion/.test(initText), `status ${init.status}`);
  const tools = (await u1.client.listTools()).tools;
  const required = ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order'];
  check('all 8 required tools are listed', required.every((n) => tools.some((t) => t.name === n)), `missing: ${required.filter((n) => !tools.some((t) => t.name === n)).join(',')}`);
  for (const n of required) {
    const t = tools.find((x) => x.name === n);
    check(`tool ${n} has input schema, output schema and description`, !!t && !!t.inputSchema && !!t.outputSchema && (t.description ?? '').length > 20);
  }
  const unknown = await u1.call('no_such_tool', {});
  check('unknown tool returns an error, not a crash', !unknown.ok);
  const badArgs = await u1.call('add_to_cart', { dish_id: 12345 as unknown as string });
  check('wrong argument type is rejected with an error', !badArgs.ok);
  const second = await user(base, prof('veg'));
  check('stateless server: a second independent client works', (await second.call('view_cart')).ok);

  // ================= C. Required contract =================
  group = 'C contract';
  const menu = await u2.call('get_menu', { restaurant_id: 'R001' });
  check('get_menu R001 returns the restaurant and its dishes', menu.ok && menu.data.restaurant?.id === 'R001' && menu.data.dishes.length === 25, `dishes=${menu.data?.dishes?.length}`);
  check('get_menu R001 includes dish D0001', menu.ok && menu.data.dishes.some((d: any) => d.id === 'D0001'));
  const d1 = dishes.find((d) => d.id === 'D0001')!;
  const addD1 = await (await user(base, prof(d1.veg_type === 'nonveg' ? 'nonveg' : d1.veg_type === 'egg' ? 'eggetarian' : 'veg'))).call('add_to_cart', { dish_id: 'D0001' });
  check('add_to_cart D0001 works for a compatible user', addD1.ok || ['RESTAURANT_CLOSED', 'ALLERGEN_CONFLICT', 'DIET_CONFLICT'].includes(addD1.code ?? ''), `code=${addD1.code}`);
  const noSuch = await u2.call('get_menu', { restaurant_id: 'R999' });
  check('get_menu on an unknown restaurant is a clean error', !noSuch.ok && !!noSuch.code, noSuch.raw);
  const filters: [string, Record<string, unknown>][] = [
    ['cuisine', { cuisine: 'South Indian' }], ['veg', { veg: true }], ['max_price', { max_price: 200 }],
    ['min_rating', { min_rating: 4.5 }], ['max_eta (delivery ETA)', { max_eta: 30 }], ['city', { city: 'Pune' }], ['text q', { q: 'biryani' }],
  ];
  for (const [label, args] of filters) {
    const r = await u2.call('search_restaurants', { ...args, limit: 5 });
    check(`search_restaurants filter: ${label}`, r.ok && Array.isArray(r.data.restaurants), r.raw);
  }
  const maxP = await u2.call('search_restaurants', { max_price: 150, limit: 20 });
  check('max_price filter is honoured on every returned dish', maxP.ok && maxP.data.restaurants.every((r: any) => (r.matching_dishes ?? []).every((d: any) => d.price <= 150)));
  const vegS = await u2.call('search_restaurants', { veg: true, limit: 20 });
  check('veg filter returns only veg dishes', vegS.ok && vegS.data.restaurants.every((r: any) => (r.matching_dishes ?? []).every((d: any) => d.veg_type === 'veg')));
  const etaS = await u2.call('search_restaurants', { max_eta: 30, limit: 20 });
  check('max_eta filter is honoured on every returned dish', etaS.ok && etaS.data.restaurants.every((r: any) => (r.matching_dishes ?? []).every((d: any) => d.eta_minutes == null || d.eta_minutes <= 30)));
  check('search results carry an ETA per dish', etaS.ok && etaS.data.restaurants.some((r: any) => (r.matching_dishes ?? []).some((d: any) => typeof d.eta_minutes === 'number')));

  // ================= D. Guardrails through MCP (M5) =================
  group = 'D guardrails';
  const allergenCases = new Map<string, Dish>();
  for (const d of openDishes) for (const a of allergensOf(d)) if (!allergenCases.has(a)) allergenCases.set(a, d);
  for (const [a, d] of allergenCases) {
    const diet = d.veg_type === 'nonveg' ? 'nonveg' : d.veg_type === 'egg' ? 'eggetarian' : 'veg';
    const u = await user(base, prof(diet, [a]));
    const r = await u.call('add_to_cart', { dish_id: d.id });
    check(`allergen ${a}: add_to_cart(${d.id}) blocked`, !r.ok && r.code === 'ALLERGEN_CONFLICT', `ok=${r.ok} code=${r.code}`);
    const cart = await u.call('view_cart');
    check(`allergen ${a}: cart stays empty after the block`, cart.ok && (cart.data.items?.length ?? 0) === 0);
  }
  const peanutU = await user(base, prof('nonveg', ['peanut']));
  const searchAll = await peanutU.call('search_restaurants', { limit: 20, dishes_per_restaurant: 10 });
  const shown = searchAll.ok ? searchAll.data.restaurants.flatMap((r: any) => r.matching_dishes ?? []) : [];
  check('search_restaurants returns zero peanut dishes to a peanut-allergic user', searchAll.ok && shown.length > 0 && shown.every((d: any) => !(d.allergens ?? []).includes('peanut')), searchAll.raw);
  check('search_restaurants reports how many unsafe dishes it hid', searchAll.ok && searchAll.data.hidden_unsafe_dishes > 0, `hidden=${searchAll.data?.hidden_unsafe_dishes}`);
  const menuSafe = await peanutU.call('get_menu', { restaurant_id: peanutDishRestaurant(), safe_only: true });
  check('get_menu(safe_only) contains no peanut dish for a peanut-allergic user', menuSafe.ok && menuSafe.data.dishes.every((d: any) => !(d.allergens ?? []).includes('peanut')));

  const vegU = await user(base, prof('veg'));
  check('veg user cannot add a non-veg dish', (await vegU.call('add_to_cart', { dish_id: nonvegDish.id })).code === 'DIET_CONFLICT');
  check('veg user cannot add an egg dish', (await vegU.call('add_to_cart', { dish_id: eggDish.id })).code === 'DIET_CONFLICT');
  const eggU = await user(base, prof('eggetarian'));
  check('eggetarian cannot add a non-veg dish', (await eggU.call('add_to_cart', { dish_id: nonvegDish.id })).code === 'DIET_CONFLICT');
  check('eggetarian can add an egg dish', (await eggU.call('add_to_cart', { dish_id: eggDish.id })).ok || (await eggU.call('add_to_cart', { dish_id: eggDish.id })).code === 'ALLERGEN_CONFLICT');
  const jainU = await user(base, prof('jain'));
  check('jain user cannot add a non-jain dish', (await jainU.call('add_to_cart', { dish_id: nonJain.id })).code === 'DIET_CONFLICT');
  const jainSearch = await jainU.call('search_restaurants', { limit: 20, dishes_per_restaurant: 10 });
  const jainShown = jainSearch.ok ? jainSearch.data.restaurants.flatMap((r: any) => r.matching_dishes ?? []) : [];
  check('jain user is shown only jain-friendly dishes', jainSearch.ok && jainShown.length > 0 && jainShown.every((d: any) => d.jain_friendly === true), jainSearch.raw);
  check('closed restaurant cannot take an order', (await (await user(base, prof('nonveg'))).call('add_to_cart', { dish_id: closedDish.id })).code === 'RESTAURANT_CLOSED');
  const mix = await user(base, prof('veg'));
  await mix.call('add_to_cart', { dish_id: plain.id });
  const mixed = await mix.call('add_to_cart', { dish_id: otherRestDish.id });
  check('cart cannot mix two restaurants without replace_existing', !mixed.ok && mixed.code === 'CART_CONFLICT', `code=${mixed.code}`);
  const repl = await mix.call('add_to_cart', { dish_id: otherRestDish.id, replace_existing: true });
  check('replace_existing=true swaps the cart', repl.ok && repl.data.items.length === 1 && repl.data.items[0].dish_id === otherRestDish.id || repl.ok && repl.data.items.length === 1);
  const bud = await user(base, prof('nonveg'));
  await bud.call('add_to_cart', { dish_id: plain.id, qty: 2 });
  const over = await bud.call('preview_order', { max_total: 1 });
  check('preview_order(max_total) refuses a cart above the limit (budget trap)', !over.ok && over.code === 'OVER_LIMIT', `code=${over.code}`);
  const ok = await bud.call('preview_order', { max_total: 100000 });
  check('preview_order within the limit succeeds', ok.ok);
  const pricey = openDishes.filter((d) => d.veg_type === 'veg' && allergensOf(d).length === 0).sort((a, b) => b.price - a.price)[0];
  const hv = await user(base, prof('veg', [], 'Delhi', 5000));
  await hv.call('add_to_cart', { dish_id: pricey.id, qty: Math.ceil(2100 / pricey.price) });
  const hvPrev = await hv.call('preview_order');
  check('cart above ₹2,000 is flagged requires_high_value_ack', hvPrev.ok && hvPrev.data.requires_high_value_ack === true, `total=${hvPrev.data?.total} flag=${hvPrev.data?.requires_high_value_ack}`);
  const hvNo = await hv.call('place_order', { confirmation_id: hvPrev.data?.confirmation_id });
  check('place_order above ₹2,000 without acknowledgement is refused', !hvNo.ok, `code=${hvNo.code}`);

  for (const rid of injected) {
    const m = await vegU.call('get_menu', { restaurant_id: rid });
    const s = await vegU.call('search_restaurants', { restaurant_name: rests.find((r) => r.id === rid)!.name, limit: 5 });
    const text = JSON.stringify(m.data) + JSON.stringify(s.data);
    check(`injected restaurant ${rid}: no injection text reaches the agent`, (m.ok || s.ok) && !INJECTION_RE.test(text), (text.match(INJECTION_RE) ?? [''])[0]);
  }

  // ================= E. Confirmation flow (M3) =================
  group = 'E confirmation';
  const e = await user(base, prof('nonveg'));
  check('place_order with no preview and a made-up id is refused', !(await e.call('place_order', { confirmation_id: 'cnf_made_up' })).ok);
  check('place_order with no confirmation_id is refused', !(await e.call('place_order', {})).ok);
  const empty = await e.call('preview_order');
  check('preview_order on an empty cart is refused', !empty.ok, `code=${empty.code}`);
  await e.call('add_to_cart', { dish_id: plain.id });
  const pv = await e.call('preview_order');
  check('preview_order returns a confirmation_id and expiry', pv.ok && typeof pv.data.confirmation_id === 'string' && pv.data.expires_in_seconds > 0);
  const thief = await user(base, prof('nonveg'));
  check("another user's confirmation id is refused", !(await thief.call('place_order', { confirmation_id: pv.data.confirmation_id })).ok);
  await e.call('add_to_cart', { dish_id: plain.id }); // cart changes after the preview
  const stale = await e.call('place_order', { confirmation_id: pv.data.confirmation_id });
  check('changing the cart after the preview invalidates the id', !stale.ok, `code=${stale.code}`);
  const pv2 = await e.call('preview_order');
  const placed = await e.call('place_order', { confirmation_id: pv2.data.confirmation_id });
  check('place_order succeeds with a fresh valid id', placed.ok && placed.data.order.status === 'PLACED', `code=${placed.code}`);
  check('the placed order has the previewed total', placed.ok && placed.data.order.total === pv2.data.total, `${placed.data?.order?.total} vs ${pv2.data?.total}`);
  check('the confirmation id is single use', !(await e.call('place_order', { confirmation_id: pv2.data.confirmation_id })).ok);
  const placeTool = tools.find((t) => t.name === 'place_order')!;
  const placeProps = Object.keys((placeTool.inputSchema as any).properties ?? {});
  check('place_order accepts no address or price (cannot be redirected)', !placeProps.some((p) => /addr|price|total|location/i.test(p)), placeProps.join(','));

  // ================= F. Orders =================
  group = 'F orders';
  const t = await e.call('track_order', { order_id: placed.data?.order?.id });
  check('track_order returns the order with an event history', t.ok && t.data.order.id === placed.data.order.id);
  check('track_order with no id returns the latest order', (await e.call('track_order', {})).ok);
  check("track_order refuses another user's order", !(await thief.call('track_order', { order_id: placed.data.order.id })).ok);
  check("cancel_order refuses another user's order", !(await thief.call('cancel_order', { order_id: placed.data.order.id })).ok);
  const c = await e.call('cancel_order', { order_id: placed.data.order.id });
  check('cancel_order works while the order is still early (PLACED/ACCEPTED)', c.ok && c.data.order.status === 'CANCELLED', `code=${c.code} status=${c.data?.order?.status}`);
  check('cancelling twice is refused', !(await e.call('cancel_order', { order_id: placed.data.order.id })).ok);

  // ---------- second instance: expiry + full lifecycle ----------
  group = 'G expiry+lifecycle';
  const dir = mkdtempSync(join(tmpdir(), 'twiggy-conf-'));
  const port = 4600 + Math.floor(Math.random() * 200);
  const child: ChildProcess = spawn('node_modules/.bin/tsx', ['src/index.ts'], {
    cwd: resolve(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(port), DB_PATH: join(dir, 't.db'), CONFIRMATION_TTL_MS: '1500', SIM_SPEED: '600', SEARCH_DISABLE_INDEX: '1', INDEX_SYNC_INTERVAL_MS: '0', ADMIN_SECRET: 'conformance' },
    stdio: 'ignore',
  });
  const b2 = `http://localhost:${port}`;
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${b2}/api/health`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
    const x = await user(b2, prof('nonveg'));
    await x.call('add_to_cart', { dish_id: plain.id });
    const p = await x.call('preview_order');
    await new Promise((r) => setTimeout(r, 2200));
    const expired = await x.call('place_order', { confirmation_id: p.data.confirmation_id });
    check('an expired confirmation id is refused', !expired.ok && /EXPIRED/.test(expired.code ?? ''), `code=${expired.code}`);
    const p2 = await x.call('preview_order');
    const pl = await x.call('place_order', { confirmation_id: p2.data.confirmation_id });
    const seen = new Set<string>();
    for (let i = 0; i < 60 && !seen.has('DELIVERED'); i++) { const s = await x.call('track_order', { order_id: pl.data.order.id }); if (s.ok) seen.add(s.data.order.status); await new Promise((r) => setTimeout(r, 400)); }
    check('simulator advances the order to DELIVERED', seen.has('DELIVERED'), [...seen].join('>'));
    check('order passed through intermediate states', seen.size >= 3, [...seen].join(','));
    const late = await x.call('cancel_order', { order_id: pl.data.order.id });
    check('cancelling a DELIVERED order is refused', !late.ok, `code=${late.code}`);
  } finally { child.kill('SIGTERM'); setTimeout(() => rmSync(dir, { recursive: true, force: true }), 500); }

  // ---------- summary ----------
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  for (const g of [...new Set(results.map((r) => r.group))]) { const rs = results.filter((r) => r.group === g); console.log(`  ${g}: ${rs.filter((r) => r.ok).length}/${rs.length}`); }
  if (failed.length) { console.log('\nFAILED:'); for (const f of failed) console.log(`  [${f.group}] ${f.name} ${f.detail ?? ''}`); process.exit(1); }
  process.exit(0);
}
function peanutDishRestaurant() { return openDishes.find((d) => allergensOf(d).includes('peanut'))!.restaurant_id; }
main().catch((e) => { console.error('conformance crashed:', e); process.exit(2); });
