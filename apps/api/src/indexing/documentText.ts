import { createHash } from 'node:crypto';

export interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: number;
  spice_level: number;
  allergens: string;
  price: number;
  prep_minutes: number;
  rating: number;
}
export interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  is_open: number;
}
export interface Enrichment {
  tags: string[];
  description: string;
}

/** "Masala Dosa (Large)" -> "Masala Dosa". */
export function baseName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, '').trim() || name.trim();
}

const DIET: Record<DishRow['veg_type'], string> = { veg: 'vegetarian', egg: 'egg', nonveg: 'non-vegetarian' };
const SPICE = ['not spicy', 'mild', 'mild', 'medium spicy', 'spicy', 'very spicy'];

/** Deterministic text to embed. Excludes price, rating and open status on purpose (those live in the payload). */
export function documentText(dish: DishRow, restaurant: RestaurantRow, enrich: Enrichment): string {
  const parts = [
    baseName(dish.name),
    `${restaurant.cuisine} cuisine`,
    DIET[dish.veg_type],
    SPICE[Math.max(0, Math.min(5, dish.spice_level))],
  ];
  if (dish.jain_friendly) parts.push('Jain friendly');
  const tags = [...enrich.tags].sort();
  if (tags.length) parts.push(tags.join(', '));
  if (enrich.description) parts.push(enrich.description);
  return parts.join('. ');
}

export function parseAllergens(raw: string): string[] {
  try {
    const a = JSON.parse(raw);
    return Array.isArray(a) ? a.map(String).sort() : [];
  } catch {
    return [];
  }
}

export function payloadFor(dish: DishRow, restaurant: RestaurantRow, tags: string[]): Record<string, unknown> {
  return {
    dish_id: dish.id,
    restaurant_id: dish.restaurant_id,
    restaurant_name: restaurant.name,
    city: restaurant.city,
    lat: restaurant.lat,
    lng: restaurant.lng,
    cuisine: restaurant.cuisine,
    is_open: !!restaurant.is_open,
    veg_type: dish.veg_type,
    jain_friendly: !!dish.jain_friendly,
    spice_level: dish.spice_level,
    allergens: parseAllergens(dish.allergens),
    price: dish.price,
    rating: dish.rating,
    restaurant_rating: restaurant.rating,
    prep_minutes: dish.prep_minutes,
    tags: [...tags].sort(),
    base_name: baseName(dish.name),
  };
}

/** JSON with recursively sorted keys, so hashes are stable. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
