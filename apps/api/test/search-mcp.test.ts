import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryDishIndex } from '../src/indexing/dishIndex.js';
import { FakeEmbedder } from '../src/indexing/embedder.js';
import { syncAll } from '../src/indexing/sync.js';
import { setSearchDeps } from '../src/search/deps.js';
import { freshDb, listen, mkUser } from './helpers.js';

let srv: Awaited<ReturnType<typeof listen>>;
beforeAll(async () => {
  const db = freshDb();
  const index = new InMemoryDishIndex();
  const embedder = new FakeEmbedder();
  await syncAll({ db, index, embedder, tagger: null });
  setSearchDeps({ index, embedder });
  srv = await listen();
});
afterAll(async () => { setSearchDeps(undefined); await srv.close(); });

async function client(token: string) {
  const c = new Client({ name: 'test', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(srv.url + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  await c.listTools(); // caches output validators so callTool validates structuredContent against outputSchema
  return c;
}

describe('search_dishes over real MCP', () => {
  it('is advertised read-only with input and output schemas', async () => {
    const { token } = mkUser();
    const t = (await (await client(token)).listTools()).tools.find((x) => x.name === 'search_dishes')!;
    expect(t.annotations?.readOnlyHint).toBe(true);
    expect(t.outputSchema).toBeTruthy();
    expect(Object.keys(t.inputSchema.properties!)).toEqual(expect.arrayContaining(['query', 'max_price', 'exclude_dish_ids', 'tags']));
  });

  it('output validates against the schema and contains only declared fields', async () => {
    const { token } = mkUser({ city: 'Hyderabad', allergens: ['dairy'] });
    const c = await client(token);
    const r = await c.callTool({ name: 'search_dishes', arguments: { query: 'biryani', max_price: 400, limit: 5 } });
    expect(r.isError).toBeFalsy();
    const out = r.structuredContent as any;
    expect(out.dishes.length).toBeGreaterThan(0);
    expect(Object.keys(out).sort()).toEqual(['applied_filters', 'dishes', 'hidden_unsafe_count', 'notes', 'personalized', 'relaxed', 'source', 'total_considered']);
    expect(Object.keys(out.personalized).sort()).toEqual(['applied', 'stretch_enabled']);
    expect(Object.keys(out.dishes[0]).sort()).toEqual(['blocked_reason', 'dish', 'eta_minutes', 'restaurant', 'safe_for_you', 'stretch', 'why']);
    expect(Object.keys(out.dishes[0].dish)).not.toContain('updated_at');
    expect(out.dishes.every((d: any) => !d.dish.allergens.includes('dairy') && d.dish.price <= 400)).toBe(true);
  });

  it('unknown city returns a structured VALIDATION_ERROR', async () => {
    const { token } = mkUser();
    const r = await (await client(token)).callTool({ name: 'search_dishes', arguments: { query: 'dosa', city: 'Atlantis' } });
    expect(r.isError).toBe(true);
    expect(JSON.parse((r.content as any)[0].text).error.code).toBe('VALIDATION_ERROR');
  });

  it('REST wrapper uses the same pipeline and needs a bearer token', async () => {
    const { token } = mkUser({ city: 'Hyderabad' });
    expect((await fetch(`${srv.url}/api/search/dishes?q=biryani`)).status).toBe(401);
    const res = await fetch(`${srv.url}/api/search/dishes?q=biryani&max_price=300&limit=4&tags=`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.dishes.length).toBeGreaterThan(0);
    expect(body.dishes.every((d: any) => d.dish.price <= 360)).toBe(true);
  });
});
