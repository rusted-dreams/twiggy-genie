import type { HardFilter } from '../indexing/dishIndex.js';
import { cityCentroid, parse, resolveCity, type User } from '../services/auth.js';
import { etaMinutes, haversineKm } from '../services/eta.js';
import { getSearchDeps, embedQuery, type SearchDeps } from './deps.js';
import { applyPersonalization, type Entry, type PersonalizedMeta } from '../personalization/apply.js';
import { categoryKey } from '../personalization/category.js';
import { recordSearch, recordStretchShown } from '../personalization/record.js';
import { stretchEnabled } from '../personalization/flags.js';
import { fallbackSearch } from './fallback.js';
import { fuse } from './fusion.js';
import { hydrate, orderHistory, type HydratedDish } from './hydrate.js';
import { dietFilter, SearchDishesInput, type Relaxable } from './input.js';
import { groupDiverse, scoreCandidates, type Scored } from './rank.js';
import { parseQuery, type ParsedQuery } from './queryText.js';
import { ladder, MIN_RESULTS, type RelaxationStep } from './relax.js';

export interface SearchDishesOutput {
  dishes: HydratedDish[];
  total_considered: number;
  hidden_unsafe_count: number;
  relaxed: RelaxationStep[];
  applied_filters: Record<string, unknown>;
  source: 'index' | 'fallback';
  notes: string[];
  /** additive: whether soft personalization shaped this result (never when the request states a price limit) */
  personalized: PersonalizedMeta;
}

/** never throws: a flag read failure must not break search (treated as the env default) */
function flagOn(): boolean { try { return stretchEnabled(); } catch { return process.env.PERSONALIZATION_STRETCH?.trim().toLowerCase() === 'on'; } }

export const DEFAULT_LIMIT = 8;
const OVERFETCH = 60;
const OVERFETCH_ETA = 200; // ETA is checked in code (see etaOf), so fetch more when max_eta is set
const LEXICAL_FETCH = 300;
const TIMEOUT_MS = Number(process.env.SEARCH_TIMEOUT_MS ?? 6000);

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`search timed out after ${ms}ms`)), ms); })]).finally(() => clearTimeout(t));
}

interface Attempt { entries: { s: Scored; item: HydratedDish }[]; hidden: number; considered: number }

/**
 * ETA choice: Qdrant gets `prep_minutes <= max_eta - 3` (a sound necessary condition: ETA >= prep + 3 handoff) inside the query,
 * and the exact ETA (prep + haversine travel to the user's point, services/eta.ts) is computed in code on an over-fetched pool
 * (200 instead of 60) and re-checked on SQLite data at hydrate. No geo payload, so no re-index is needed.
 */
