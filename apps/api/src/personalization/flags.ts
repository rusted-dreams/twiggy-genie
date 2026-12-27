import { getDb } from '../db/connection.js';

export const FLAG_STRETCH = 'stretch_picks';
export const FLAG_KEYS = [FLAG_STRETCH] as const;
export type FlagKey = (typeof FLAG_KEYS)[number];

/** Default from env PERSONALIZATION_STRETCH=on|off (read at call time); unset or anything else = OFF. */
export const stretchEnvDefault = (): boolean => (process.env.PERSONALIZATION_STRETCH ?? '').trim().toLowerCase() === 'on';

export function runtimeFlag(key: FlagKey): { enabled: boolean; updated_at: number } | null {
  const r = getDb().prepare('SELECT enabled, updated_at FROM feature_flags WHERE key = ?').get(key) as { enabled: number; updated_at: number } | undefined;
  return r ? { enabled: r.enabled === 1, updated_at: r.updated_at } : null;
}

/** Resolution order: runtime row (SQLite), else env default, else OFF. */
export function flagEnabled(key: FlagKey): boolean {
  return runtimeFlag(key)?.enabled ?? stretchEnvDefault();
}
export const stretchEnabled = (): boolean => flagEnabled(FLAG_STRETCH);

export function setFlag(key: FlagKey, enabled: boolean): void {
  getDb().prepare('INSERT INTO feature_flags (key, enabled, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at')
    .run(key, enabled ? 1 : 0, Date.now());
}

export function flagsView() {
  return {
    flags: FLAG_KEYS.map((key) => {
      const rt = runtimeFlag(key);
      return { key, enabled: flagEnabled(key), source: rt ? 'runtime' : (process.env.PERSONALIZATION_STRETCH?.trim() ? 'env' : 'default'), env_default: stretchEnvDefault(), updated_at: rt ? new Date(rt.updated_at).toISOString() : null };
    }),
  };
}
