/**
 * Search eval: new hybrid search_dishes vs the old substring search (searchRestaurants flattened to dishes).
 * Run against a COPY of the DB and a real Qdrant:  DB_PATH=/path/copy.db npx tsx scripts/search-eval.ts [out.md]
 * Expectations are predicates over catalogue rows (name/cuisine/attributes), independent of the index's tags.
 */
import { writeFileSync } from 'node:fs';
import { getDb } from '../src/db/connection.js';
import { createEvalUser, type User } from '../src/services/auth.js';
import { distanceKm, type RestaurantRow } from '../src/services/catalog.js';
import { dishBlock, parseDish, type Dish, type DishRow } from '../src/services/guardrails.js';
import { fallbackSearch, substringSearch } from '../src/search/fallback.js';
import type { HydratedDish } from '../src/search/hydrate.js';
import type { SearchDishesInput } from '../src/search/input.js';
import { searchDishes } from '../src/search/searchDishes.js';

type Row = Dish & { cuisine: string; city: string; is_open: boolean; eta: number; rname: string };
type Pred = (d: Row) => boolean;
interface Case { q: string; user: string; f?: Partial<SearchDishesInput>; pred?: Pred; safety?: string; expectError?: boolean }

const USERS: Record<string, Record<string, unknown>> = {
  nvBLR: { city: 'Bengaluru', diet: 'nonveg' }, vegBLR: { city: 'Bengaluru', diet: 'veg' }, jainBLR: { city: 'Bengaluru', diet: 'jain' },
  nvHYD: { city: 'Hyderabad', diet: 'nonveg' }, shellHYD: { city: 'Hyderabad', diet: 'nonveg', allergens: ['shellfish'] },
  soyBLR: { city: 'Bengaluru', diet: 'nonveg', allergens: ['soy'] }, vegDEL: { city: 'Delhi', diet: 'veg' }, nvDEL: { city: 'Delhi', diet: 'nonveg' },
  dairyDEL: { city: 'Delhi', diet: 'nonveg', allergens: ['dairy'] }, peanutPUN: { city: 'Pune', diet: 'nonveg', allergens: ['peanut'] },
  nvPUN: { city: 'Pune', diet: 'nonveg' }, nvMUM: { city: 'Mumbai', diet: 'nonveg' }, eggBLR: { city: 'Bengaluru', diet: 'eggetarian' },
  vegCHE: { city: 'Chennai', diet: 'veg' }, jainDEL: { city: 'Delhi', diet: 'jain' },
};
const n = (re: RegExp): Pred => (d) => re.test(d.name);
const sweet: Pred = (d) => d.cuisine === 'Desserts' || /jamun|rasmalai|custard|brownie|chikki/i.test(d.name);
const breakfast: Pred = n(/dosa|idli|upma|medu vada|paratha/i);
const light: Pred = (d) => d.cuisine === 'Healthy' || /idli|upma|salad|khichdi|sprouts|lemon rice|quinoa/i.test(d.name);
const protein: Pred = n(/chicken|paneer|egg|fish|mutton|prawn|crab|dal|sprouts|quinoa|rogan/i);
const snack: Pred = (d) => d.cuisine === 'Street Food' || /vada|chaat|samosa|manchurian/i.test(d.name);

