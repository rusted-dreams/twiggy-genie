import { getDb } from '../db/connection.js';
import { loadEnvFiles } from '../indexing/config.js';
import { syncAll, syncRestaurant, type SyncDeps } from '../indexing/sync.js';
import { indexDeps } from './deps.js';

export interface SchedulerHandle { stop(): Promise<void>; tick(): Promise<string[]> }

/** Restaurants edited since their last successful sync (or never synced). */
export function changedRestaurants(db = getDb()): string[] {
  return (db.prepare(`SELECT r.id FROM restaurants r LEFT JOIN restaurant_index_state s ON s.restaurant_id = r.id
    WHERE s.synced_at IS NULL OR r.updated_at > s.synced_at ORDER BY r.id`).all() as { id: string }[]).map((r) => r.id);
}

export const schedulerDisabled = (): boolean => process.env.NODE_ENV === 'test' || !!process.env.VITEST;

export function intervalMs(): number {
  loadEnvFiles();
  const n = Number(process.env.INDEX_SYNC_INTERVAL_MS ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Periodic incremental sync. Single-flight, never throws, never blocks startup.
 * `getDeps` is injectable for tests; `ms` overrides the env interval.
 */
export function startScheduler(opts: { ms?: number; getDeps?: () => SyncDeps; initialSync?: boolean } = {}): SchedulerHandle | null {
  const ms = opts.ms ?? intervalMs();
  if (!ms || (opts.ms === undefined && schedulerDisabled())) return null;
  const getDeps = opts.getDeps ?? indexDeps;
  let running: Promise<string[]> | null = null;
  let stopped = false;

  const tick = (): Promise<string[]> => {
    if (running) return running; // never overlap
    running = (async () => {
      const done: string[] = [];
      try {
        const deps = getDeps();
        for (const id of changedRestaurants(deps.db)) {
          if (stopped) break;
          await syncRestaurant(deps, id, { trigger: 'scheduler' });
          done.push(id);
        }
        if (done.length) console.log(`[scheduler] synced ${done.length} changed restaurant(s): ${done.join(', ')}`);
      } catch (e) {
        console.error(`[scheduler] sync failed: ${(e as Error).message}`);
      }
      return done;
    })().finally(() => { running = null; });
    return running;
  };

  // First start with an empty index: full sync in the background. Silent (one log line) when Qdrant is unreachable.
  if (opts.initialSync !== false) {
    void (async () => {
      try {
        const deps = getDeps();
        // A missing collection (fresh Qdrant) reads as empty; anything else means unreachable.
        const n = await deps.index.count().catch((e: Error) => { if (/not found|doesn't exist|does not exist/i.test(e.message)) return 0; throw e; });
        if (n > 0) return;
        console.log('[scheduler] index is empty: starting a background full sync');
        running = syncAll(deps, { trigger: 'scheduler', force: true }) // force: SQLite state may say 'indexed' for points a wiped Qdrant no longer has
          .then(() => [], (e) => { console.error(`[scheduler] initial sync failed: ${(e as Error).message}`); return []; }).finally(() => { running = null; });
      } catch (e) {
        console.log(`[scheduler] index unreachable, skipping initial sync: ${(e as Error).message}`);
      }
    })();
  }

  const timer = setInterval(() => { void tick(); }, ms);
  timer.unref();
  console.log(`[scheduler] incremental index sync every ${ms} ms`);
  return {
    tick,
    async stop() { stopped = true; clearInterval(timer); await running?.catch(() => undefined); },
  };
}
