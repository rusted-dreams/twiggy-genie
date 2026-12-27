import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { AppError } from './errors.js';
import { DIETS, normalizeAllergens, normalizeDiet, type Diet } from './guardrails.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export interface User {
  id: string; email: string | null; name: string; address_text: string; lat: number | null; lng: number | null;
  city: string; diet: Diet; allergens: string[]; budget: number | null;
}
interface UserRow extends Omit<User, 'allergens'> { allergens: string; password_hash: string | null }

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const rowToUser = (r: UserRow): User => ({
  id: r.id, email: r.email, name: r.name, address_text: r.address_text, lat: r.lat, lng: r.lng,
  city: r.city, diet: r.diet, allergens: JSON.parse(r.allergens), budget: r.budget,
});

export function cities(): string[] {
  return (getDb().prepare('SELECT DISTINCT city FROM restaurants ORDER BY city').all() as { city: string }[]).map((r) => r.city);
}
export function resolveCity(input: string): string {
  const c = cities().find((x) => x.toLowerCase() === input.trim().toLowerCase());
  if (!c) throw new AppError('VALIDATION_ERROR', `Unknown city "${input}". Supported: ${cities().join(', ')}.`);
  return c;
}
export function cityCentroid(city: string): { lat: number; lng: number } {
  const r = getDb().prepare('SELECT AVG(lat) lat, AVG(lng) lng FROM restaurants WHERE city = ?').get(city) as { lat: number | null; lng: number | null };
  if (r.lat == null || r.lng == null) throw new AppError('VALIDATION_ERROR', `Unknown city "${city}".`);
  return { lat: +r.lat.toFixed(5), lng: +r.lng.toFixed(5) };
}

async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(pw, salt, 32)).toString('hex')}`;
}
async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const got = await scrypt(pw, Buffer.from(salt, 'hex'), 32);
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

const DAY = 86_400_000;
export function issueToken(userId: string, kind: 'session' | 'mcp' | 'eval', ttlMs = 7 * DAY): string {
  const token = `tw_${randomBytes(24).toString('hex')}`;
  getDb().prepare('INSERT INTO tokens (token_hash,user_id,kind,expires_at) VALUES (?,?,?,?)').run(sha(token), userId, kind, Date.now() + ttlMs);
  return token;
}

/** Revoke a bearer token immediately (used by POST /api/auth/logout). */
export function revokeToken(token: string | undefined | null): boolean {
  if (!token) return false;
  return getDb().prepare('DELETE FROM tokens WHERE token_hash = ?').run(sha(token)).changes > 0;
}

/** Resolve a bearer token to a user. The ONLY source of user identity for REST and MCP. */
export function authenticate(token: string | undefined | null): User {
  if (!token) throw new AppError('UNAUTHORIZED', 'Missing bearer token.');
  const row = getDb().prepare(`SELECT u.* FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.expires_at > ?`).get(sha(token), Date.now()) as UserRow | undefined;
  if (!row) throw new AppError('UNAUTHORIZED', 'Invalid or expired token.');
  return rowToUser(row);
}

export const ProfileInput = z.object({
  name: z.string().trim().max(100).optional(),
  address_text: z.string().trim().max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  city: z.string().optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).max(20).optional(),
  budget: z.number().int().positive().max(1_000_000).nullable().optional(),
});
export type ProfileInput = z.infer<typeof ProfileInput>;

function parseDiet(d: string | undefined): Diet | undefined {
  if (d === undefined) return undefined;
  const n = normalizeDiet(d);
  if (!n) throw new AppError('VALIDATION_ERROR', `Invalid diet "${d}". Use one of: ${DIETS.join(', ')}.`);
  return n;
}

function insertUser(p: ProfileInput & { email?: string; password_hash?: string }): User {
  const city = resolveCity(p.city ?? 'Bengaluru');
  const c = cityCentroid(city);
  const id = randomUUID();
  const lat = p.lat ?? c.lat, lng = p.lng ?? c.lng;
  getDb().prepare(`INSERT INTO users (id,email,password_hash,name,address_text,lat,lng,city,diet,allergens,budget,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, p.email ?? null, p.password_hash ?? null, p.name ?? '', p.address_text ?? `Default address, ${city}`, lat, lng, city,
    parseDiet(p.diet) ?? 'nonveg', JSON.stringify(normalizeAllergens(p.allergens)), p.budget ?? null, Date.now());
  return getUser(id);
}

