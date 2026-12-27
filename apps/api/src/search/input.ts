import { z } from 'zod';
import type { HardFilter } from '../indexing/dishIndex.js';
import type { User } from '../services/auth.js';

export const SearchDishesInput = z.object({
  query: z.string().max(200).optional().describe('free text: dish, craving, mood ("light jain lunch", "biryani")'),
  max_price: z.number().positive().optional().describe('max price per dish, INR'),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta: z.number().positive().optional().describe('max delivery ETA in minutes (prep + travel)'),
  veg: z.boolean().optional().describe('only vegetarian dishes'),
  spice_min: z.number().int().min(1).max(5).optional(),
  spice_max: z.number().int().min(1).max(5).optional(),
  cuisine: z.string().optional(),
  tags: z.array(z.string()).max(10).optional().describe('any-of tags, e.g. light, dessert, festive, breakfast, healthy'),
  restaurant_id: z.string().optional(),
  limit: z.number().int().min(1).max(20).optional().describe('default 8'),
  exclude_dish_ids: z.array(z.string()).max(200).optional().describe('already shown dish ids, for "show more"'),
  city: z.string().optional().describe("defaults to the user's city"),
});
export type SearchDishesInput = z.infer<typeof SearchDishesInput>;

/** Diet mapping (same rules as guardrails.dishBlock), expressed as index filters. */
export function dietFilter(diet: User['diet'], veg?: boolean): Pick<HardFilter, 'veg_types' | 'jain_friendly'> {
  const out: Pick<HardFilter, 'veg_types' | 'jain_friendly'> = {};
  if (diet === 'jain') { out.jain_friendly = true; out.veg_types = ['veg']; }
  else if (diet === 'veg') out.veg_types = ['veg'];
  else if (diet === 'eggetarian') out.veg_types = ['veg', 'egg'];
  if (veg) out.veg_types = ['veg'];
  return out;
}

/** Soft/hard knobs that the ladder may relax. Diet, allergens, is_open and city are deliberately NOT here. */
export interface Relaxable {
  max_eta?: number;
  min_rating?: number;
  max_price?: number;
  tags?: string[];
}
