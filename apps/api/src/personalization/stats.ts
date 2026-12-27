import { getDb } from '../db/connection.js';
import { stretchEnabled } from './flags.js';
import { allBands, globallyEnabled, userEnabled } from './profile.js';

const rate = (n: number, d: number) => (d > 0 ? +(n / d).toFixed(3) : null);

/** Aggregate, non-identifying numbers for the business-metrics demo. */
export function adminStats() {
  const db = getDb();
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  const shown = n('SELECT COUNT(*) n FROM stretch_impressions');
  const added = n('SELECT COUNT(*) n FROM stretch_impressions WHERE added_at IS NOT NULL');
  const ordered = n('SELECT COUNT(*) n FROM stretch_impressions WHERE ordered_at IS NOT NULL');
  const byKind = db.prepare('SELECT kind, COUNT(*) n FROM price_observations GROUP BY kind').all() as { kind: string; n: number }[];
  return {
    personalization_enabled_globally: globallyEnabled(),
    users_with_history: n('SELECT COUNT(DISTINCT user_id) n FROM price_observations'),
    users_with_learned_band: (db.prepare('SELECT DISTINCT user_id FROM price_observations').all() as { user_id: string }[])
      .filter((u) => allBands(u.user_id).some((b) => b.preferred_max != null)).length,
    users_opted_out: n('SELECT COUNT(*) n FROM user_prefs WHERE personalization_enabled = 0'),
    observations: Object.fromEntries(byKind.map((k) => [k.kind, k.n])),
    searches_logged: n('SELECT COUNT(*) n FROM search_events'),
    stretch: {
      shown, added, ordered, users_shown: n('SELECT COUNT(DISTINCT user_id) n FROM stretch_impressions'),
      add_rate: rate(added, shown), order_rate: rate(ordered, shown),
    },
  };
}

/** What the signed-in user can see about themselves (GET /api/me/personalization). */
export function userView(userId: string) {
  const db = getDb();
  return {
    enabled: userEnabled(userId),
    globally_enabled: globallyEnabled(),
    stretch_enabled: stretchEnabled(),
    min_observations: 3,
    categories: allBands(userId).map((b) => ({
      category: b.category, preferred_max: b.preferred_max, observations: b.observations, by_kind: b.by_kind,
      learned: b.preferred_max != null, last_seen_at: new Date(b.last_seen_at).toISOString(),
    })),
    recent_searches: (db.prepare('SELECT created_at, tool, query_text, category_key, stated_max_price FROM search_events WHERE user_id = ? ORDER BY id DESC LIMIT 10').all(userId) as
      { created_at: number; tool: string; query_text: string | null; category_key: string | null; stated_max_price: number | null }[])
      .map((s) => ({ at: new Date(s.created_at).toISOString(), tool: s.tool, query: s.query_text, category: s.category_key, stated_max_price: s.stated_max_price })),
  };
}
