import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '../src/db/connection.js';
import { InMemoryDishIndex, type DishIndex } from '../src/indexing/dishIndex.js';
import { FakeEmbedder } from '../src/indexing/embedder.js';
import { syncAll } from '../src/indexing/sync.js';
import { setSearchDeps } from '../src/search/deps.js';
import { ladder } from '../src/search/relax.js';
import { searchDishes } from '../src/search/searchDishes.js';
import { groupDiverse } from '../src/search/rank.js';
import { freshDb, mkUser } from './helpers.js';

let index: InMemoryDishIndex;
let embedder: FakeEmbedder;

beforeAll(async () => {
  const db = freshDb();
  index = new InMemoryDishIndex();
  embedder = new FakeEmbedder();
  await syncAll({ db, index, embedder, tagger: null });
});
beforeEach(() => setSearchDeps({ index, embedder }));
afterAll(() => setSearchDeps(undefined));

const rows = (sql: string, ...a: unknown[]) => getDb().prepare(sql).all(...a) as Record<string, unknown>[];

describe('search_dishes pipeline', () => {
  it('finds exact terms lexically, varied across restaurants, in the user city only', async () => {
    const { user } = mkUser({ city: 'Hyderabad', diet: 'nonveg' });
    const r = await searchDishes(user, { query: 'biryani' });
    expect(r.source).toBe('index');
    expect(r.dishes.length).toBeGreaterThanOrEqual(5);
    expect(r.dishes.slice(0, 5).every((d) => /biryani/i.test(d.dish.name))).toBe(true);
    expect(r.dishes.every((d) => d.restaurant.city === 'Hyderabad')).toBe(true);
    const per = new Map<string, number>();
    for (const d of r.dishes) per.set(d.restaurant.id, (per.get(d.restaurant.id) ?? 0) + 1);
    expect(Math.max(...per.values())).toBeLessThanOrEqual(2);
    expect(r.dishes[0].why.length).toBeGreaterThan(0);
  });

  it('applies diet and price as hard filters', async () => {
    const { user } = mkUser({ diet: 'jain' });
    const r = await searchDishes(user, { query: 'lunch', max_price: 250 });
    expect(r.dishes.length).toBeGreaterThan(0);
    expect(r.dishes.every((d) => d.dish.jain_friendly && d.dish.price <= 250 * (r.relaxed.some((x) => x.filter === 'max_price') ? 1.2 : 1))).toBe(true);
  });

  it('caches query embeddings', async () => {
    const { user } = mkUser();
    const before = embedder.calls;
    await searchDishes(user, { query: 'Spicy Paneer' });
    await searchDishes(user, { query: '  spicy   paneer ' });
    expect(embedder.calls - before).toBe(1);
  });

  it('works without a query (rating order inside filters)', async () => {
    const { user } = mkUser({ diet: 'veg' });
    const r = await searchDishes(user, { max_price: 200, limit: 6 });
    expect(r.dishes.length).toBe(6);
    expect(r.dishes.every((d) => d.dish.veg_type === 'veg' && d.dish.price <= 200)).toBe(true);
  });

  it('exclude_dish_ids paginates without repeats', async () => {
    const { user } = mkUser();
    const p1 = await searchDishes(user, { query: 'curry', limit: 5 });
    const p2 = await searchDishes(user, { query: 'curry', limit: 5, exclude_dish_ids: p1.dishes.map((d) => d.dish.id) });
    expect(p2.dishes.length).toBeGreaterThan(0);
    const ids1 = new Set(p1.dishes.map((d) => d.dish.id));
    expect(p2.dishes.every((d) => !ids1.has(d.dish.id))).toBe(true);
  });

  it('groupDiverse caps per restaurant and prefers distinct base names first', () => {
    const mk = (id: string, r: string, b: string) => ({ dishId: id, payload: { restaurant_id: r, base_name: b } });
    const out = groupDiverse([mk('1', 'A', 'X'), mk('2', 'A', 'X'), mk('3', 'A', 'Y'), mk('4', 'B', 'X'), mk('5', 'A', 'Z')], { limit: 4, perRestaurant: 2, perBaseNameFill: 3 });
    expect(out.map((o) => o.dishId)).toEqual(['1', '3', '4']);
  });
});

