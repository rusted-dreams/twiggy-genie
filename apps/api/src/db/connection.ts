import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from './migrate.js';

export type DB = Database.Database;
const here = dirname(fileURLToPath(import.meta.url));

export function openDb(path: string = process.env.DB_PATH ?? './twiggy.db'): DB {
  const d = new Database(path);
  d.pragma('journal_mode = WAL');
  d.pragma('foreign_keys = ON');
  d.exec(readFileSync(join(here, 'schema.sql'), 'utf8'));
  migrate(d);
  return d;
}

let current: DB | null = null;
export function getDb(): DB {
  if (!current) current = openDb();
  return current;
}
/** Tests inject an in-memory database here. */
export function setDb(d: DB | null): void {
  current = d;
}
