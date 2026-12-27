import { getDb } from '../db/connection.js';
import { getConfig } from './config.js';
import { requireIndexingEmbedder } from './embedder.js';
import { QdrantDishIndex } from './qdrantDishIndex.js';
import { syncAll, type SyncStats } from './sync.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : process.argv[i + 1];
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function status(): Promise<void> {
  const db = getDb();
  const cfg = getConfig();
  const index = new QdrantDishIndex();
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  const out: Record<string, unknown> = {
    collection: cfg.collection, embedding_model: cfg.embeddingModel,
    catalogue_dishes: n('SELECT COUNT(*) n FROM dishes'), state_rows: n('SELECT COUNT(*) n FROM dish_index_state'),
    embedding_cache: n('SELECT COUNT(*) n FROM embedding_cache'), enrich_cache: n('SELECT COUNT(*) n FROM enrich_cache'),
  };
  try { out.qdrant_points = await index.count(); } catch (e) { out.qdrant_points = `unavailable: ${(e as Error).message}`; }
  const last = db.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1').get() as { stats?: string } | undefined;
  out.last_run = last ? { ...last, stats: last.stats ? (JSON.parse(last.stats) as SyncStats) : null } : null;
  console.log(JSON.stringify(out, null, 2));
}

async function sync(): Promise<void> {
  const db = getDb();
  const index = new QdrantDishIndex();
  const embedder = requireIndexingEmbedder();
  const stats = await syncAll({ db, index, embedder }, {
    restaurantId: arg('restaurant'), force: flag('force'), dryRun: flag('dry-run'),
    concurrency: arg('concurrency') ? Number(arg('concurrency')) : 3,
  });
  console.log(JSON.stringify({ dry_run: flag('dry-run'), ...stats }, null, 2));
}

const cmd = process.argv[2];
(cmd === 'status' ? status() : cmd === 'sync' ? sync() : Promise.reject(new Error('usage: cli.ts sync|status')))
  .catch((e) => { console.error(`[index] ${(e as Error).message}`); process.exitCode = 1; });
