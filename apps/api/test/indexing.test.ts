import { beforeEach, describe, expect, it } from 'vitest';
import type { DB } from '../src/db/connection.js';
import { InMemoryDishIndex } from '../src/indexing/dishIndex.js';
import { baseName, canonicalJson, documentText } from '../src/indexing/documentText.js';
import { FakeEmbedder } from '../src/indexing/embedder.js';
import { keywordTag, type LlmTagger } from '../src/indexing/enrich.js';
import { syncAll, syncRestaurant, type SyncDeps } from '../src/indexing/sync.js';
import { freshDb } from './helpers.js';

let db: DB;
let index: InMemoryDishIndex;
let embedder: FakeEmbedder;
let deps: SyncDeps;
const R = 'R001';
const dishIds = () => (db.prepare('SELECT id FROM dishes WHERE restaurant_id = ? ORDER BY id').all(R) as { id: string }[]).map((r) => r.id);
const stateCount = () => (db.prepare('SELECT COUNT(*) n FROM dish_index_state WHERE restaurant_id = ?').get(R) as { n: number }).n;

beforeEach(() => {
  db = freshDb();
  index = new InMemoryDishIndex();
  embedder = new FakeEmbedder();
  deps = { db, index, embedder, tagger: null };
});

describe('document text', () => {
  it('strips size suffixes and excludes price/rating', () => {
    expect(baseName('Masala Dosa (Large)')).toBe('Masala Dosa');
    const d = db.prepare('SELECT * FROM dishes WHERE restaurant_id = ? LIMIT 1').get(R) as never;
    const r = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(R) as never;
    const text = documentText(d, r, keywordTag({ name: 'Masala Dosa', cuisine: 'South Indian' }));
    expect(text).not.toMatch(/\d{3}/);
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
  });
});