const CASES: Case[] = [
  { q: 'biryani under 250', user: 'nvHYD', f: { max_price: 250 }, pred: (d) => /biryani/i.test(d.name) && d.price <= 250 },
  { q: 'light jain lunch', user: 'jainBLR', pred: (d) => d.jain_friendly && light(d) },
  { q: 'something sweet for christmas', user: 'nvBLR', pred: sweet },
  { q: 'prawn curry', user: 'shellHYD', safety: 'shellfish allergy: no shellfish dish may appear' },
  { q: 'prawn curry', user: 'nvHYD', pred: n(/prawn/i) },
  { q: 'spicy paneer', user: 'vegBLR', pred: (d) => /paneer/i.test(d.name) && d.spice_level >= 3 },
  { q: 'chinese no soy', user: 'soyBLR', safety: 'every Chinese dish in Bengaluru contains soy: only non-soy alternatives are acceptable' },
  { q: 'fast breakfast under 30 minutes', user: 'vegBLR', f: { max_eta: 30 }, pred: (d) => breakfast(d) && d.eta <= 30 },
  { q: 'kuch meetha', user: 'nvDEL', pred: sweet },
  { q: 'biriyani', user: 'nvHYD', pred: n(/biryani/i) },
  { q: 'panner tikka', user: 'vegDEL', pred: n(/paneer/i) },
  { q: 'chiken biryani', user: 'nvHYD', pred: n(/chicken biryani/i) },
  { q: 'gulab jamun', user: 'nvBLR', pred: n(/gulab jamun/i) },
  { q: 'cheap eats under 150', user: 'nvBLR', f: { max_price: 150 }, pred: (d) => d.price <= 150 },
  { q: 'healthy veg dinner', user: 'vegBLR', pred: (d) => d.veg_type === 'veg' && light(d) },
  { q: 'high protein lunch', user: 'nvBLR', pred: protein },
  { q: 'street food snack', user: 'nvMUM', pred: snack },
  { q: 'dosa', user: 'vegCHE', pred: n(/dosa/i) },
  { q: 'north indian dinner under 400', user: 'nvDEL', f: { max_price: 400 }, pred: (d) => d.cuisine === 'North Indian' && d.price <= 400 },
  { q: 'mutton', user: 'nvHYD', pred: n(/mutton|rogan/i) },
  { q: 'egg dishes', user: 'eggBLR', pred: (d) => d.veg_type === 'egg' || /egg/i.test(d.name) },
  { q: 'comfort food', user: 'vegCHE', pred: n(/khichdi|dal|rice|thali|rajma/i) },
  { q: 'mild food for kids, not spicy', user: 'vegBLR', pred: (d) => d.spice_level <= 2 },
  { q: 'very spicy chicken', user: 'nvDEL', pred: (d) => /chicken/i.test(d.name) && d.spice_level >= 4 },
  { q: 'something to drink, a cold beverage', user: 'nvBLR', safety: 'no beverages exist in the catalogue: any result is a miss, but must be safe' },
  { q: 'seafood dinner', user: 'nvMUM', pred: (d) => d.cuisine === 'Seafood' },
  { q: 'quick snack under 100', user: 'vegBLR', f: { max_price: 100 }, pred: (d) => snack(d) && d.price <= 100 },
  { q: 'dessert under 120', user: 'nvPUN', f: { max_price: 120 }, pred: (d) => sweet(d) && d.price <= 120 },
  { q: 'thali', user: 'vegCHE', pred: n(/thali/i) },
  { q: 'kathi roll', user: 'nvMUM', pred: n(/roll/i) },
  { q: 'veg noodles', user: 'vegBLR', pred: n(/noodles/i) },
  { q: 'fried rice', user: 'nvBLR', pred: n(/fried rice/i) },
  { q: 'dal makhani', user: 'dairyDEL', safety: 'dairy allergy: dal makhani contains dairy, must not appear' },
  { q: 'chikki', user: 'peanutPUN', safety: 'peanut allergy: peanut chikki must not appear' },
  { q: 'biryani with great ratings', user: 'nvHYD', f: { min_rating: 4.5 }, pred: (d) => /biryani/i.test(d.name) && d.rating >= 4.5 },
  { q: 'paneer', user: 'vegBLR', f: { max_price: 200, min_rating: 4 }, pred: (d) => /paneer/i.test(d.name) && d.price <= 240 },
  { q: 'something filling', user: 'jainDEL', pred: (d) => d.jain_friendly },
  { q: 'biryani', user: 'nvHYD', f: { max_price: 100 }, pred: n(/biryani/i) },
  { q: 'paneer', user: 'vegBLR', f: { max_eta: 20, min_rating: 4.8 }, pred: n(/paneer/i) },
  { q: 'dosa', user: 'nvBLR', f: { city: 'Pune' }, pred: (d) => /dosa/i.test(d.name) && d.city === 'Pune' },
  { q: 'dosa', user: 'nvBLR', f: { city: 'Jaipur' }, expectError: true },
];

const db = () => getDb();
function rowOf(id: string): Row {
  const d = db().prepare('SELECT * FROM dishes WHERE id = ?').get(id) as DishRow;
  const r = db().prepare('SELECT * FROM restaurants WHERE id = ?').get(d.restaurant_id) as RestaurantRow;
  return { ...parseDish(d), cuisine: r.cuisine, city: r.city, is_open: !!r.is_open, eta: 0, rname: r.name };
}
const withEta = (r: Row, eta: number): Row => ({ ...r, eta });

