import { QdrantClient } from '@qdrant/js-client-rest';
import { AppError } from '../services/errors.js';
import { EMBEDDING_DIMS, getConfig } from './config.js';
import { dishIdFor, pointIdFor, type DebugFilters, type DebugHit, type DishIndex, type HardFilter, type IndexPoint, type SearchRequest, type SearchResult } from './dishIndex.js';

type Schema = 'keyword' | 'bool' | 'integer' | 'float';
const PAYLOAD_INDEXES: Record<string, Schema> = {
  restaurant_id: 'keyword', city: 'keyword', is_open: 'bool', veg_type: 'keyword', jain_friendly: 'bool',
  spice_level: 'integer', price: 'float', rating: 'float', prep_minutes: 'integer',
  allergens: 'keyword', cuisine: 'keyword', tags: 'keyword',
};
/** Full-text payload indexes for the lexical branch of search_dishes. */
const TEXT_INDEXES = ['base_name'];
type Cond = Record<string, unknown>;
export function hardFilterToQdrant(f: HardFilter): { must: Cond[]; must_not: Cond[] } {
  const must: Cond[] = [];
  const must_not: Cond[] = [];
  if (f.city !== undefined) must.push({ key: 'city', match: { value: f.city } });
  if (f.is_open !== undefined) must.push({ key: 'is_open', match: { value: f.is_open } });
  if (f.veg_types) must.push({ key: 'veg_type', match: { any: f.veg_types } });
  if (f.jain_friendly !== undefined) must.push({ key: 'jain_friendly', match: { value: f.jain_friendly } });
  if (f.exclude_allergens?.length) must_not.push({ key: 'allergens', match: { any: f.exclude_allergens } });
  if (f.max_price !== undefined) must.push({ key: 'price', range: { lte: f.max_price } });
  if (f.min_rating !== undefined) must.push({ key: 'rating', range: { gte: f.min_rating } });
  if (f.spice_min !== undefined || f.spice_max !== undefined) {
    must.push({ key: 'spice_level', range: { ...(f.spice_min !== undefined ? { gte: f.spice_min } : {}), ...(f.spice_max !== undefined ? { lte: f.spice_max } : {}) } });
  }
  if (f.max_prep !== undefined) must.push({ key: 'prep_minutes', range: { lte: f.max_prep } });
  if (f.cuisine !== undefined) must.push({ key: 'cuisine', match: { value: f.cuisine } });
  if (f.tags_any?.length) must.push({ key: 'tags', match: { any: f.tags_any } });
  if (f.restaurant_id !== undefined) must.push({ key: 'restaurant_id', match: { value: f.restaurant_id } });
  if (f.exclude_ids?.length) must_not.push({ has_id: f.exclude_ids.map(pointIdFor) });
  return { must, must_not };
}

function ignoreConflict(e: unknown): void {
  if ((e as { status?: number }).status !== 409) throw e;
}
const WRITE_CHUNK = 256;

export class QdrantDishIndex implements DishIndex {
  private client: QdrantClient;
  constructor(private collection: string = getConfig().collection, opts?: { url?: string; apiKey?: string }) {
    const c = getConfig();
    this.client = new QdrantClient({ url: opts?.url ?? c.qdrantUrl, apiKey: opts?.apiKey ?? c.qdrantApiKey, checkCompatibility: false });
  }

