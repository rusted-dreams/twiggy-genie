import type { DebugHit } from '../indexing/dishIndex.js';
import { stem, tokenize } from './queryText.js';

export interface Fused { dishId: string; payload: Record<string, unknown>; score: number; dense?: number; lexical?: number; ranks: { dense?: number; lexical?: number } }

export const RRF_K = 60;

/** True when a and b differ by at most one insertion, deletion, substitution or adjacent swap. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true; // substitution
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // swap
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
}

/** Lexical score: weighted overlap of query terms/tags with base_name tokens and tags. Name hits count more than tag hits. */
export function lexicalScore(payload: Record<string, unknown>, terms: string[], tags: string[]): number {
  const nameToks = new Set(tokenize(String(payload.base_name ?? '')).map(stem));
  const cuisineToks = new Set(tokenize(String(payload.cuisine ?? '')).map(stem));
  const dishTags = new Set((payload.tags as string[]) ?? []);
  let s = 0;
  for (const t of terms) {
    if (nameToks.has(t)) s += 3;
    else if ([...nameToks].some((n) => n.startsWith(t) || (t.length > 4 && t.startsWith(n) && n.length > 3))) s += 1.5;
    else if (t.length >= 5 && [...nameToks].some((n) => n.length >= 5 && withinOneEdit(t, n))) s += 2.5; // typos: "biriyani", "chiken"
    else if (cuisineToks.has(t)) s += 2;
    if (dishTags.has(t)) s += 1;
  }
  for (const g of tags) if (dishTags.has(g)) s += 1;
  return s;
}

/** Reciprocal Rank Fusion of the dense list and the (code-ranked) lexical list. Done in code: Qdrant's native fusion
 *  only fuses vector prefetches, and our lexical branch is a filtered text match, not a vector query. */
export function fuse(dense: DebugHit[], lexical: DebugHit[], terms: string[], tags: string[], weights = { dense: 1, lexical: 1 }): Fused[] {
  // Score the union: dense candidates get lexical credit too (this is what rescues typos the text index cannot match).
  const pool = new Map<string, DebugHit>();
  for (const h of [...lexical, ...dense]) if (!pool.has(h.dishId)) pool.set(h.dishId, h);
  const lex = [...pool.values()]
    .map((h) => ({ h, s: lexicalScore(h.payload, terms, tags) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (b.h.payload.rating as number) - (a.h.payload.rating as number));
  const map = new Map<string, Fused>();
  const touch = (h: DebugHit): Fused => {
    let f = map.get(h.dishId);
    if (!f) { f = { dishId: h.dishId, payload: h.payload, score: 0, ranks: {} }; map.set(h.dishId, f); }
    return f;
  };
  // Dense ties (identical vectors) share one rank so a restaurant is not preferred by arbitrary index order.
  let rank = 0;
  let prev: number | undefined;
  dense.forEach((h, i) => {
    if (prev === undefined || Math.abs(h.score - prev) > 1e-6) rank = i + 1;
    prev = h.score;
    const f = touch(h);
    f.dense = h.score; f.ranks.dense = rank; f.score += weights.dense / (RRF_K + rank);
  });
  let lr = 0;
  let lprev: number | undefined;
  lex.forEach((x, i) => {
    if (lprev === undefined || x.s !== lprev) lr = i + 1;
    lprev = x.s;
    const f = touch(x.h);
    f.lexical = x.s; f.ranks.lexical = lr; f.score += weights.lexical / (RRF_K + lr);
  });
  return [...map.values()].sort((a, b) => b.score - a.score);
}
