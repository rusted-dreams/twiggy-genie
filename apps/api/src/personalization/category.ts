/** Deterministic category keys for price bands. Pure functions, no DB. */

const SIZE_SUFFIX = /\s*\([^)]*\)\s*$/;

/** "Masala Dosa (Large)" -> "masala dosa". */
export function normalizeBaseName(name: string): string {
  return name.replace(SIZE_SUFFIX, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

const stem = (t: string): string => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t);

/** Dish family = head noun (last word) of the normalised base name: "Mysore Masala Dosa (Large)" -> "dosa". */
export function dishFamily(name: string): string {
  const words = normalizeBaseName(name).split(/[^a-z0-9]+/).filter(Boolean);
  return words.length ? stem(words[words.length - 1]) : 'any';
}

const slug = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export interface CategoryInput {
  /** significant (stemmed, stopword-free) query terms, as produced by parseQuery().terms */
  terms?: string[];
  cuisine?: string | null;
  tags?: string[];
  /** name of the top-ranked result, if any */
  topDishName?: string | null;
}

/**
 * 1) the query lexically matches the top result's base name -> that dish's family ("dosa"),
 * 2) else the cuisine filter, 3) else the first tag, 4) else 'any'.
 */
export function categoryKey(i: CategoryInput): string {
  if (i.topDishName && i.terms?.length) {
    const base = normalizeBaseName(i.topDishName);
    if (i.terms.some((t) => base.includes(t))) return dishFamily(i.topDishName);
  }
  if (i.cuisine && slug(i.cuisine)) return slug(i.cuisine);
  const tag = i.tags?.find((t) => slug(t));
  if (tag) return slug(tag);
  return 'any';
}