describe('syncRestaurant', () => {
  it('indexes once, then skips everything with 0 embeds', async () => {
    const first = await syncRestaurant(deps, R);
    expect(first.upserted).toBe(dishIds().length);
    expect(first.embedded).toBeGreaterThan(0);
    expect(index.points.size).toBe(dishIds().length);
    const calls = embedder.calls;
    const second = await syncRestaurant(deps, R);
    expect(second).toMatchObject({ embedded: 0, upserted: 0, payload_updated: 0, deleted: 0, skipped: dishIds().length });
    expect(embedder.calls).toBe(calls);
  });

  it('identical text across dishes is embedded once', async () => {
    const first = await syncRestaurant(deps, R);
    expect(first.embedded).toBeLessThan(first.upserted); // duplicate dishes share a text hash
    expect(embedder.textsEmbedded).toBe(first.embedded);
  });

  it('renamed dish embeds exactly one', async () => {
    await syncRestaurant(deps, R);
    const id = dishIds()[0];
    db.prepare('UPDATE dishes SET name = ? WHERE id = ?').run('Zucchini Moussaka Surprise', id);
    const s = await syncRestaurant(deps, R);
    expect(s.embedded).toBe(1);
    expect(s.upserted).toBe(1);
    expect(index.points.get(id)!.payload.base_name).toBe('Zucchini Moussaka Surprise');
  });

  it('price-only change updates payload without embedding', async () => {
    await syncRestaurant(deps, R);
    const id = dishIds()[0];
    db.prepare('UPDATE dishes SET price = price + 50 WHERE id = ?').run(id);
    const before = embedder.textsEmbedded;
    const s = await syncRestaurant(deps, R);
    expect(s).toMatchObject({ embedded: 0, upserted: 0, payload_updated: 1 });
    expect(embedder.textsEmbedded).toBe(before);
    const price = (db.prepare('SELECT price FROM dishes WHERE id = ?').get(id) as { price: number }).price;
    expect(index.points.get(id)!.payload.price).toBe(price);
  });

  it('deleted dish is removed from index and state', async () => {
    await syncRestaurant(deps, R);
    const id = dishIds()[0];
    const n = stateCount();
    db.prepare('DELETE FROM dishes WHERE id = ?').run(id);
    const s = await syncRestaurant(deps, R);
    expect(s.deleted).toBe(1);
    expect(index.points.has(id)).toBe(false);
    expect(stateCount()).toBe(n - 1);
  });

  it('closing a restaurant updates all its dish payloads without embedding', async () => {
    await syncRestaurant(deps, R);
    db.prepare('UPDATE restaurants SET is_open = 0 WHERE id = ?').run(R);
    const before = embedder.textsEmbedded;
    const s = await syncRestaurant(deps, R);
    expect(s.payload_updated).toBe(dishIds().length);
    expect(s.embedded).toBe(0);
    expect(embedder.textsEmbedded).toBe(before);
    expect([...index.points.values()].every((p) => p.payload.is_open === false)).toBe(true);
  });

  it('reuses the enrichment cache on rerun', async () => {
    let calls = 0;
    const tagger: LlmTagger = async (items) => {
      calls++;
      return Object.fromEntries(items.map((i) => [i.name, { tags: ['light'], description: 'a dish' }]));
    };
    const d2 = { ...deps, tagger };
    const first = await syncRestaurant(d2, R);
    expect(first.enrich_source.llm).toBeGreaterThan(0);
    expect(calls).toBe(1);
    const second = await syncRestaurant(d2, R, { force: true });
    expect(second.enrich_source).toMatchObject({ llm: 0, keyword: 0 });
    expect(second.enrich_source.cache).toBeGreaterThan(0);
    expect(calls).toBe(1);
    expect(second.embedded).toBe(0); // force re-upserts but the embedding cache avoids API calls
  });

  it('dry run writes nothing', async () => {
    const s = await syncRestaurant(deps, R, { dryRun: true });
    expect(s.upserted).toBe(dishIds().length);
    expect(s.embedded).toBeGreaterThan(0);
    expect(embedder.calls).toBe(0);
    expect(index.points.size).toBe(0);
    expect(stateCount()).toBe(0);
    expect((db.prepare('SELECT COUNT(*) n FROM embedding_cache').get() as { n: number }).n).toBe(0);
    expect((db.prepare('SELECT COUNT(*) n FROM enrich_cache').get() as { n: number }).n).toBe(0);
    expect((db.prepare('SELECT COUNT(*) n FROM sync_runs').get() as { n: number }).n).toBe(0);
  });

  it('concurrent calls for the same scope share one run', async () => {
    const [a, b] = await Promise.all([syncRestaurant(deps, R), syncRestaurant(deps, R)]);
    expect(a).toBe(b);
    expect((db.prepare('SELECT COUNT(*) n FROM sync_runs').get() as { n: number }).n).toBe(1);
  });

  it('records a sync_runs row with stats', async () => {
    await syncRestaurant(deps, R);
    const row = db.prepare('SELECT stats, finished_at FROM sync_runs').get() as { stats: string; finished_at: number };
    expect(JSON.parse(row.stats).scanned).toBe(dishIds().length);
    expect(row.finished_at).toBeGreaterThan(0);
  });
});

describe('syncAll', () => {
  it('syncs every restaurant with a single run row, and removes dishes of vanished restaurants', async () => {
    db.pragma('foreign_keys = OFF');
    const s = await syncAll(deps, { concurrency: 4 });
    expect(s.scanned).toBe(3000);
    expect(index.points.size).toBe(3000);
    expect((db.prepare("SELECT COUNT(*) n FROM sync_runs").get() as { n: number }).n).toBe(1);
    db.prepare('DELETE FROM dishes WHERE restaurant_id = ?').run('R002');
    db.prepare('DELETE FROM restaurants WHERE id = ?').run('R002');
    const s2 = await syncAll(deps);
    expect(s2.embedded).toBe(0);
    expect(s2.deleted).toBeGreaterThan(0);
    expect(await index.listIds('R002')).toEqual([]);
  });
});
