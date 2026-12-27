import { getConfig } from '../indexing/config.js';
import type { DishIndex } from '../indexing/dishIndex.js';
import { OpenRouterEmbedder, type Embedder } from '../indexing/embedder.js';
import { QdrantDishIndex } from '../indexing/qdrantDishIndex.js';

export interface SearchDeps { index: DishIndex; embedder: Embedder }

let override: SearchDeps | null | undefined;
let lazy: SearchDeps | null = null;

/** Tests inject fakes here. Pass `null` to force "no index" (fallback path); `undefined` resets to the real thing. */
export function setSearchDeps(d: SearchDeps | null | undefined): void {
  override = d;
  queryVectorCache.clear();
}

/** Returns null when semantic search is not configured (no key): callers then use the SQLite fallback. */
export function getSearchDeps(): SearchDeps | null {
  if (override !== undefined) return override;
  if (process.env.SEARCH_DISABLE_INDEX === '1') return null;
  if (!lazy) {
    if (!getConfig().openrouterKey) return null;
    lazy = { index: new QdrantDishIndex(), embedder: new OpenRouterEmbedder({ retries: 1, baseDelayMs: 200 }) };
  }
  return lazy;
}

const CAP = 500;
export const queryVectorCache = new Map<string, number[]>();

/** Embeds the query with an in-memory LRU keyed by the normalised query. */
export async function embedQuery(embedder: Embedder, key: string, text: string): Promise<{ vector: number[]; cached: boolean }> {
  const k = `${embedder.model}|${key}`;
  const hit = queryVectorCache.get(k);
  if (hit) {
    queryVectorCache.delete(k);
    queryVectorCache.set(k, hit);
    return { vector: hit, cached: true };
  }
  const [vector] = await embedder.embed([text]);
  queryVectorCache.set(k, vector);
  if (queryVectorCache.size > CAP) queryVectorCache.delete(queryVectorCache.keys().next().value as string);
  return { vector, cached: false };
}
