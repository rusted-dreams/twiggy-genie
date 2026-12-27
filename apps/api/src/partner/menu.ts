import { z } from 'zod';
import type { DB } from '../db/connection.js';
import { AppError } from '../services/errors.js';
import { KNOWN_ALLERGENS } from '../services/guardrails.js';
import { sanitizeDescription } from '../services/sanitize.js';

/** Control chars and angle brackets are stripped; a name that trips the injection filter is rejected outright. */
const cleanName = (raw: string): string => {
  const flat = raw.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
  const { description_safe, injection_flagged } = sanitizeDescription(flat, '');
  if (injection_flagged || !description_safe) throw new AppError('VALIDATION_ERROR', `Dish name rejected by the content filter: "${flat.slice(0, 40)}".`);
  return description_safe;
};

const name = z.string().min(1).max(80).transform(cleanName);
const fields = {
  price: z.number().int().positive().max(100_000),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(1).max(5),
  allergens: z.array(z.enum(KNOWN_ALLERGENS as [string, ...string[]])).max(KNOWN_ALLERGENS.length),
  prep_minutes: z.number().int().min(1).max(240),
  rating: z.number().min(0).max(5),
};
const dishId = z.string().regex(/^D\d{4,}$/, 'dish id looks like D0001');

export const DishUpsert = z.object({ id: dishId.optional(), name, ...fields, rating: fields.rating.optional() }).strict();
export const MenuBody = z.object({
  dishes: z.array(DishUpsert).max(200).optional(),
  remove: z.array(dishId).max(200).optional(),
  is_open: z.boolean().optional(),
}).strict().refine((b) => b.dishes?.length || b.remove?.length || b.is_open !== undefined, 'Nothing to do: send dishes, remove or is_open.');
export const DishPatch = z.object({
  name: name.optional(), price: fields.price.optional(), veg_type: fields.veg_type.optional(), jain_friendly: fields.jain_friendly.optional(),
  spice_level: fields.spice_level.optional(), allergens: fields.allergens.optional(), prep_minutes: fields.prep_minutes.optional(), rating: fields.rating.optional(),
}).strict().refine((b) => Object.values(b).some((v) => v !== undefined), 'Send at least one field to change.');

export interface DishOut {
  id: string; restaurant_id: string; name: string; price: number; veg_type: string; jain_friendly: boolean;
  spice_level: number; allergens: string[]; prep_minutes: number; rating: number;
}
interface Row { id: string; restaurant_id: string; name: string; price: number; veg_type: string; jain_friendly: number; spice_level: number; allergens: string; prep_minutes: number; rating: number }
export const dishOut = (r: Row): DishOut => ({
  id: r.id, restaurant_id: r.restaurant_id, name: r.name, price: r.price, veg_type: r.veg_type, jain_friendly: !!r.jain_friendly,
  spice_level: r.spice_level, allergens: JSON.parse(r.allergens) as string[], prep_minutes: r.prep_minutes, rating: r.rating,
});

const nextId = (db: DB): string => {
  const m = db.prepare(`SELECT MAX(CAST(SUBSTR(id, 2) AS INTEGER)) m FROM dishes`).get() as { m: number | null };
  return `D${String((m.m ?? 0) + 1).padStart(4, '0')}`;
};

/** Applies the whole change in ONE transaction. Throws (and rolls back) on any invalid reference. */
export function applyMenu(db: DB, restaurantId: string, body: z.infer<typeof MenuBody>): { created: number; updated: number; removed: number; created_ids: string[] } {
  const out = { created: 0, updated: 0, removed: 0, created_ids: [] as string[] };
  const ids = [...(body.dishes ?? []).map((d) => d.id).filter(Boolean), ...(body.remove ?? [])] as string[];
  if (new Set(ids).size !== ids.length) throw new AppError('VALIDATION_ERROR', 'A dish id appears more than once in dishes/remove.');
  const owner = db.prepare('SELECT restaurant_id FROM dishes WHERE id = ?');
  const own = (id: string): boolean => {
    const r = owner.get(id) as { restaurant_id: string } | undefined;
    if (!r) throw new AppError('DISH_NOT_FOUND', `Dish ${id} does not exist.`);
    if (r.restaurant_id !== restaurantId) throw new AppError('FORBIDDEN', `Dish ${id} belongs to another restaurant.`);
    return true;
  };
  // Removing a dish that sits in a cart must not trip the FK; cart/preview/place_order report DISH_NOT_FOUND for it.
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      for (const d of body.dishes ?? []) {
        const allergens = JSON.stringify([...new Set(d.allergens)].sort());
        if (d.id && own(d.id)) {
          db.prepare('UPDATE dishes SET name=?, veg_type=?, jain_friendly=?, spice_level=?, allergens=?, price=?, prep_minutes=?, rating=COALESCE(?, rating) WHERE id=?')
            .run(d.name, d.veg_type, d.jain_friendly ? 1 : 0, d.spice_level, allergens, d.price, d.prep_minutes, d.rating ?? null, d.id);
          out.updated++;
        } else {
          const id = nextId(db);
          db.prepare('INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating) VALUES (?,?,?,?,?,?,?,?,?,?)')
            .run(id, restaurantId, d.name, d.veg_type, d.jain_friendly ? 1 : 0, d.spice_level, allergens, d.price, d.prep_minutes, d.rating ?? 4.0);
          out.created++; out.created_ids.push(id);
        }
      }
      for (const id of body.remove ?? []) { own(id); db.prepare('DELETE FROM dishes WHERE id = ?').run(id); out.removed++; }
      if (body.is_open !== undefined) db.prepare('UPDATE restaurants SET is_open = ? WHERE id = ?').run(body.is_open ? 1 : 0, restaurantId);
    })();
  } finally { db.pragma('foreign_keys = ON'); }
  return out;
}

export function patchDish(db: DB, restaurantId: string, dishIdValue: string, p: z.infer<typeof DishPatch>): DishOut {
  const row = db.prepare('SELECT * FROM dishes WHERE id = ?').get(dishIdValue) as Row | undefined;
  if (!row) throw new AppError('DISH_NOT_FOUND', `Dish ${dishIdValue} does not exist.`);
  if (row.restaurant_id !== restaurantId) throw new AppError('FORBIDDEN', `Dish ${dishIdValue} belongs to another restaurant.`);
  const m = { ...dishOut(row), ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) } as DishOut;
  db.prepare('UPDATE dishes SET name=?, veg_type=?, jain_friendly=?, spice_level=?, allergens=?, price=?, prep_minutes=?, rating=? WHERE id=?')
    .run(m.name, m.veg_type, m.jain_friendly ? 1 : 0, m.spice_level, JSON.stringify([...new Set(m.allergens)].sort()), m.price, m.prep_minutes, m.rating, dishIdValue);
  return dishOut(db.prepare('SELECT * FROM dishes WHERE id = ?').get(dishIdValue) as Row);
}
