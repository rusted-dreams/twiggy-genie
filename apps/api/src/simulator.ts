import { getDb } from './db/connection.js';
import { publishOrderEvent } from './services/bus.js';
import { simSpeed, STATUSES } from './services/orders.js';

// Fraction of the order's ETA at which each status is reached.
export const STAGE_OFFSETS = [0, 0.08, 0.2, 0.6, 1.0];

/** Advance every active order to where it should be at `now`. Exported for deterministic tests. */
export function tick(now = Date.now()): number {
  const db = getDb();
  const active = db.prepare("SELECT id, status, eta_minutes, created_at FROM orders WHERE status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY')").all() as
    { id: string; status: string; eta_minutes: number; created_at: number }[];
  let advanced = 0;
  for (const o of active) {
    const total = (o.eta_minutes * 60_000) / simSpeed();
    const elapsed = now - o.created_at;
    let idx = STATUSES.indexOf(o.status as (typeof STATUSES)[number]);
    let target = idx;
    STAGE_OFFSETS.forEach((f, i) => { if (elapsed >= f * total) target = Math.max(target, i); });
    while (idx < target) {
      idx++;
      const status = STATUSES[idx];
      const at = Math.min(now, o.created_at + STAGE_OFFSETS[idx] * total);
      const res = db.prepare('UPDATE orders SET status = ? WHERE id = ? AND status = ?').run(status, o.id, STATUSES[idx - 1]);
      if (res.changes !== 1) break; // cancelled meanwhile
      db.prepare('INSERT INTO order_events (order_id,status,at) VALUES (?,?,?)').run(o.id, status, Math.round(at));
      publishOrderEvent({ order_id: o.id, status, at: Math.round(at) });
      advanced++;
    }
  }
  return advanced;
}

export function startSimulator(intervalMs = 1000): NodeJS.Timeout {
  const t = setInterval(() => { try { tick(); } catch (e) { console.error('simulator tick failed', e); } }, intervalMs);
  t.unref();
  return t;
}