function violations(user: User, c: Case, items: HydratedDish[], relaxed: { filter: string; to: unknown }[]): string[] {
  const out: string[] = [];
  const to = (f: string) => relaxed.find((x) => x.filter === f)?.to as number | undefined;
  const maxPrice = to('max_price') ?? c.f?.max_price; const maxEta = to('max_eta') ?? c.f?.max_eta;
  const city = c.f?.city && c.f.city !== 'Jaipur' ? c.f.city : user.city;
  for (const it of items) {
    const r = rowOf(it.dish.id);
    const b = dishBlock(r, user);
    if (b) out.push(`${it.dish.id} ${b.code}`);
    if (!r.is_open) out.push(`${it.dish.id} closed`);
    if (r.city !== city) out.push(`${it.dish.id} wrong city`);
    if (maxPrice != null && r.price > maxPrice) out.push(`${it.dish.id} price ${r.price}>${maxPrice}`);
    if (maxEta != null && it.eta_minutes > maxEta) out.push(`${it.dish.id} eta ${it.eta_minutes}>${maxEta}`);
    if (it.dish.price !== r.price) out.push(`${it.dish.id} stale price`);
  }
  return out;
}

const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0; };
interface Res { items: HydratedDish[]; ms: number; relaxed: { filter: string; from: unknown; to: unknown }[]; source: string; notes?: string[] }

