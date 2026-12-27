import { createApp } from './app.js';
import { getDb } from './db/connection.js';
import { seed } from './db/seed.js';
import { startScheduler } from './partner/scheduler.js';
import { ensureDemoUser } from './services/auth.js';
import { startSimulator } from './simulator.js';

const db = getDb();
const n = (db.prepare('SELECT COUNT(*) n FROM restaurants').get() as { n: number }).n;
if (n === 0) console.log('empty database, seeding', seed(db));
ensureDemoUser().then((created) => { if (created) console.log('[auth] created demo account'); }).catch((e) => console.error('[auth] demo user setup failed', e));

startSimulator();
const port = Number(process.env.PORT ?? 4000);
const server = createApp().listen(port, () => console.log(`Twiggy API on :${port}  (REST /api, MCP /mcp, SIM_SPEED=${process.env.SIM_SPEED ?? 10})`));
const scheduler = startScheduler();
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, () => { void (scheduler?.stop() ?? Promise.resolve()).finally(() => server.close(() => process.exit(0))); setTimeout(() => process.exit(0), 3000).unref(); });
}
