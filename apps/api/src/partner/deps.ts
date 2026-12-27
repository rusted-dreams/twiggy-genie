import { getDb } from '../db/connection.js';
import { requireIndexingEmbedder } from '../indexing/embedder.js';
import { QdrantDishIndex } from '../indexing/qdrantDishIndex.js';
import { syncRestaurant, type SyncDeps, type SyncStats } from '../indexing/sync.js';
import { AppError } from '../services/errors.js';

let override: Omit<SyncDeps, 'db'> | null = null;
/** Tests inject a fake embedder + in-memory index here. Production leaves this unset. */
export function setIndexDeps(d: Omit<SyncDeps, 'db'> | null): void { override = d; }

let prod: Omit<SyncDeps, 'db'> | null = null;
export function indexDeps(): SyncDeps {
  const db = getDb();
  if (override) return { db, ...override };
  prod ??= { index: new QdrantDishIndex(), embedder: requireIndexingEmbedder() };
  return { db, ...prod };
}

export const toUnavailable = (e: unknown): AppError =>
  e instanceof AppError ? e : new AppError('INDEX_UNAVAILABLE', `Vector index unavailable: ${(e as Error).message}`);

/** Sync one restaurant. If we joined an in-flight run that started before our write, run once more so the edit is covered. */
export async function reindexRestaurant(id: string, opts: { force?: boolean; trigger?: string } = {}): Promise<SyncStats> {
  try {
    const deps = indexDeps();
    let stats = await syncRestaurant(deps, id, opts);
    const r = deps.db.prepare(`SELECT r.updated_at u, s.synced_at s FROM restaurants r LEFT JOIN restaurant_index_state s ON s.restaurant_id = r.id WHERE r.id = ?`).get(id) as { u: number; s: number | null } | undefined;
    if (r && (r.s ?? 0) < r.u) stats = await syncRestaurant(deps, id, { ...opts, force: false });
    return stats;
  } catch (e) { throw toUnavailable(e); }
}