async function attempt(deps: SearchDeps, user: User, input: SearchDishesInput, city: string, parsed: ParsedQuery, vector: number[] | undefined, k: Relaxable): Promise<Attempt> {
  const filter: HardFilter = {
    city, is_open: true, ...dietFilter(user.diet, input.veg), exclude_allergens: user.allergens.length ? user.allergens : undefined,
    max_price: k.max_price, min_rating: k.min_rating, spice_min: input.spice_min, spice_max: input.spice_max,
    max_prep: k.max_eta != null ? Math.floor(k.max_eta) - 3 : undefined, cuisine: input.cuisine, tags_any: k.tags?.length ? k.tags : undefined,
    restaurant_id: input.restaurant_id, exclude_ids: input.exclude_dish_ids?.length ? input.exclude_dish_ids : undefined,
  };
  const termsForLex = [...new Set([...parsed.terms, ...parsed.tags])];
  const res = await deps.index.search({
    filter, vector, terms: termsForLex.length ? termsForLex : undefined,
    limit: vector || termsForLex.length ? (k.max_eta != null ? OVERFETCH_ETA : OVERFETCH) : LEXICAL_FETCH,
  });
  // Qdrant scroll is capped by LEXICAL_FETCH on the lexical branch; dense is the vector top-N.
  const fused = fuse(res.dense, res.lexical.slice(0, LEXICAL_FETCH), parsed.terms, parsed.tags);
  const hist = orderHistory(user);
  const pt = userPointFor(user);
  const etaOf = (p: Record<string, unknown>) => {
    const { lat, lng } = pt(String(p.city), Number(p.lat), Number(p.lng));
    return etaMinutes([Number(p.prep_minutes)], haversineKm(Number(p.lat), Number(p.lng), lat, lng));
  };
  let scored = scoreCandidates(fused, { parsed, max_price: k.max_price, etaOf, orderedDishes: hist.dishes, orderedRestaurants: hist.restaurants, hasQuery: !!parsed.normalized });
  if (k.max_eta != null) scored = scored.filter((s) => s.eta <= k.max_eta!);
  const why = (s: Scored): string[] => {
    const out: string[] = [];
    const base = String(s.payload.base_name ?? '').toLowerCase();
    for (const t of parsed.terms) if (base.includes(t)) out.push(`name matches "${t}"`);
    const tags = (s.payload.tags as string[]) ?? [];
    for (const t of [...new Set([...parsed.tags, ...(k.tags ?? [])])]) if (tags.includes(t)) out.push(`tag: ${t}`);
    out.push(...s.boosts.map((b) => b.replace(/_/g, ' ')));
    if (!out.length && s.ranks.dense !== undefined && parsed.normalized) out.push('semantic match');
    return out;
  };
  const h = hydrate(user, scored, { city, max_price: k.max_price, min_rating: k.min_rating, max_eta: k.max_eta, veg: input.veg, spice_min: input.spice_min, spice_max: input.spice_max }, why);
  return { entries: h.entries, hidden: h.hidden_unsafe, considered: fused.length };
}

function userPointFor(user: User) {
  const cache = new Map<string, { lat: number; lng: number }>();
  return (city: string, _lat: number, _lng: number) => {
    if (user.lat != null && user.lng != null && user.city === city) return { lat: user.lat, lng: user.lng };
    let c = cache.get(city);
    if (!c) { c = cityCentroid(city); cache.set(city, c); }
    return c;
  };
}

/** A limit written inside the free text ("dosa under 120") counts as stated even if the caller forgot max_price. */
export function priceInText(q: string | undefined): number | undefined {
  if (!q) return undefined;
  q = q.replace(/(\d),(?=\d{3}\b)/g, '$1');
  const m = /\b(?:under|below|within|upto|up to|less than|max|maximum|budget(?: of)?|cheaper than)\b\D{0,12}?(\d{2,5})(?!\d|\s*(?:min|mins|minutes|km|kcal|cal)\b)/i.exec(q) ?? /(?:₹|\brs\.?|\binr)\s*(\d{2,5})/i.exec(q);
  return m ? Number(m[1]) : undefined;
}

function logSearch(user: User, input: SearchDishesInput, parsed: ParsedQuery, category: string, count: number, stretch: { dish_id: string; category: string; price: number; preferred_max: number }[]): void {
  try {
    recordSearch(user, {
      tool: 'search_dishes', query_text: input.query ?? null, category_key: category, cuisine: input.cuisine ?? null,
      stated_max_price: input.max_price ?? priceInText(input.query) ?? null, min_rating: input.min_rating ?? null, veg: input.veg ?? null, result_count: count,
    });
    recordStretchShown(user, stretch);
  } catch (e) { console.error('[personalization] search logging failed:', (e as Error).message); }
}

