import type { DB } from '../db/connection.js';
import { ENRICH_VERSION } from './config.js';
import type { DishIndex } from './dishIndex.js';
import { baseName, canonicalJson, documentText, payloadFor, sha256, type DishRow, type RestaurantRow } from './documentText.js';
import { textHashFor, vectorsFor, type EmbedStats } from './embedCache.js';
import type { Embedder } from './embedder.js';
import { enrichNames, openRouterTagger, type EnrichSource, type LlmTagger } from './enrich.js';
import { singleFlight } from './lock.js';

export interface SyncDeps { db: DB; index: DishIndex; embedder: Embedder; tagger?: LlmTagger | null }
export interface SyncOptions { force?: boolean; dryRun?: boolean; trigger?: string }
export interface SyncStats {
  scanned: number; skipped: number; embedded: number; upserted: number; payload_updated: number; deleted: number;
  embed_calls: number; tokens_estimate: number; enrich_source: Record<EnrichSource, number>; duration_ms: number;
}
const BATCH = 128;
const emptyStats = (): SyncStats => ({
  scanned: 0, skipped: 0, embedded: 0, upserted: 0, payload_updated: 0, deleted: 0, embed_calls: 0, tokens_estimate: 0,
  enrich_source: { llm: 0, keyword: 0, cache: 0 }, duration_ms: 0,
});
export function addStats(a: SyncStats, b: SyncStats): void {
  for (const k of ['scanned', 'skipped', 'embedded', 'upserted', 'payload_updated', 'deleted', 'embed_calls', 'tokens_estimate'] as const) a[k] += b[k];
  for (const k of ['llm', 'keyword', 'cache'] as const) a.enrich_source[k] += b.enrich_source[k];
}

interface StateRow { dish_id: string; text_hash: string; payload_hash: string }
interface Item { dish: DishRow; text: string; textHash: string; payload: Record<string, unknown>; payloadHash: string }