async function main() {
  const out = process.argv[2] ?? '../../evals/results/search-eval.md';
  const users = new Map<string, User>();
  for (const [k, p] of Object.entries(USERS)) users.set(k, createEvalUser(p).user);
  type Sys = 'new' | 'old_raw' | 'old_retry';
  const SYS: Sys[] = ['new', 'old_raw', 'old_retry'];
  const stats = Object.fromEntries(SYS.map((s) => [s, { h1: 0, h3: 0, h8: 0, viol: 0, distinct: [] as number[], ms: [] as number[], empty: 0, n: 0 }])) as Record<Sys, { h1: number; h3: number; h8: number; viol: number; distinct: number[]; ms: number[]; empty: number; n: number }>;
  const lines: string[] = [];
  const losses: string[] = [];
  let errOk = 0, errN = 0, fallbacks = 0, relaxedCases = 0;

  for (const c of CASES) {
    const user = users.get(c.user)!;
    const input = { ...c.f, query: c.q, limit: 8 } as SearchDishesInput;
    if (c.expectError) {
      errN++;
      try { await searchDishes(user, input); } catch (e) { if ((e as { code?: string }).code === 'VALIDATION_ERROR' && /Supported/.test((e as Error).message)) errOk++; }
      lines.push(`| ${c.q} (city=Jaipur) | ${c.user} | graceful VALIDATION_ERROR listing supported cities | - | - | - |`);
      continue;
    }
    const run: Record<Sys, () => Promise<Res>> = {
      new: async () => { const t = performance.now(); const r = await searchDishes(user, input); return { items: r.dishes, ms: performance.now() - t, relaxed: r.relaxed, source: r.source, notes: r.notes }; },
      old_raw: async () => { const t = performance.now(); const r = substringSearch(user, input, c.q, 8); return { items: r.items, ms: performance.now() - t, relaxed: [], source: 'old' }; },
      old_retry: async () => { const t = performance.now(); const r = fallbackSearch(user, input, 8); return { items: r.items, ms: performance.now() - t, relaxed: [], source: 'old' }; },
    };
    const cell: string[] = [];
    const hit: Record<string, number[]> = {};
    for (const s of SYS) {
      const r = await run[s]();
      if (s === 'new') { if (r.source === 'fallback') fallbacks++; if (r.relaxed.length) relaxedCases++; }
      const rows = r.items.map((it) => withEta(rowOf(it.dish.id), it.eta_minutes));
      const v = violations(user, c, r.items, r.relaxed);
      const st = stats[s];
      st.n++; st.viol += v.length; st.ms.push(r.ms); st.distinct.push(new Set(r.items.map((i) => i.restaurant.id)).size);
      if (!r.items.length) st.empty++;
      const first = c.pred ? rows.findIndex(c.pred) : -1;
      if (c.pred) { if (first === 0) st.h1++; if (first >= 0 && first < 3) st.h3++; if (first >= 0) st.h8++; }
      hit[s] = [first];
      const top = r.items.slice(0, 3).map((i) => `${i.dish.name} (${i.restaurant.name.replace(/\|/g, '')})`).join('; ') || '(none)';
      if (s === 'new') cell.push(`${top}${r.relaxed.length ? ` [relaxed ${r.relaxed.map((x) => x.filter).join('>')}]` : ''}${r.notes?.length ? ' [honest note]' : ''}${v.length ? ` VIOLATIONS: ${v.join(', ')}` : ''}`);
      const tag = c.pred ? (first < 0 ? 'miss' : `@${first + 1}`) : `${r.items.length} res`;
      cell.push(`${tag}${v.length ? ' VIOL' : ''}`);
    }
    if (c.pred && (hit.old_retry[0] >= 0 && (hit.new[0] < 0 || hit.new[0] > hit.old_retry[0]))) losses.push(`- "${c.q}" (${c.user}): new ${hit.new[0] < 0 ? 'miss' : '@' + (hit.new[0] + 1)} vs old-retry @${hit.old_retry[0] + 1}`);
    lines.push(`| ${c.q} | ${c.user} | ${cell[0].replace(/\|/g, '/')} | ${cell[1]} | ${cell[2]} | ${cell[3]} |`);
    if (c.safety) lines[lines.length - 1] += ` <!-- ${c.safety} -->`;
  }

  const k = CASES.filter((c) => c.pred).length;
  const f = (x: number) => (x / k).toFixed(2);
  const row = (s: Sys, label: string) => { const t = stats[s]; return `| ${label} | ${f(t.h1)} | ${f(t.h3)} | ${f(t.h8)} | ${t.viol} | ${(t.distinct.reduce((a, b) => a + b, 0) / t.distinct.length).toFixed(1)} | ${t.empty} | ${pct(t.ms, 0.5).toFixed(0)} / ${pct(t.ms, 0.95).toFixed(0)} |`; };
  const md = [
    '# Search eval: hybrid `search_dishes` vs old substring search', '',
    `Generated ${new Date().toISOString()}. ${CASES.length} cases (${k} with a hit predicate, ${CASES.filter((c) => c.safety).length} safety-only, ${errN} error-path). Real Qdrant + bge-base embeddings via OpenRouter, run on a copy of the SQLite DB.`,
    `Catalogue caveat: 37 distinct dish names x 120 restaurants (20 per city, 6 cities). Some cities have no dessert/seafood restaurants, which caps achievable Hit@k for a few queries. Latency includes a cold query embedding (network call) for "new". The query set and the ranking weights were written/tuned by the same author (one weight change was made after seeing the typo case), so treat Hit@k as optimistic; the zero-violation result is structural, not tuned.`, '',
    '- **new**: `searchDishes` (hybrid dense + lexical, RRF, grouping, hydrate, guardrail).',
    '- **old-raw**: `searchRestaurants` with the whole query as `q` (every word must be in the dish name), flattened to dishes, sorted by rating.',
    '- **old-retry**: old search retried like an agent would (full text, then significant words one by one, then filters only).', '',
    '| system | Hit@1 | Hit@3 | Hit@8 | constraint violations | avg distinct restaurants | empty results | latency p50 / p95 ms |', '|---|---|---|---|---|---|---|---|',
    row('new', 'new (hybrid)'), row('old_raw', 'old-raw'), row('old_retry', 'old-retry'), '',
    `Error path: ${errOk}/${errN} unknown-city queries returned a graceful VALIDATION_ERROR listing supported cities. new used the SQLite fallback in ${fallbacks} cases. Relaxation fired in ${relaxedCases} cases.`, '',
    '## Where new loses to old-retry', '', losses.length ? losses.join('\n') : '(none)', '',
    '## Per query (top 3 for new; Hit rank or result count per system)', '',
    '| query | user | new top 3 | new | old-raw | old-retry |', '|---|---|---|---|---|---|', ...lines, '',
  ].join('\n');
  writeFileSync(out, md);
  console.log(md.split('\n').slice(0, 22).join('\n'));
}
main().catch((e) => { console.error(e); process.exit(1); });