  private async wrap<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError('INDEX_UNAVAILABLE', `Vector index unavailable: ${(e as Error).message}`);
    }
  }

  private ensured: Promise<void> | null = null;
  /** Memoised: concurrent syncs share one idempotent setup. */
  ensureCollection(): Promise<void> {
    if (!this.ensured) this.ensured = this.doEnsure().catch((e) => { this.ensured = null; throw e; });
    return this.ensured;
  }

  private doEnsure(): Promise<void> {
    return this.wrap(async () => {
      const { exists } = await this.client.collectionExists(this.collection);
      if (!exists) {
        await this.client.createCollection(this.collection, { vectors: { size: EMBEDDING_DIMS, distance: 'Cosine' } }).catch(ignoreConflict);
      }
      const info = await this.client.getCollection(this.collection);
      const have = Object.keys(info.payload_schema ?? {});
      for (const field of TEXT_INDEXES) {
        if (!have.includes(field)) {
          await this.client.createPayloadIndex(this.collection, {
            field_name: field, wait: true,
            field_schema: { type: 'text', tokenizer: 'word', min_token_len: 2, max_token_len: 30, lowercase: true },
          }).catch(ignoreConflict);
        }
      }
      for (const [field, schema] of Object.entries(PAYLOAD_INDEXES)) {
        if (!have.includes(field)) await this.client.createPayloadIndex(this.collection, { field_name: field, field_schema: schema, wait: true }).catch(ignoreConflict);
      }
    });
  }

  upsert(points: IndexPoint[]): Promise<void> {
    return this.wrap(async () => {
      for (let i = 0; i < points.length; i += WRITE_CHUNK) {
        await this.client.upsert(this.collection, {
          wait: true,
          points: points.slice(i, i + WRITE_CHUNK).map((p) => ({ id: pointIdFor(p.dishId), vector: p.vector, payload: p.payload })),
        });
      }
    });
  }

  setPayload(dishId: string, payload: Record<string, unknown>): Promise<void> {
    return this.setPayloadBatch([{ dishId, payload }]);
  }

  setPayloadBatch(updates: { dishId: string; payload: Record<string, unknown> }[]): Promise<void> {
    if (!updates.length) return Promise.resolve();
    return this.wrap(async () => {
      for (let i = 0; i < updates.length; i += WRITE_CHUNK) {
        await this.client.batchUpdate(this.collection, {
          wait: true,
          operations: updates.slice(i, i + WRITE_CHUNK).map((u) => ({
            set_payload: { payload: u.payload, points: [pointIdFor(u.dishId)] },
          })),
        });
      }
    });
  }

  delete(dishIds: string[]): Promise<void> {
    if (!dishIds.length) return Promise.resolve();
    return this.wrap(async () => {
      await this.client.delete(this.collection, { wait: true, points: dishIds.map(pointIdFor) });
    });
  }

  count(): Promise<number> {
    return this.wrap(async () => (await this.client.count(this.collection, { exact: true })).count);
  }

  listIds(restaurantId?: string): Promise<string[]> {
    return this.wrap(async () => {
      const ids: string[] = [];
      let offset: string | number | undefined;
      const filter = restaurantId ? { must: [{ key: 'restaurant_id', match: { value: restaurantId } }] } : undefined;
      for (;;) {
        const r = await this.client.scroll(this.collection, { limit: 1000, offset, filter, with_payload: false, with_vector: false });
        for (const p of r.points) ids.push(dishIdFor(Number(p.id)));
        const next = r.next_page_offset;
        if (next === null || next === undefined) break;
        offset = next as string | number;
      }
      return ids;
    });
  }

  queryDebug(vector: number[], filters: DebugFilters | undefined, limit: number): Promise<DebugHit[]> {
    return this.wrap(async () => {
      const must: Record<string, unknown>[] = [];
      const f = filters ?? {};
      if (f.city !== undefined) must.push({ key: 'city', match: { value: f.city } });
      if (f.is_open !== undefined) must.push({ key: 'is_open', match: { value: f.is_open } });
      if (f.veg_type) must.push({ key: 'veg_type', match: { any: f.veg_type } });
      if (f.jain_friendly !== undefined) must.push({ key: 'jain_friendly', match: { value: f.jain_friendly } });
      if (f.restaurant_id !== undefined) must.push({ key: 'restaurant_id', match: { value: f.restaurant_id } });
      if (f.max_price !== undefined) must.push({ key: 'price', range: { lte: f.max_price } });
      const res = await this.client.query(this.collection, {
        query: vector, limit, with_payload: true, filter: must.length ? ({ must } as never) : undefined,
      });
      return res.points.map((h) => ({ dishId: dishIdFor(Number(h.id)), score: h.score, payload: (h.payload ?? {}) as Record<string, unknown> }));
    });
  }

  search(req: SearchRequest): Promise<SearchResult> {
    return this.wrap(async () => {
      const hard = hardFilterToQdrant(req.filter);
      const toHit = (h: { id: string | number; score?: number; payload?: Record<string, unknown> | null }) =>
        ({ dishId: dishIdFor(Number(h.id)), score: h.score ?? 0, payload: (h.payload ?? {}) as Record<string, unknown> });
      const dense = req.vector
        ? (await this.client.query(this.collection, { query: req.vector, limit: req.limit, with_payload: true, filter: hard as never })).points.map(toHit)
        : [];
      let lexical: DebugHit[] = [];
      if (!req.vector && !(req.terms ?? []).length) {
        // Filter-only listing (no query): best rated first.
        const r = await this.client.scroll(this.collection, {
          limit: req.limit, with_payload: true, with_vector: false, filter: hard as never, order_by: { key: 'rating', direction: 'desc' },
        });
        return { dense: r.points.map(toHit), lexical: [] };
      }
      const terms = (req.terms ?? []).filter(Boolean);
      if (terms.length) {
        const should: Cond[] = [
          ...terms.map((t) => ({ key: 'base_name', match: { text: t } })),
          { key: 'tags', match: { any: terms } },
        ];
        const r = await this.client.scroll(this.collection, {
          limit: req.limit, with_payload: true, with_vector: false,
          filter: { must: hard.must, must_not: hard.must_not, should } as never,
        });
        lexical = r.points.map(toHit);
      }
      return { dense, lexical };
    });
  }
}
