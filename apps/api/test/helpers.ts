import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/app.js';
import { openDb, setDb, getDb } from '../src/db/connection.js';
import { seed } from '../src/db/seed.js';
import { createEvalUser, type User } from '../src/services/auth.js';
import { parseDish, type Dish, type DishRow } from '../src/services/guardrails.js';

export function freshDb() {
  const db = openDb(':memory:');
  seed(db);
  setDb(db);
  return db;
}

export function mkUser(p: Record<string, unknown> = {}): { token: string; user: User } {
  return createEvalUser({ city: 'Bengaluru', diet: 'nonveg', ...p });
}

/** Find dishes with raw SQL over the seeded data (open restaurants only unless told otherwise). */
export function dishes(where: string, opts: { open?: boolean; limit?: number } = {}): Dish[] {
  const open = opts.open ?? true;
  const rows = getDb().prepare(`SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE ${open ? 'r.is_open = 1 AND' : ''} (${where}) ORDER BY d.id LIMIT ${opts.limit ?? 50}`).all() as DishRow[];
  return rows.map(parseDish);
}

export async function listen(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, close: () => new Promise((r) => server.close(() => r())) };
}