export function getUser(id: string): User {
  const r = getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  if (!r) throw new AppError('UNAUTHORIZED', 'User not found.');
  return rowToUser(r);
}

export const SignupInput = ProfileInput.extend({ email: z.string().trim().toLowerCase().email(), password: z.string().min(6).max(200) });
export async function signup(input: unknown): Promise<{ token: string; user: User }> {
  const p = parse(SignupInput, input);
  if (getDb().prepare('SELECT 1 FROM users WHERE email = ?').get(p.email)) throw new AppError('EMAIL_TAKEN', 'An account with this email already exists.');
  const user = insertUser({ ...p, password_hash: await hashPassword(p.password) });
  return { token: issueToken(user.id, 'session'), user };
}

export async function login(input: unknown): Promise<{ token: string; user: User }> {
  const p = parse(z.object({ email: z.string().trim().toLowerCase(), password: z.string() }), input);
  const row = getDb().prepare('SELECT * FROM users WHERE email = ?').get(p.email) as UserRow | undefined;
  if (!row?.password_hash || !(await verifyPassword(p.password, row.password_hash))) throw new AppError('INVALID_CREDENTIALS', 'Wrong email or password.');
  return { token: issueToken(row.id, 'session'), user: rowToUser(row) };
}

export function updateProfile(user: User, input: unknown): User {
  const p = parse(ProfileInput, input);
  const city = p.city !== undefined ? resolveCity(p.city) : user.city;
  let { lat, lng } = user;
  if (p.city !== undefined && city !== user.city && p.lat === undefined && p.lng === undefined) ({ lat, lng } = cityCentroid(city));
  if (p.lat !== undefined) lat = p.lat;
  if (p.lng !== undefined) lng = p.lng;
  getDb().prepare(`UPDATE users SET name=?, address_text=?, lat=?, lng=?, city=?, diet=?, allergens=?, budget=? WHERE id=?`).run(
    p.name ?? user.name, p.address_text ?? user.address_text, lat, lng, city, parseDiet(p.diet) ?? user.diet,
    JSON.stringify(p.allergens ? normalizeAllergens(p.allergens) : user.allergens),
    p.budget === undefined ? user.budget : p.budget, user.id);
  return getUser(user.id);
}

/** POST /api/eval/token: fresh user from a profile, token usable as MCP bearer. */
export function createEvalUser(input: unknown): { token: string; user: User } {
  const p = parse(ProfileInput, input ?? {});
  const user = insertUser({ ...p, email: `eval-${randomUUID()}@eval.twiggy.local`, name: p.name ?? 'Eval User' });
  return { token: issueToken(user.id, 'eval', 7 * DAY), user };
}

export const DEMO_EMAIL = (process.env.DEMO_EMAIL ?? 'demo@twiggy.app').trim().toLowerCase();
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'TwiggyDemo123!';

/** Idempotently create a demo account for hackathon testers on startup without touching existing data. */
export async function ensureDemoUser(): Promise<boolean> {
  if (process.env.DISABLE_DEMO_USER === '1') return false;
  if (getDb().prepare('SELECT 1 FROM users WHERE email = ?').get(DEMO_EMAIL)) return false;
  insertUser({
    email: DEMO_EMAIL,
    password_hash: await hashPassword(DEMO_PASSWORD),
    name: 'Demo User',
    city: 'Bengaluru',
    address_text: '100ft Rd, Indiranagar, Bengaluru',
    diet: 'veg',
    allergens: ['peanut'],
    budget: 500,
  });
  return true;
}

export function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw new AppError('VALIDATION_ERROR', r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
}
