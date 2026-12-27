import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getDb } from '../db/connection.js';
import { loadEnvFiles } from '../indexing/config.js';
import { AppError } from '../services/errors.js';

let secret: string | null = null;

/** ADMIN_SECRET from env; if unset a random one is generated for this process (its value is never logged). */
export function adminSecret(): string {
  if (secret) return secret;
  loadEnvFiles();
  if (process.env.ADMIN_SECRET) return (secret = process.env.ADMIN_SECRET);
  secret = randomBytes(32).toString('hex');
  console.log('[partner] ADMIN_SECRET is not set: generated a random one for this process. Restaurant keys will change on restart; set ADMIN_SECRET in .env (see `npm run restaurant:key`).');
  return secret;
}
/** Tests only. */
export function setAdminSecret(s: string | null): void { secret = s; }

export const restaurantKey = (restaurantId: string): string => createHmac('sha256', adminSecret()).update(restaurantId).digest('hex');

const digest = (s: string) => createHash('sha256').update(s).digest();
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

const bearerOf = (req: Request): string | undefined => {
  const m = req.headers.authorization && /^Bearer\s+(.+)$/i.exec(req.headers.authorization);
  return m ? m[1].trim() : undefined;
};
const headerKey = (req: Request): string | undefined => {
  const v = req.headers['x-restaurant-key'];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};

/** Is this bearer a (valid) user/eval/MCP token? Used only to choose 403 over 401. */
function isUserToken(token: string): boolean {
  return !!getDb().prepare('SELECT 1 FROM tokens WHERE token_hash = ? AND expires_at > ?').get(createHash('sha256').update(token).digest('hex'), Date.now());
}

export type Principal = 'admin' | 'restaurant';

/** Throws unless the request carries the admin bearer, or (when restaurantId is given) that restaurant's own key. */
export function authorize(req: Request, restaurantId?: string): Principal {
  const bearer = bearerOf(req);
  if (bearer && safeEqual(bearer, adminSecret())) return 'admin';
  const key = headerKey(req);
  if (!bearer && !key) throw new AppError('UNAUTHORIZED', 'Missing credentials. Send X-Restaurant-Key (or an admin bearer).');
  if (restaurantId && key) {
    if (safeEqual(key, restaurantKey(restaurantId))) return 'restaurant';
    const ids = getDb().prepare('SELECT id FROM restaurants').all() as { id: string }[];
    if (ids.some((r) => safeEqual(key, restaurantKey(r.id)))) throw new AppError('FORBIDDEN', 'This key does not belong to this restaurant.');
    throw new AppError('UNAUTHORIZED', 'Invalid restaurant key.');
  }
  if (bearer && isUserToken(bearer)) throw new AppError('FORBIDDEN', 'User, MCP and eval tokens cannot use partner or admin endpoints.');
  if (key) throw new AppError('FORBIDDEN', 'Restaurant keys cannot use admin endpoints.');
  throw new AppError('UNAUTHORIZED', 'Invalid credentials.');
}

export function requireRestaurant(req: Request, _res: Response, next: NextFunction): void {
  try {
    const id = String(req.params.id);
    authorize(req, id);
    if (!getDb().prepare('SELECT 1 FROM restaurants WHERE id = ?').get(id)) throw new AppError('RESTAURANT_NOT_FOUND', `Restaurant ${id} not found.`);
    next();
  } catch (e) { next(e); }
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  try {
    if (authorize(req) !== 'admin') throw new AppError('FORBIDDEN', 'Admin only.');
    next();
  } catch (e) { next(e); }
}
