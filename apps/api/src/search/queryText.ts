/** Query normalisation and light-weight understanding (stopwords, Hinglish synonyms, spice intent). */

const STOP = new Set(['a', 'an', 'the', 'for', 'with', 'and', 'or', 'of', 'in', 'on', 'to', 'me', 'my', 'i', 'want', 'need', 'some',
  'something', 'any', 'under', 'below', 'above', 'than', 'less', 'minutes', 'min', 'mins', 'rs', 'inr', 'good', 'best', 'please', 'show',
  'find', 'get', 'give', 'is', 'are', 'ka', 'ki', 'ke', 'kuch', 'koi', 'ek', 'hai', 'chahiye', 'bhejo', 'lao', 'do', 'wala', 'wali',
  'thoda', 'thodi', 'mera', 'meri', 'mujhe', 'near', 'nearby', 'food', 'dish', 'dishes', 'order']);

/** Hinglish / colloquial words -> English expansion terms (used for lexical tags and the embedding text). */
const SYNONYMS: Record<string, string[]> = {
  meetha: ['sweet', 'dessert'], mithai: ['sweet', 'dessert'], meethi: ['sweet', 'dessert'],
  teekha: ['spicy', 'spicy-forward'], tikha: ['spicy', 'spicy-forward'], chatpata: ['spicy', 'spicy-forward', 'street-food'], chatpati: ['spicy', 'spicy-forward', 'street-food'],
  masaledar: ['spicy', 'spicy-forward'], tadka: ['spicy', 'spicy-forward', 'comfort'], mirch: ['spicy', 'spicy-forward'], mirchi: ['spicy', 'spicy-forward'],
  halka: ['light'], halki: ['light'], nashta: ['breakfast'], naashta: ['breakfast'], subah: ['breakfast'],
  dophar: ['lunch'], raat: ['dinner'], thanda: ['beverage'], thandi: ['beverage'], garam: ['comfort'],
  bhookh: ['heavy'], khana: ['lunch'], sabzi: ['veg'], jaldi: ['snack'], sasta: [],
  christmas: ['festive', 'dessert', 'sweet'], diwali: ['festive', 'sweet'], xmas: ['festive', 'dessert'], festival: ['festive'],
  healthy: ['healthy', 'light'], protein: ['high-protein'], snack: ['snack'], snacks: ['snack'],
  drink: ['beverage'], drinks: ['beverage'], quick: ['snack'], cheap: [], spicy: ['spicy-forward'], hot: ['spicy-forward'],
  mild: ['mild'], light: ['light'], heavy: ['heavy'], comfort: ['comfort'], dessert: ['dessert'], desserts: ['dessert'],
  sweet: ['sweet'], breakfast: ['breakfast'], lunch: ['lunch'], dinner: ['dinner'], fried: ['fried'], grilled: ['grilled'],
  street: ['street-food'],
};
export const KNOWN_TAGS = new Set(['light', 'heavy', 'comfort', 'festive', 'dessert', 'snack', 'street-food', 'healthy', 'high-protein', 'fried',
  'grilled', 'rich', 'spicy-forward', 'mild', 'breakfast', 'lunch', 'dinner', 'shareable', 'sweet', 'beverage']);

export function normalizeQuery(q: string): string {
  return q.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}
export const tokenize = (q: string): string[] => normalizeQuery(q).split(/[\s-]+/).filter(Boolean);

/** Cheap plural stripping so "prawns" hits "Prawn". */
export const stem = (t: string): string => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t);

export interface ParsedQuery {
  normalized: string;
  /** significant words (stopwords removed, stemmed) for base_name matching */
  terms: string[];
  /** vocabulary tags implied by the words (Hinglish/synonyms included) */
  tags: string[];
  wantsSpicy: boolean;
  wantsMild: boolean;
  /** text actually embedded: original plus English expansions */
  embedText: string;
}

export function parseQuery(q: string | undefined): ParsedQuery {
  const normalized = normalizeQuery(q ?? '');
  const toks = tokenize(normalized);
  const terms: string[] = [];
  const tags = new Set<string>();
  const extra: string[] = [];
  for (const t of toks) {
    const syn = SYNONYMS[t];
    if (syn) for (const s of syn) { if (KNOWN_TAGS.has(s)) tags.add(s); if (!toks.includes(s)) extra.push(s); }
    if (STOP.has(t) || /^\d+$/.test(t)) continue;
    terms.push(stem(t));
  }
  const wantsSpicy = toks.some((t) => ['spicy', 'hot', 'teekha', 'tikha', 'chatpata', 'chatpati', 'masaledar', 'mirch', 'mirchi', 'fiery'].includes(t));
  const wantsMild = toks.some((t) => ['mild', 'bland', 'kids', 'kid'].includes(t)) || (/not (too )?spicy/.test(normalized)) || (/kam teekh|kam tikh|no spice/.test(normalized));
  return { normalized, terms: [...new Set(terms)], tags: [...tags], wantsSpicy: wantsSpicy && !wantsMild, wantsMild, embedText: [normalized, ...new Set(extra)].filter(Boolean).join(' ') };
}
