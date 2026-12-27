import { getDb } from '../db/connection.js';
import { restaurantKey } from './auth.js';

const id = process.argv[2];
if (!id) { console.error('usage: npm run restaurant:key -- <restaurant_id>'); process.exit(1); }
if (!process.env.ADMIN_SECRET) {
  const { loadEnvFiles } = await import('../indexing/config.js');
  loadEnvFiles();
}
if (!process.env.ADMIN_SECRET) { console.error('ADMIN_SECRET is not set; a key from a random secret would be useless. Set it in .env first.'); process.exit(1); }
if (!getDb().prepare('SELECT 1 FROM restaurants WHERE id = ?').get(id)) { console.error(`Unknown restaurant ${id}`); process.exit(1); }
console.log(restaurantKey(id));
