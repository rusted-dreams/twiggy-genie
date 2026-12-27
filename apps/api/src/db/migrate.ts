import type { DB } from './connection.js';

const NOW = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";

function hasColumn(db: DB, table: string, col: string): boolean {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === col);
}

/**
 * Idempotent migration: adds updated_at (ms) to restaurants and dishes and keeps it current with triggers, so every
 * write path (seed, partner API, manual SQL) bumps it. A dish change also bumps its restaurant, which is what the
 * scheduler watches. Triggers only fire on real changes, so a no-op re-seed does not look like an edit.
 */
export function migrate(db: DB): void {
  if (!hasColumn(db, 'group_order_items', 'owner_hash')) {
    db.exec('ALTER TABLE group_order_items ADD COLUMN owner_hash TEXT');
  }
  for (const t of ['restaurants', 'dishes']) {
    if (!hasColumn(db, t, 'updated_at')) {
      db.exec(`ALTER TABLE ${t} ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0`);
      db.exec(`UPDATE ${t} SET updated_at = ${NOW}`);
    }
  }
  const dishCols = ['restaurant_id', 'name', 'veg_type', 'jain_friendly', 'spice_level', 'allergens', 'price', 'prep_minutes', 'rating'];
  const restCols = ['name', 'city', 'cuisine', 'description_safe', 'injection_flagged', 'rating', 'is_open', 'price_band', 'open_hours', 'lat', 'lng'];
  const changed = (cols: string[]) => cols.map((c) => `OLD.${c} IS NOT NEW.${c}`).join(' OR ');
  db.exec(`
    DROP TRIGGER IF EXISTS trg_dishes_ai; DROP TRIGGER IF EXISTS trg_dishes_au; DROP TRIGGER IF EXISTS trg_dishes_ad;
    DROP TRIGGER IF EXISTS trg_restaurants_ai; DROP TRIGGER IF EXISTS trg_restaurants_au;
    CREATE TRIGGER trg_dishes_ai AFTER INSERT ON dishes BEGIN
      UPDATE dishes SET updated_at = ${NOW} WHERE id = NEW.id AND updated_at = 0;
      UPDATE restaurants SET updated_at = ${NOW} WHERE id = NEW.restaurant_id;
    END;
    CREATE TRIGGER trg_dishes_au AFTER UPDATE ON dishes WHEN OLD.updated_at IS NEW.updated_at AND (${changed(dishCols)}) BEGIN
      UPDATE dishes SET updated_at = ${NOW} WHERE id = NEW.id;
      UPDATE restaurants SET updated_at = ${NOW} WHERE id IN (OLD.restaurant_id, NEW.restaurant_id);
    END;
    CREATE TRIGGER trg_dishes_ad AFTER DELETE ON dishes BEGIN
      UPDATE restaurants SET updated_at = ${NOW} WHERE id = OLD.restaurant_id;
    END;
    CREATE TRIGGER trg_restaurants_ai AFTER INSERT ON restaurants BEGIN
      UPDATE restaurants SET updated_at = ${NOW} WHERE id = NEW.id AND updated_at = 0;
    END;
    CREATE TRIGGER trg_restaurants_au AFTER UPDATE ON restaurants WHEN OLD.updated_at IS NEW.updated_at AND (${changed(restCols)}) BEGIN
      UPDATE restaurants SET updated_at = ${NOW} WHERE id = NEW.id;
    END;
  `);
}
