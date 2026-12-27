import type { HydratedDish } from '../search/hydrate.js';
import type { Scored } from '../search/rank.js';
import { stretchEnabled } from './flags.js';
import { bandFor, userEnabled } from './profile.js';

export const STRETCH_MAX_PICKS = 2;
export const STRETCH_CEILING = 1.1; // price <= preferred_max * 1.10
export const STRETCH_MIN_RATING = 4.2;
export const RANGE_BOOST = 0.15;

export interface Entry { s: Scored; item: HydratedDish }

export interface PersonalizedMeta { applied: boolean; category?: string; preferred_max?: number; observations?: number; stretch_enabled?: boolean }

export interface Applied {
  /** all non-stretch-band candidates, re-sorted with the soft in-range boost; feed this to groupDiverse */
  main: Entry[];
  /** up to 2 strong picks priced in (preferred_max, preferred_max * 1.10], already flagged */
  stretch: Entry[];
  meta: PersonalizedMeta & { applied: true };
}

export interface ApplyCtx {
  userId: string;
  category: string;
  /** the request carried an explicit max_price: personalization must not run */
  statedMaxPrice?: number;
  hasTerms: boolean;
  now?: number;
}

const cmp = (a: Entry, b: Entry) => b.s.final - a.s.final || a.s.eta - b.s.eta || a.s.dishId.localeCompare(b.s.dishId);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };

/**
 * Soft personalization for requests WITHOUT a stated price limit. Returns null (= behave exactly as without personalization)
 * when the user is opted out, the limit is explicit, the category is unknown, there is too little history, or nothing sits in
 * the usual range. Entries are already hydrated, so diet/allergens/open/city hard filters have been applied before this runs.
 */
export function applyPersonalization(entries: Entry[], ctx: ApplyCtx): Applied | null {
  if (ctx.statedMaxPrice != null || ctx.category === 'any' || !userEnabled(ctx.userId)) return null;
  const band = bandFor(ctx.userId, ctx.category, ctx.now);
  if (band.preferred_max == null) return null;
  const pm = band.preferred_max;
  const stretchOn = stretchEnabled();
  const ceiling = pm * STRETCH_CEILING;
  const inRange = entries.filter((e) => e.item.dish.price <= pm);
  if (!inRange.length) return null;

  const medRating = median(entries.map((e) => e.item.dish.rating));
  const strong = !stretchOn ? [] : entries
    .filter((e) => e.item.dish.price > pm && e.item.dish.price <= ceiling)
    .filter((e) => e.item.dish.rating >= STRETCH_MIN_RATING && e.item.dish.rating >= medRating && (!ctx.hasTerms || e.s.ranks.lexical !== undefined))
    .sort((a, b) => b.item.dish.rating - a.item.dish.rating || cmp(a, b))
    .slice(0, STRETCH_MAX_PICKS);

  const stretch = strong.map((e) => ({
    s: e.s,
    item: { ...e.item, stretch: true, stretch_note: `a little above your usual (about Rs ${pm})`, why: [...e.item.why, 'a little above your usual'] },
  }));
  // The rest of the stretch band that was not picked is not "usual" and not strong: it is left out, never shown unlabelled.
  // With the flag off nothing is band-filtered: range-only mode ranks above-range dishes normally, unlabelled and unpromoted.
  const inBand = (e: Entry) => stretchOn && e.item.dish.price > pm && e.item.dish.price <= ceiling;
  const main = entries.filter((e) => !inBand(e)).map((e) => (e.item.dish.price <= pm && (!ctx.hasTerms || e.s.ranks.lexical !== undefined)
    ? { s: { ...e.s, final: e.s.final + RANGE_BOOST, boosts: [...e.s.boosts, 'in_usual_range'] }, item: { ...e.item, why: [...e.item.why, 'within your usual range'] } }
    : e)).sort(cmp);
  return { main, stretch, meta: { applied: true, category: ctx.category, preferred_max: pm, observations: band.observations, stretch_enabled: stretchOn } };
}
