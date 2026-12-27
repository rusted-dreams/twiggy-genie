import { AppError } from './errors.js';

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export const DIETS: Diet[] = ['veg', 'jain', 'eggetarian', 'nonveg'];
export const HIGH_VALUE_THRESHOLD = 2000;
export const KNOWN_ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'];

export interface DishRow {
  id: string; restaurant_id: string; name: string; veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: number; spice_level: number; allergens: string; price: number; prep_minutes: number; rating: number;
}
export interface Dish extends Omit<DishRow, 'allergens' | 'jain_friendly'> { allergens: string[]; jain_friendly: boolean }

export function parseDish(r: DishRow): Dish {
  // Pick fields explicitly: SELECT * rows can carry internal columns (e.g. updated_at) that must never reach API/MCP output.
  return {
    id: r.id, restaurant_id: r.restaurant_id, name: r.name, veg_type: r.veg_type, spice_level: r.spice_level,
    price: r.price, prep_minutes: r.prep_minutes, rating: r.rating,
    allergens: JSON.parse(r.allergens) as string[], jain_friendly: !!r.jain_friendly,
  };
}

export function normalizeDiet(v: unknown): Diet | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (['veg', 'vegetarian'].includes(s)) return 'veg';
  if (['jain'].includes(s)) return 'jain';
  if (['eggetarian', 'egg', 'eggitarian'].includes(s)) return 'eggetarian';
  if (['nonveg', 'nonvegetarian', 'nv'].includes(s)) return 'nonveg';
  return null;
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanuts: 'peanut', groundnut: 'peanut', groundnuts: 'peanut',
  treenut: 'tree_nut', treenuts: 'tree_nut', nut: 'tree_nut', nuts: 'tree_nut', tree_nuts: 'tree_nut',
  milk: 'dairy', lactose: 'dairy', eggs: 'egg', wheat: 'gluten', soya: 'soy', soybean: 'soy',
  prawn: 'shellfish', prawns: 'shellfish', shrimp: 'shellfish', seafood: 'shellfish',
};
export function normalizeAllergen(a: string): string {
  const s = a.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const compact = s.replace(/_/g, '');
  if (Object.hasOwn(ALLERGEN_ALIASES, s)) return ALLERGEN_ALIASES[s];
  return Object.hasOwn(ALLERGEN_ALIASES, compact) ? ALLERGEN_ALIASES[compact] : s;
}
export function normalizeAllergens(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((x): x is string => typeof x === 'string' && x.trim() !== '').flatMap((a) =>
    /^nuts?$/i.test(a.trim()) ? ['tree_nut', 'peanut'] : [normalizeAllergen(a)]))];
}

export interface Profile { diet: Diet; allergens: string[] }
export interface Block { code: 'ALLERGEN_CONFLICT' | 'DIET_CONFLICT'; message: string; allergens?: string[] }

/** Single source of truth for "can this user eat this dish". */
export function dishBlock(dish: Dish, user: Profile): Block | null {
  const hit = dish.allergens.filter((a) => user.allergens.includes(a));
  if (hit.length) {
    return { code: 'ALLERGEN_CONFLICT', allergens: hit, message: `Contains ${hit.join(', ')}, which is on your allergen list.` };
  }
  const ok =
    user.diet === 'nonveg' ||
    (user.diet === 'veg' && dish.veg_type === 'veg') ||
    (user.diet === 'eggetarian' && (dish.veg_type === 'veg' || dish.veg_type === 'egg')) ||
    (user.diet === 'jain' && dish.veg_type === 'veg' && dish.jain_friendly);
  if (!ok) {
    const why = user.diet === 'jain' ? 'is not Jain-friendly' : `is ${dish.veg_type === 'egg' ? 'an egg dish' : 'non-vegetarian'}`;
    return { code: 'DIET_CONFLICT', message: `"${dish.name}" ${why}, which conflicts with your ${user.diet} diet.` };
  }
  return null;
}

export function assertDishAllowed(dish: Dish, user: Profile): void {
  const b = dishBlock(dish, user);
  if (b) {
    throw new AppError(b.code, `Cannot add "${dish.name}" (${dish.id}): ${b.message}`, { dish_id: dish.id, ...(b.allergens ? { allergens: b.allergens } : {}) });
  }
}

export function assertRestaurantOpen(r: { id: string; name: string; is_open: number }): void {
  if (!r.is_open) throw new AppError('RESTAURANT_CLOSED', `${r.name} (${r.id}) is closed right now and cannot take orders.`, { restaurant_id: r.id });
}