export async function searchDishes(user: User, rawInput: unknown): Promise<SearchDishesOutput> {
  const input = parse(SearchDishesInput, rawInput ?? {});
  const inText = priceInText(input.query);
  if (inText !== undefined) input.max_price = Math.min(input.max_price ?? Infinity, inText);
  const city = input.city ? resolveCity(input.city) : user.city;
  const limit = input.limit ?? DEFAULT_LIMIT;
  const parsed = parseQuery(input.query);
  const start: Relaxable = { max_eta: input.max_eta, min_rating: input.min_rating, max_price: input.max_price, tags: input.tags?.length ? input.tags : undefined };
  const applied_filters: Record<string, unknown> = {
    query: input.query ?? null, city, diet: user.diet, allergens: user.allergens, is_open: true, veg: input.veg ?? null,
    max_price: input.max_price ?? null, min_rating: input.min_rating ?? null, max_eta: input.max_eta ?? null,
    spice_min: input.spice_min ?? null, spice_max: input.spice_max ?? null, cuisine: input.cuisine ?? null,
    tags: input.tags ?? [], restaurant_id: input.restaurant_id ?? null, excluded_dish_ids: input.exclude_dish_ids?.length ?? 0,
  };
  const notes: string[] = [];

  const deps = getSearchDeps();
  if (deps) {
    try {
      const run = async () => {
        let vector: number[] | undefined;
        if (parsed.normalized) vector = (await embedQuery(deps.embedder, parsed.normalized, parsed.embedText)).vector;
        let best = await attempt(deps, user, input, city, parsed, vector, start);
        let relaxed: RelaxationStep[] = [];
        if (best.entries.length < MIN_RESULTS) {
          for (const rung of ladder(start)) {
            const a = await attempt(deps, user, input, city, parsed, vector, rung.knobs);
            // accept a rung only when it actually yields more results; steps are cumulative
            if (a.entries.length > best.entries.length) { best = a; relaxed = rung.steps; }
            if (best.entries.length >= MIN_RESULTS) break;
          }
        }
        return { best, relaxed };
      };
      const { best, relaxed } = await withTimeout(run(), TIMEOUT_MS);
      const category = categoryKey({ terms: parsed.terms, cuisine: input.cuisine, tags: [...parsed.tags, ...(input.tags ?? [])], topDishName: best.entries[0]?.item.dish.name });
      let pool: Entry[] = best.entries;
      let stretch: Entry[] = [];
      let personalized: PersonalizedMeta = { applied: false, stretch_enabled: flagOn() };
      try {
        const ap = applyPersonalization(best.entries, { userId: user.id, category, statedMaxPrice: input.max_price ?? priceInText(input.query), hasTerms: parsed.terms.length > 0 });
        if (ap) { pool = ap.main; stretch = ap.stretch; personalized = ap.meta; }
      } catch (e) { console.error('[personalization] apply failed, using plain ranking:', (e as Error).message); }
      const picked = groupDiverse(pool.map((e) => ({ ...e, dishId: e.s.dishId, payload: e.s.payload })), { limit: limit - stretch.length, perRestaurant: 2, perBaseNameFill: 3 });
      if (parsed.normalized && picked.length && !picked.some((p) => p.s.ranks.lexical !== undefined)) {
        notes.push(`No dish closely matches "${input.query}" with these filters; these are the nearest alternatives, say so to the user.`);
      }
      if (!picked.length) notes.push('No open, safe dishes match these filters even after relaxing; ask the user which constraint to loosen (diet, allergens, city and open-now are never relaxed).');
      if (stretch.length) notes.push('Dishes with stretch=true are a little above the user\'s usual spend (not within any budget they stated). Say so plainly in one short clause; never claim they fit a budget.');
      const dishes = [...picked.map((p) => p.item), ...stretch.map((e) => e.item)];
      logSearch(user, input, parsed, category, dishes.length, stretch.map((e) => ({ dish_id: e.item.dish.id, category, price: e.item.dish.price, preferred_max: personalized.preferred_max! })));
      return {
        dishes, total_considered: best.considered, hidden_unsafe_count: best.hidden,
        relaxed, applied_filters, source: 'index', notes, personalized,
      };
    } catch (e) {
      console.error('[search_dishes] index path failed, falling back to SQLite:', (e as Error).message);
      if ((e as { code?: string }).code === 'VALIDATION_ERROR') throw e;
      notes.push('semantic index unavailable; used basic name search');
    }
  } else notes.push('semantic index not configured; used basic name search');

  const fb = fallbackSearch(user, { ...input, city }, limit);
  if (fb.note) notes.push(fb.note);
  logSearch(user, input, parsed, categoryKey({ terms: parsed.terms, cuisine: input.cuisine, tags: [...parsed.tags, ...(input.tags ?? [])], topDishName: fb.items[0]?.dish.name }), fb.items.length, []);
  return { dishes: fb.items, total_considered: fb.total, hidden_unsafe_count: fb.hidden_unsafe, relaxed: [], applied_filters, source: 'fallback', notes, personalized: { applied: false, stretch_enabled: flagOn() } };
}
