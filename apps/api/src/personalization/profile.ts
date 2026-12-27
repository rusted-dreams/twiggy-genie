import { getDb } from '../db/connection.js';

export const MIN_OBSERVATIONS = 3;
export const HALF_LIFE_DAYS = 30;
export const KIND_WEIGHT = { stated_limit: 1.0, ordered: 1.0, added: 0.4 } as const;
export type ObsKind = keyof typeof KIND_WEIGHT;
const DAY = 86_400_000;

export interface Obs { price: number; weight: number; created_at: number }

/** Global kill switch: PERSONALIZATION=off. Read at call time so tests can flip it. */
export const globallyEnabled = (): boolean => (process.env.PERSONALIZATION ?? '').trim().toLowerCase() !== 'off';

export function userEnabled(userId: string): boolean {
  if (!globallyEnabled()) return false;
  const r = getDb().prepare('SELECT personalization_enabled AS e FROM user_prefs WHERE user_id = ?').get(userId) as { e: number } | undefined;
  return r ? r.e === 1 : true;
}

export function setUserEnabled(userId: string, enabled: boolean): void {
  getDb().prepare('INSERT INTO user_prefs (user_id, personalization_enabled) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET personalization_enabled = excluded.personalization_enabled')
    .run(userId, enabled ? 1 : 0);
}

/**
 * Weighted 75th percentile of prices; each weight is kind-weight x 0.5^(age / half-life).
 * null when there are fewer than MIN_OBSERVATIONS observations.
 */
export function preferredMax(obs: Obs[], now: number = Date.now()): number | null {
  if (obs.length < MIN_OBSERVATIONS) return null;
  const w = obs.map((o) => ({ price: o.price, w: o.weight * Math.pow(0.5, Math.max(0, now - o.created_at) / (HALF_LIFE_DAYS * DAY)) }))
    .sort((a, b) => a.price - b.price);
  const total = w.reduce((s, x) => s + x.w, 0);
  if (!(total > 0)) return null;
  let cum = 0;
  for (const x of w) { cum += x.w; if (cum >= 0.75 * total - 1e-12) return Math.round(x.price); }
  return Math.round(w[w.length - 1].price);
}

export interface Band { category: string; preferred_max: number | null; observations: number }

export function observationsFor(userId: string, category: string): Obs[] {
  return getDb().prepare('SELECT price, weight, created_at FROM price_observations WHERE user_id = ? AND category_key = ?').all(userId, category) as Obs[];
}

export function bandFor(userId: string, category: string, now: number = Date.now()): Band {
  const obs = observationsFor(userId, category);
  return { category, preferred_max: preferredMax(obs, now), observations: obs.length };
}

/** Every category the user has observations for, computed on read. */
export function allBands(userId: string, now: number = Date.now()): (Band & { last_seen_at: number; by_kind: Record<ObsKind, number> })[] {
  const rows = getDb().prepare('SELECT category_key, price, weight, created_at, kind FROM price_observations WHERE user_id = ?').all(userId) as
    { category_key: string; price: number; weight: number; created_at: number; kind: ObsKind }[];
  const by = new Map<string, typeof rows>();
  for (const r of rows) { const l = by.get(r.category_key) ?? []; l.push(r); by.set(r.category_key, l); }
  return [...by.entries()].map(([category, list]) => {
    const by_kind: Record<ObsKind, number> = { stated_limit: 0, ordered: 0, added: 0 };
    for (const r of list) by_kind[r.kind]++;
    return { category, preferred_max: preferredMax(list, now), observations: list.length, last_seen_at: Math.max(...list.map((r) => r.created_at)), by_kind };
  }).sort((a, b) => b.observations - a.observations || a.category.localeCompare(b.category));
}
