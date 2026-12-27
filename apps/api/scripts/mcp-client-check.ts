// End-to-end check of a RUNNING server with the official MCP client.
// Usage: BASE_URL=http://localhost:4000 npm run mcp:check
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const base = process.env.BASE_URL ?? 'http://localhost:4000';
const tokRes = await fetch(`${base}/api/eval/token`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }),
});
const { token } = (await tokRes.json()) as { token: string };
const client = new Client({ name: 'twiggy-check', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await client.callTool({ name, arguments: args });
  console.log(`> ${name}(${JSON.stringify(args)}) ${r.isError ? 'ERROR' : 'ok'}`);
  return (r.isError ? JSON.parse((r.content as { text: string }[])[0].text) : r.structuredContent) as any;
};
console.log('tools:', (await client.listTools()).tools.map((t) => t.name).join(', '));
const s = await call('search_restaurants', { veg: true, max_price: 300, spice_min: 3, max_eta: 45, limit: 3 });
const dish = s.restaurants[0].matching_dishes[0];
console.log('  picked', dish.id, dish.name, dish.price, 'eta', dish.eta_minutes);
console.log('  closed ->', (await call('add_to_cart', { dish_id: 'D0301' })).error.code);
await call('add_to_cart', { dish_id: dish.id });
const prev = await call('preview_order');
console.log('  total', prev.total, 'confirmation', prev.confirmation_id);
console.log('  bogus id ->', (await call('place_order', { confirmation_id: 'cnf_bogus' })).error.code);
const placed = await call('place_order', { confirmation_id: prev.confirmation_id });
console.log('  order', placed.order.id, placed.order.status);
console.log('  reuse ->', (await call('place_order', { confirmation_id: prev.confirmation_id })).error.code);
console.log('  status', (await call('track_order', {})).order.status);
console.log('  cancel ->', (await call('cancel_order', { order_id: placed.order.id })).order.status);
await client.close();
