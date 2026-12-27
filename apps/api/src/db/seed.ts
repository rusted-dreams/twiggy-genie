import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { openDb, type DB } from './connection.js';
import { sanitizeDescription } from '../services/sanitize.js';

const here = dirname(fileURLToPath(import.meta.url));
const RestaurantRow = z.object({
  id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), description: z.string(),
  lat: z.number(), lng: z.number(), rating: z.number(), open_hours: z.string(), is_open: z.boolean(),
  price_band: z.number().int(),
});
const DishRow = z.object({
  id: z.string(), restaurant_id: z.string(), name: z.string(), veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(), spice_level: z.number().int(), allergens: z.array(z.string()),
  price: z.number().int(), prep_minutes: z.number().int(), rating: z.number(),
});

/** Idempotent: upserts by id and never touches users, carts or orders. */
export function seed(db: DB, dataDir = process.env.DATA_DIR ?? resolve(here, '../../../../data')) {
  const restaurants = z.array(RestaurantRow).parse(JSON.parse(readFileSync(join(dataDir, 'restaurants.json'), 'utf8')));
  const dishes = z.array(DishRow).parse(JSON.parse(readFileSync(join(dataDir, 'dishes.json'), 'utf8')));

  const upR = db.prepare(`INSERT INTO restaurants (id,name,city,cuisine,description_raw,description_safe,injection_flagged,lat,lng,rating,open_hours,is_open,price_band)
    VALUES (@id,@name,@city,@cuisine,@description_raw,@description_safe,@injection_flagged,@lat,@lng,@rating,@open_hours,@is_open,@price_band)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, city=excluded.city, cuisine=excluded.cuisine,
      description_raw=excluded.description_raw, description_safe=excluded.description_safe,
      injection_flagged=excluded.injection_flagged, lat=excluded.lat, lng=excluded.lng, rating=excluded.rating,
      open_hours=excluded.open_hours, is_open=excluded.is_open, price_band=excluded.price_band`);
  const upD = db.prepare(`INSERT INTO dishes (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating)
    VALUES (@id,@restaurant_id,@name,@veg_type,@jain_friendly,@spice_level,@allergens,@price,@prep_minutes,@rating)
    ON CONFLICT(id) DO UPDATE SET restaurant_id=excluded.restaurant_id, name=excluded.name, veg_type=excluded.veg_type,
      jain_friendly=excluded.jain_friendly, spice_level=excluded.spice_level, allergens=excluded.allergens,
      price=excluded.price, prep_minutes=excluded.prep_minutes, rating=excluded.rating`);

  let flagged = 0;
  db.transaction(() => {
    for (const r of restaurants) {
      const s = sanitizeDescription(r.description, `${r.cuisine} restaurant in ${r.city}.`);
      if (s.injection_flagged) flagged++;
      upR.run({
        id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description_raw: r.description,
        description_safe: s.description_safe, injection_flagged: s.injection_flagged ? 1 : 0,
        lat: r.lat, lng: r.lng, rating: r.rating, open_hours: r.open_hours, is_open: r.is_open ? 1 : 0,
        price_band: r.price_band,
      });
    }
    for (const d of dishes) {
      upD.run({ ...d, jain_friendly: d.jain_friendly ? 1 : 0, allergens: JSON.stringify(d.allergens) });
    }
  })();
  return { restaurants: restaurants.length, dishes: dishes.length, injection_flagged: flagged };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = openDb();
  console.log('seeded', seed(db));
}