/** Core per-restaurant reconcile. Callers hold the lock. */
async function reconcile(deps: SyncDeps, restaurantId: string, opts: SyncOptions): Promise<SyncStats> {
  const { db, index, embedder } = deps;
  const stats = emptyStats();
  const t0 = Date.now();
  const startedAt = Date.now();
  const restaurant = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(restaurantId) as RestaurantRow | undefined;
  const dishes = restaurant ? (db.prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY id').all(restaurantId) as DishRow[]) : [];
  const state = new Map((db.prepare('SELECT dish_id, text_hash, payload_hash FROM dish_index_state WHERE restaurant_id = ?').all(restaurantId) as StateRow[]).map((r) => [r.dish_id, r]));
  stats.scanned = dishes.length;

  const tagger = deps.tagger === undefined ? openRouterTagger() : deps.tagger;
  const enr = restaurant
    ? await enrichNames(db, dishes.map((d) => ({ name: baseName(d.name), cuisine: restaurant.cuisine })), opts.dryRun ? null : tagger, !opts.dryRun)
    : { map: new Map(), sources: stats.enrich_source };
  stats.enrich_source = enr.sources;

  const items: Item[] = dishes.map((dish) => {
    const e = enr.map.get(baseName(dish.name))!;
    const text = documentText(dish, restaurant!, e);
    const payload = payloadFor(dish, restaurant!, e.tags);
    return { dish, text, textHash: textHashFor(text, embedder.model, ENRICH_VERSION), payload, payloadHash: sha256(canonicalJson(payload)) };
  });

  const toEmbed: Item[] = [];
  const toPayload: Item[] = [];
  for (const it of items) {
    const s = state.get(it.dish.id);
    if (opts.force || !s || s.text_hash !== it.textHash) toEmbed.push(it);
    else if (s.payload_hash !== it.payloadHash) toPayload.push(it);
    else stats.skipped++;
  }
  const live = new Set(dishes.map((d) => d.id));
  const gone = [...state.keys()].filter((id) => !live.has(id));
  stats.upserted = toEmbed.length;
  stats.payload_updated = toPayload.length;
  stats.deleted = gone.length;

  if (opts.dryRun) {
    // Report distinct texts that are not in the embedding cache; nothing is written.
    const have = db.prepare('SELECT 1 FROM embedding_cache WHERE text_hash = ? AND model = ?');
    const need = new Map(toEmbed.filter((i) => !have.get(i.textHash, embedder.model)).map((i) => [i.textHash, i.text]));
    stats.embedded = need.size;
    stats.tokens_estimate = [...need.values()].reduce((s, t) => s + Math.ceil(t.length / 4), 0);
    stats.duration_ms = Date.now() - t0;
    return stats;
  }

  const es: EmbedStats = { embedCalls: 0, embedded: 0, tokens: 0 };
  const putState = db.prepare(`INSERT INTO dish_index_state (dish_id, restaurant_id, text_hash, payload_hash, embedding_model, status, indexed_at)
    VALUES (?,?,?,?,?, 'indexed', ?) ON CONFLICT(dish_id) DO UPDATE SET restaurant_id=excluded.restaurant_id, text_hash=excluded.text_hash,
    payload_hash=excluded.payload_hash, embedding_model=excluded.embedding_model, status='indexed', indexed_at=excluded.indexed_at`);
  const saveStates = (batch: Item[]) => db.transaction(() => batch.forEach((i) => putState.run(i.dish.id, restaurantId, i.textHash, i.payloadHash, embedder.model, Date.now())))();

  if (toEmbed.length || toPayload.length || gone.length) await index.ensureCollection();
  for (let i = 0; i < toEmbed.length; i += BATCH) {
    const batch = toEmbed.slice(i, i + BATCH);
    const vecs = await vectorsFor(db, embedder, new Map(batch.map((b) => [b.textHash, b.text])), es);
    await index.upsert(batch.map((b) => ({ dishId: b.dish.id, vector: vecs.get(b.textHash)!, payload: b.payload })));
    saveStates(batch); // only after Qdrant has durably acknowledged the batch
  }
  for (let i = 0; i < toPayload.length; i += BATCH) {
    const batch = toPayload.slice(i, i + BATCH);
    await index.setPayloadBatch(batch.map((b) => ({ dishId: b.dish.id, payload: b.payload })));
    saveStates(batch);
  }
  if (gone.length) {
    await index.delete(gone);
    const del = db.prepare('DELETE FROM dish_index_state WHERE dish_id = ?');
    db.transaction(() => gone.forEach((id) => del.run(id)))();
  }
  stats.embedded = es.embedded;
  stats.embed_calls = es.embedCalls;
  stats.tokens_estimate = es.tokens;
  db.prepare('INSERT OR REPLACE INTO restaurant_index_state (restaurant_id, synced_at) VALUES (?,?)').run(restaurantId, startedAt);
  stats.duration_ms = Date.now() - t0;
  return stats;
}

function recorded(db: DB, trigger: string, scope: string, dryRun: boolean | undefined, run: () => Promise<SyncStats>): Promise<SyncStats> {
  const id = dryRun || trigger === 'child' ? null : Number(db.prepare('INSERT INTO sync_runs (trigger, scope, started_at) VALUES (?,?,?)').run(trigger, scope, Date.now()).lastInsertRowid);
  return run().then(
    (s) => { if (id) db.prepare('UPDATE sync_runs SET finished_at = ?, stats = ? WHERE id = ?').run(Date.now(), JSON.stringify(s), id); return s; },
    (e) => { if (id) db.prepare('UPDATE sync_runs SET finished_at = ?, error = ? WHERE id = ?').run(Date.now(), String((e as Error).message), id); throw e; },
  );
}

export function syncRestaurant(deps: SyncDeps, restaurantId: string, opts: SyncOptions = {}): Promise<SyncStats> {
  return singleFlight(deps.db, `restaurant:${restaurantId}`, () =>
    recorded(deps.db, opts.trigger ?? 'manual', `restaurant:${restaurantId}`, opts.dryRun, () => reconcile(deps, restaurantId, opts)));
}

export function syncAll(deps: SyncDeps, opts: SyncOptions & { restaurantId?: string; concurrency?: number } = {}): Promise<SyncStats> {
  if (opts.restaurantId) return syncRestaurant(deps, opts.restaurantId, opts);
  return singleFlight(deps.db, 'all', () => recorded(deps.db, opts.trigger ?? 'manual', 'all', opts.dryRun, async () => {
    const { db } = deps;
    const t0 = Date.now();
    const ids = new Set([
      ...(db.prepare('SELECT id FROM restaurants').all() as { id: string }[]).map((r) => r.id),
      ...(db.prepare('SELECT DISTINCT restaurant_id AS id FROM dish_index_state').all() as { id: string }[]).map((r) => r.id), // removed restaurants
    ]);
    // Tag every distinct dish name once up front so parallel workers only hit the cache.
    let sources: SyncStats['enrich_source'] = { llm: 0, keyword: 0, cache: 0 };
    if (!opts.dryRun) {
      const names = db.prepare('SELECT d.name, r.cuisine FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id').all() as { name: string; cuisine: string }[];
      const tagger = deps.tagger === undefined ? openRouterTagger() : deps.tagger;
      sources = (await enrichNames(db, names.map((n) => ({ name: baseName(n.name), cuisine: n.cuisine })), tagger)).sources;
    }
    const queue = [...ids];
    const total = emptyStats();
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) addStats(total, await syncRestaurant(deps, id, { ...opts, trigger: 'child' }));
    };
    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 3) }, worker));
    if (!opts.dryRun) total.enrich_source = sources;
    total.duration_ms = Date.now() - t0;
    return total;
  }));
}
