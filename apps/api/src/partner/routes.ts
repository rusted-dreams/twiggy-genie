import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { syncAll, type SyncStats } from '../indexing/sync.js';
import { parse } from '../services/auth.js';
import { requireAdmin, requireRestaurant } from './auth.js';
import { indexDeps, reindexRestaurant, toUnavailable } from './deps.js';
import { applyMenu, DishPatch, dishOut, MenuBody, patchDish } from './menu.js';

const wrap = (fn: (req: Request, res: Response) => unknown | Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res)).catch(next);
};
const Q = z.object({ force: z.enum(['true', 'false']).optional(), async: z.enum(['true', 'false']).optional() });
const queryFlags = (req: Request) => {
  const q = parse(Q, { force: req.query.force, async: req.query.async });
  return { force: q.force === 'true', async: q.async === 'true' };
};
const rid = (req: Request) => String(req.params.id);

/** Reindex now (default) or fire-and-forget. Never throws for async; for sync mode a failed index is reported to the caller. */
async function reindex(id: string, o: { force?: boolean; async?: boolean }, trigger: string): Promise<SyncStats | { status: 'scheduled' }> {
  if (o.async) {
    reindexRestaurant(id, { force: o.force, trigger }).catch((e) => console.error(`[partner] async reindex of ${id} failed: ${(e as Error).message}`));
    return { status: 'scheduled' };
  }
  return reindexRestaurant(id, { force: o.force, trigger });
}
/** For edits already committed to SQLite: an index outage must not hide that the edit applied. */
async function reindexAfterEdit(id: string, o: { async?: boolean }) {
  try { return await reindex(id, o, 'partner'); } catch (e) {
    return { status: 'failed', error: toUnavailable(e).message, note: 'The edit is saved; the index will catch up on the next sync.' };
  }
}

interface Counts { sqlite_dishes: number; state_rows: number; missing_from_state: number; orphan_state_rows: number; last_indexed_at: string | null }
function counts(restaurantId?: string): Counts {
  const db = getDb();
  const w = restaurantId ? 'WHERE restaurant_id = ?' : '';
  const a = restaurantId ? [restaurantId] : [];
  const n = (sql: string) => (db.prepare(sql).get(...a) as { n: number }).n;
  const last = (db.prepare(`SELECT MAX(indexed_at) t FROM dish_index_state ${w}`).get(...a) as { t: number | null }).t;
  const dw = restaurantId ? 'AND d.restaurant_id = ?' : '';
  return {
    sqlite_dishes: n(`SELECT COUNT(*) n FROM dishes ${w}`),
    state_rows: n(`SELECT COUNT(*) n FROM dish_index_state ${w}`),
    missing_from_state: n(`SELECT COUNT(*) n FROM dishes d WHERE NOT EXISTS (SELECT 1 FROM dish_index_state s WHERE s.dish_id = d.id) ${dw}`),
    orphan_state_rows: n(`SELECT COUNT(*) n FROM dish_index_state s WHERE NOT EXISTS (SELECT 1 FROM dishes d WHERE d.id = s.dish_id) ${restaurantId ? 'AND s.restaurant_id = ?' : ''}`),
    last_indexed_at: last ? new Date(last).toISOString() : null,
  };
}
function lastRun(scope?: string) {
  const r = getDb().prepare(`SELECT id, trigger, scope, started_at, finished_at, stats, error FROM sync_runs ${scope ? 'WHERE scope = ?' : ''} ORDER BY id DESC LIMIT 1`).get(...(scope ? [scope] : [])) as
    { id: number; trigger: string; scope: string; started_at: number; finished_at: number | null; stats: string | null; error: string | null } | undefined;
  if (!r) return null;
  return {
    id: r.id, trigger: r.trigger, scope: r.scope, started_at: new Date(r.started_at).toISOString(),
    finished_at: r.finished_at ? new Date(r.finished_at).toISOString() : null,
    stats: r.stats ? (JSON.parse(r.stats) as SyncStats) : null, error: r.error,
  };
}
async function statusFor(restaurantId?: string) {
  const c = counts(restaurantId);
  let indexCount: number | null = null; let indexError: string | undefined;
  try {
    const idx = indexDeps().index;
    indexCount = restaurantId ? (await idx.listIds(restaurantId)).length : await idx.count();
  } catch (e) { indexError = toUnavailable(e).message; }
  return {
    ...(restaurantId ? { restaurant_id: restaurantId } : {}),
    ...c, index_points: indexCount, ...(indexError ? { index_error: indexError } : {}),
    in_sync: indexCount === null ? null : indexCount === c.sqlite_dishes && c.missing_from_state === 0 && c.orphan_state_rows === 0,
    last_run: lastRun(restaurantId ? `restaurant:${restaurantId}` : undefined),
  };
}

export function partnerRouter(): Router {
  const r = Router();
  const P = '/partner/restaurants/:id';

  r.post(`${P}/reindex`, requireRestaurant, wrap(async (req, res) => {
    const o = queryFlags(req);
    res.json(await reindex(rid(req), o, 'partner'));
  }));

  r.put(`${P}/menu`, requireRestaurant, wrap(async (req, res) => {
    const o = queryFlags(req);
    const body = parse(MenuBody, req.body);
    const applied = applyMenu(getDb(), rid(req), body);
    const reindexResult = await reindexAfterEdit(rid(req), o);
    res.json({ applied: { created: applied.created, updated: applied.updated, removed: applied.removed }, created_ids: applied.created_ids, reindex: reindexResult });
  }));

  r.patch(`${P}/dishes/:dishId`, requireRestaurant, wrap(async (req, res) => {
    const o = queryFlags(req);
    const patch = parse(DishPatch, req.body);
    const dish = patchDish(getDb(), rid(req), String(req.params.dishId), patch);
    res.json({ dish, reindex: await reindexAfterEdit(rid(req), o) });
  }));

  r.post(`${P}/open`, requireRestaurant, wrap(async (req, res) => {
    const o = queryFlags(req);
    const { is_open } = parse(z.object({ is_open: z.boolean() }).strict(), req.body);
    getDb().prepare('UPDATE restaurants SET is_open = ? WHERE id = ?').run(is_open ? 1 : 0, rid(req));
    res.json({ restaurant_id: rid(req), is_open, reindex: await reindexAfterEdit(rid(req), o) });
  }));

  r.get(`${P}/menu`, requireRestaurant, (req, res) => {
    const rows = getDb().prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY id').all(rid(req)) as Parameters<typeof dishOut>[0][];
    res.json({ restaurant_id: rid(req), dishes: rows.map(dishOut) });
  });

  r.get(`${P}/index-status`, requireRestaurant, wrap(async (req, res) => { res.json(await statusFor(rid(req))); }));

  r.get('/admin/index/status', requireAdmin, wrap(async (_req, res) => { res.json(await statusFor()); }));
  r.post('/admin/index/sync', requireAdmin, wrap(async (req, res) => {
    const o = queryFlags(req);
    let deps;
    try { deps = indexDeps(); } catch (e) { throw toUnavailable(e); }
    const run = syncAll(deps, { force: o.force, trigger: 'admin' }).catch((e) => { throw toUnavailable(e); });
    if (o.async) { run.catch((e) => console.error(`[admin] sync failed: ${(e as Error).message}`)); res.status(202).json({ status: 'scheduled' }); return; }
    res.json(await run);
  }));
  return r;
}
