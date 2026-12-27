import type { Fused } from './fusion.js';
import type { ParsedQuery } from './queryText.js';

export interface Scored extends Fused { eta: number; final: number; boosts: string[] }

export interface RankCtx {
  parsed: ParsedQuery;
  max_price?: number;
  /** ETA in minutes for a candidate payload (exact: prep + travel). */
  etaOf: (payload: Record<string, unknown>) => number;
  orderedDishes: Set<string>;
  orderedRestaurants: Set<string>;
  hasQuery: boolean;
}

/** Soft ranking on top of RRF. Relevance dominates; rating/ETA/price/history break the (very common) exact ties. */
export function scoreCandidates(cands: Fused[], ctx: RankCtx): Scored[] {
  const top = Math.max(1e-9, ...cands.map((c) => c.score));
  const topLex = Math.max(1e-9, ...cands.map((c) => c.lexical ?? 0));
  return cands.map((c) => {
    const p = c.payload;
    const boosts: string[] = [];
    const rating = Math.min(5, Math.max(0, Number(p.rating ?? 0)));
    const eta = ctx.etaOf(p);
    // RRF is rank-based and compresses gaps (60+rank), so the raw lexical score is added back: an exact/fuzzy name hit must
    // outweigh a rating difference.
    let final = ctx.hasQuery ? 0.7 * (c.score / top) + 0.8 * ((c.lexical ?? 0) / topLex) : 0.5;
    final += 0.2 * (rating - 3) / 2;
    final += -0.1 * Math.min(1, eta / 60);
    const spice = Number(p.spice_level ?? 0);
    if (ctx.parsed.wantsSpicy) { final += 0.2 * (spice / 5); if (spice >= 3) boosts.push('spicy'); }
    if (ctx.parsed.wantsMild) { final += 0.2 * (1 - spice / 5); if (spice <= 2) boosts.push('mild'); }
    if (ctx.max_price) final += 0.04 * Math.min(1, Number(p.price) / ctx.max_price);
    if (ctx.orderedDishes.has(c.dishId)) { final += 0.12; boosts.push('ordered_before'); }
    else if (ctx.orderedRestaurants.has(String(p.restaurant_id))) { final += 0.05; boosts.push('ordered_from_restaurant'); }
    return { ...c, eta, final, boosts };
  }).sort((a, b) => b.final - a.final || a.eta - b.eta || a.dishId.localeCompare(b.dishId));
}

export interface GroupOpts { limit: number; perRestaurant: number; perBaseNameFill: number }

/** Variety: pass 1 takes one dish per base_name (max 2 per restaurant). Pass 2 fills the remainder with repeats
 *  (up to `perBaseNameFill` per base_name, still max 2 per restaurant). */
export function groupDiverse<T extends { dishId: string; payload: Record<string, unknown> }>(sorted: T[], o: GroupOpts): T[] {
  const picked: T[] = [];
  const perR = new Map<string, number>();
  const perB = new Map<string, number>();
  const take = (c: T, cap: number): boolean => {
    const r = String(c.payload.restaurant_id);
    const b = String(c.payload.base_name).toLowerCase();
    if ((perR.get(r) ?? 0) >= o.perRestaurant || (perB.get(b) ?? 0) >= cap) return false;
    perR.set(r, (perR.get(r) ?? 0) + 1);
    perB.set(b, (perB.get(b) ?? 0) + 1);
    picked.push(c);
    return true;
  };
  const seen = new Set<string>();
  for (const c of sorted) { if (picked.length >= o.limit) break; if (take(c, 1)) seen.add(c.dishId); }
  for (const c of sorted) { if (picked.length >= o.limit) break; if (!seen.has(c.dishId)) take(c, o.perBaseNameFill); }
  return picked;
}
