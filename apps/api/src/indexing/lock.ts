import { randomUUID } from 'node:crypto';
import type { DB } from '../db/connection.js';

const LEASE_MS = 5 * 60_000;
const OWNER = `${process.pid}-${randomUUID().slice(0, 8)}`;
const inflightByDb = new WeakMap<DB, Map<string, Promise<unknown>>>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function tryAcquire(db: DB, scope: string): boolean {
  const now = Date.now();
  return db.transaction(() => {
    const row = db.prepare('SELECT owner, expires_at FROM sync_locks WHERE scope = ?').get(scope) as { owner: string; expires_at: number } | undefined;
    if (row && row.expires_at > now && row.owner !== OWNER) return false;
    db.prepare('INSERT OR REPLACE INTO sync_locks (scope, owner, expires_at) VALUES (?,?,?)').run(scope, OWNER, now + LEASE_MS);
    return true;
  })();
}

/**
 * Single-flight per scope. A second concurrent call in this process gets the in-flight promise; another process
 * holding the DB lease makes us wait (up to waitMs) before running.
 */
export function singleFlight<T>(db: DB, scope: string, fn: () => Promise<T>, waitMs = 60_000): Promise<T> {
  let inflight = inflightByDb.get(db);
  if (!inflight) inflightByDb.set(db, (inflight = new Map()));
  const map = inflight;
  const existing = map.get(scope);
  if (existing) return existing as Promise<T>;
  const p = (async () => {
    const deadline = Date.now() + waitMs;
    while (!tryAcquire(db, scope)) {
      if (Date.now() > deadline) throw new Error(`sync lock for ${scope} is held by another process`);
      await sleep(500);
    }
    try {
      return await fn();
    } finally {
      db.prepare('DELETE FROM sync_locks WHERE scope = ? AND owner = ?').run(scope, OWNER);
    }
  })().finally(() => map.delete(scope));
  map.set(scope, p);
  return p;
}