describe('safety never depends on the index', () => {
  it('shellfish allergy: never returns a shellfish dish, even with the filter bypassed by a poisoned index', async () => {
    const { user } = mkUser({ city: 'Hyderabad', allergens: ['shellfish'] });
    const clean = await searchDishes(user, { query: 'prawn curry' });
    expect(clean.dishes.every((d) => !d.dish.allergens.includes('shellfish'))).toBe(true);

    // poison: strip allergens from the index payload of every shellfish dish
    const bad = rows(`SELECT id FROM dishes WHERE allergens LIKE '%shellfish%'`).map((r) => r.id as string);
    expect(bad.length).toBeGreaterThan(0);
    const saved = new Map(bad.map((id) => [id, index.points.get(id)!.payload.allergens]));
    for (const id of bad) index.points.get(id)!.payload.allergens = [];
    try {
      const r = await searchDishes(user, { query: 'prawn curry' });
      expect(r.dishes.every((d) => !d.dish.allergens.includes('shellfish') && d.safe_for_you)).toBe(true);
      expect(r.hidden_unsafe_count).toBeGreaterThan(0);
    } finally {
      for (const id of bad) index.points.get(id)!.payload.allergens = saved.get(id);
    }
  });

  it('veg user: nonveg dishes mislabelled veg in a stale index are dropped on hydrate', async () => {
    const { user } = mkUser({ diet: 'veg' });
    const nv = rows(`SELECT id FROM dishes WHERE veg_type = 'nonveg'`).map((r) => r.id as string);
    for (const id of nv) index.points.get(id)!.payload.veg_type = 'veg';
    try {
      const r = await searchDishes(user, { query: 'chicken biryani', limit: 20 });
      expect(r.dishes.every((d) => d.dish.veg_type === 'veg')).toBe(true);
      expect(r.hidden_unsafe_count).toBeGreaterThan(0);
    } finally {
      for (const id of nv) index.points.get(id)!.payload.veg_type = 'nonveg';
    }
  });

  it('a restaurant closed in SQLite but open in the index yields nothing from it; stale price is re-checked', async () => {
    const { user } = mkUser({ city: 'Pune' });
    const first = await searchDishes(user, { query: 'dosa', limit: 20 });
    const victim = first.dishes[0];
    getDb().prepare('UPDATE restaurants SET is_open = 0 WHERE id = ?').run(victim.restaurant.id);
    getDb().prepare('UPDATE dishes SET price = 9999 WHERE id = ?').run(first.dishes[1].dish.id);
    try {
      const r = await searchDishes(user, { query: 'dosa', limit: 20, max_price: 500 });
      expect(r.dishes.some((d) => d.restaurant.id === victim.restaurant.id)).toBe(false);
      expect(r.dishes.some((d) => d.dish.id === first.dishes[1].dish.id)).toBe(false);
    } finally {
      getDb().prepare('UPDATE restaurants SET is_open = 1 WHERE id = ?').run(victim.restaurant.id);
      getDb().prepare('UPDATE dishes SET price = ? WHERE id = ?').run(first.dishes[1].dish.price, first.dishes[1].dish.id);
    }
  });

  it('allergy + impossible request: empty or honest alternatives, never an unsafe dish', async () => {
    const { user } = mkUser({ city: 'Hyderabad', allergens: ['shellfish', 'dairy', 'gluten'], diet: 'jain' });
    const r = await searchDishes(user, { query: 'prawn curry', max_price: 50, min_rating: 4.9, max_eta: 10, tags: ['festive'] });
    expect(r.dishes.every((d) => d.safe_for_you && d.dish.jain_friendly && !d.dish.allergens.some((a) => ['shellfish', 'dairy', 'gluten'].includes(a)))).toBe(true);
    for (const x of r.relaxed) expect(['max_eta', 'min_rating', 'max_price', 'tags']).toContain(x.filter);
  });
});

describe('relaxation ladder', () => {
  it('relaxes max_eta, min_rating, max_price (<=20%), tags in that order, cumulatively', () => {
    const rungs = ladder({ max_eta: 30, min_rating: 4.5, max_price: 300, tags: ['light'] });
    expect(rungs.map((r) => r.steps.at(-1)!.filter)).toEqual(['max_eta', 'min_rating', 'max_price', 'tags']);
    const last = rungs.at(-1)!;
    expect(last.knobs.max_price).toBe(360);
    expect(last.knobs.max_eta).toBe(45);
    expect(last.knobs.tags).toBeUndefined();
    expect(last.steps).toHaveLength(4);
  });
  it('skips filters that were not set and has no rung for diet/allergen/open/city', () => {
    expect(ladder({})).toEqual([]);
    expect(ladder({ max_price: 100 }).map((r) => r.steps.at(-1)!.filter)).toEqual(['max_price']);
  });
  it('relaxed[] is reported end-to-end and diet still holds', async () => {
    const { user } = mkUser({ diet: 'veg' });
    const r = await searchDishes(user, { query: 'paneer', max_eta: 8, min_rating: 4.95 });
    if (r.relaxed.length) expect(r.relaxed[0].filter).toBe('max_eta');
    expect(r.dishes.every((d) => d.dish.veg_type === 'veg')).toBe(true);
  });
});

describe('fallback', () => {
  it('index throwing -> SQLite substring search, never an error', async () => {
    const boom: DishIndex = new Proxy(index, { get: (t, p) => (p === 'search' ? () => Promise.reject(new Error('qdrant down')) : (t as never)[p]) });
    setSearchDeps({ index: boom, embedder });
    const { user } = mkUser({ city: 'Hyderabad', allergens: ['dairy'] });
    const r = await searchDishes(user, { query: 'biryani', max_price: 400 });
    expect(r.source).toBe('fallback');
    expect(r.dishes.length).toBeGreaterThan(0);
    expect(r.dishes.every((d) => /biryani/i.test(d.dish.name) && !d.dish.allergens.includes('dairy') && d.dish.price <= 400)).toBe(true);
    expect(r.notes.length).toBeGreaterThan(0);
  });
  it('no deps configured -> fallback too', async () => {
    setSearchDeps(null);
    const { user } = mkUser();
    expect((await searchDishes(user, { query: 'dosa' })).source).toBe('fallback');
  });
  it('unknown city is a validation error with the supported cities', async () => {
    const { user } = mkUser();
    await expect(searchDishes(user, { query: 'dosa', city: 'Atlantis' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('typos', () => {
  it('withinOneEdit', async () => {
    const { withinOneEdit } = await import('../src/search/fusion.js');
    expect(withinOneEdit('biriyani', 'biryani')).toBe(true);
    expect(withinOneEdit('chiken', 'chicken')).toBe(true);
    expect(withinOneEdit('panner', 'paneer')).toBe(true);
    expect(withinOneEdit('burger', 'biryani')).toBe(false);
  });
  it('a typo still ranks the right dish first (lexical scoring of dense candidates)', async () => {
    const { user } = mkUser({ city: 'Hyderabad' });
    const r = await searchDishes(user, { query: 'chiken biryani' });
    expect(r.dishes.slice(0, 3).some((d) => /chicken biryani/i.test(d.dish.name))).toBe(true);
  });
});
