import { Router, type NextFunction, type Request, type Response } from 'express';
import { authenticate, createEvalUser, issueToken, login, signup, updateProfile, type User } from '../services/auth.js';
import { orderBus, type OrderEvent } from '../services/bus.js';
import { addToCart, cartView, clearCart, removeFromCart } from '../services/cart.js';
import { discover, getMenu, searchRestaurants } from '../services/catalog.js';
import { AppError } from '../services/errors.js';
import { requireAdmin } from '../partner/auth.js';
import { forgetUser } from '../personalization/record.js';
import { setUserEnabled } from '../personalization/profile.js';
import { FLAG_KEYS, flagsView, setFlag, type FlagKey } from '../personalization/flags.js';
import { adminStats, userView } from '../personalization/stats.js';
import { searchDishes } from '../search/searchDishes.js';
import { assertOrderOwned, cancelOrder, listOrders, orderView, preferences } from '../services/orders.js';

export const bearer = (req: Request): string | undefined => {
  const h = req.headers.authorization;
  const m = h && /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : undefined;
};

type Authed = Request & { user: User };
const wrap = (fn: (req: Request, res: Response) => unknown | Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res)).catch(next);
};
const requireUser = (req: Request, _res: Response, next: NextFunction) => {
  try { (req as Authed).user = authenticate(bearer(req)); next(); } catch (e) { next(e); }
};
const optionalUser = (req: Request, _res: Response, next: NextFunction) => {
  try { (req as Authed).user = (bearer(req) ? authenticate(bearer(req)) : null) as User; next(); } catch (e) { next(e); }
};
const me = (req: Request) => (req as Authed).user;

const flat = (q: Request['query']) => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(q)) {
    if (typeof v !== 'string') continue;
    if (v === 'true' || v === 'false') out[k] = v === 'true';
    else if (v.trim() !== '' && !isNaN(Number(v)) && !['q', 'query', 'city', 'cuisine', 'restaurant_name'].includes(k)) out[k] = Number(v);
    else out[k] = v;
  }
  return out;
};

export function restRouter(): Router {
  const r = Router();
  r.get('/health', (_req, res) => { res.json({ ok: true }); });

  r.post('/auth/signup', wrap(async (req, res) => { res.status(201).json(await signup(req.body)); }));
  r.post('/auth/login', wrap(async (req, res) => { res.json(await login(req.body)); }));
  r.post('/eval/token', wrap((req, res) => {
    const { token, user } = createEvalUser(req.body);
    res.status(201).json({ token, user });
  }));

  r.get('/me', requireUser, (req, res) => { res.json({ user: me(req) }); });
  r.put('/me', requireUser, (req, res) => { res.json({ user: updateProfile(me(req), req.body) }); });
  r.get('/me/preferences', requireUser, (req, res) => { res.json(preferences(me(req))); });
  r.post('/me/mcp-token', requireUser, (req, res) => { res.status(201).json({ token: issueToken(me(req).id, 'mcp') }); });

  r.get('/me/personalization', requireUser, (req, res) => { res.json(userView(me(req).id)); });
  r.patch('/me/personalization', requireUser, (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') throw new AppError('VALIDATION_ERROR', 'body: enabled must be a boolean.');
    setUserEnabled(me(req).id, req.body.enabled);
    res.json(userView(me(req).id));
  });
  r.delete('/me/personalization', requireUser, (req, res) => { res.json({ forgotten: forgetUser(me(req).id), ...userView(me(req).id) }); });
  r.get('/admin/flags', requireAdmin, (_req, res) => { res.json(flagsView()); });
  r.put('/admin/flags/:key', requireAdmin, (req, res) => {
    const key = String(req.params.key);
    if (!(FLAG_KEYS as readonly string[]).includes(key)) throw new AppError('VALIDATION_ERROR', `Unknown flag ${key}. Known: ${FLAG_KEYS.join(', ')}.`);
    if (typeof req.body?.enabled !== 'boolean') throw new AppError('VALIDATION_ERROR', 'body: enabled must be a boolean.');
    setFlag(key as FlagKey, req.body.enabled);
    res.json(flagsView());
  });
  r.get('/admin/personalization/stats', requireAdmin, (_req, res) => { res.json(adminStats()); });

  r.get('/cart', requireUser, (req, res) => { res.json(cartView(me(req))); });
  // Thin wrappers over the same cart services the MCP tools use, so every guardrail (allergen/diet/closed/one-restaurant) applies.
  r.post('/cart/items', requireUser, (req, res) => { res.status(201).json(addToCart(me(req), req.body)); });
  r.patch('/cart/items/:dishId', requireUser, (req, res) => {
    const dishId = String(req.params.dishId);
    const qty = Number(req.body?.qty);
    if (!Number.isInteger(qty) || qty < 0 || qty > 50) throw new AppError('VALIDATION_ERROR', 'qty must be an integer between 0 and 50.');
    const line = cartView(me(req)).items.find((i) => i.dish_id === dishId);
    if (!line) throw new AppError('DISH_NOT_FOUND', `Dish ${dishId} is not in your cart.`);
    if (qty === line.qty) return res.json(cartView(me(req)));
    if (qty === 0) return res.json(removeFromCart(me(req), { dish_id: dishId }));
    res.json(qty > line.qty ? addToCart(me(req), { dish_id: dishId, qty: qty - line.qty }) : removeFromCart(me(req), { dish_id: dishId, qty: line.qty - qty }));
  });
  r.delete('/cart/items/:dishId', requireUser, (req, res) => { res.json(removeFromCart(me(req), { dish_id: String(req.params.dishId) })); });
  r.delete('/cart', requireUser, (req, res) => { clearCart(me(req)); res.json(cartView(me(req))); });
  // Hybrid dish search for the home search box. Same pipeline as the MCP search_dishes tool.
  r.get('/search/dishes', requireUser, wrap(async (req, res) => {
    const q = flat(req.query);
    const list = (k: string) => (typeof req.query[k] === 'string' ? String(req.query[k]).split(',').map((x) => x.trim()).filter(Boolean) : undefined);
    const { q: text, tags, exclude_dish_ids, ...rest } = q;
    res.json(await searchDishes(me(req), { ...rest, query: q.query ?? text, tags: list('tags'), exclude_dish_ids: list('exclude_dish_ids') }));
  }));
  r.get('/discover', requireUser, (req, res) => { res.json(discover(me(req))); });
  r.get('/orders', requireUser, (req, res) => { res.json({ orders: listOrders(me(req)) }); });
  r.get('/orders/:id', requireUser, (req, res) => { res.json({ order: orderView(me(req), String(req.params.id)) }); });
  r.post('/orders/:id/cancel', requireUser, (req, res) => { res.json({ order: cancelOrder(me(req), String(req.params.id)) }); });

  // SSE. EventSource cannot set headers, so ?token= is accepted here (and only here).
  r.get('/orders/:id/stream', (req, res, next) => {
    try {
      const user = authenticate(bearer(req) ?? (typeof req.query.token === 'string' ? req.query.token : undefined));
      const id = String(req.params.id);
      assertOrderOwned(user, id);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      const snapshot = orderView(user, id);
      send('snapshot', { order: snapshot });
      const end = () => { cleanup(); res.end(); };
      const onEvent = (e: OrderEvent) => {
        send('status', { order_id: e.order_id, status: e.status, at: new Date(e.at).toISOString(), order: orderView(user, id) });
        if (e.status === 'DELIVERED' || e.status === 'CANCELLED') end();
      };
      const hb = setInterval(() => res.write(': ping\n\n'), 15_000);
      const cleanup = () => { clearInterval(hb); orderBus.off(`order:${id}`, onEvent); };
      if (snapshot.status === 'DELIVERED' || snapshot.status === 'CANCELLED') return end();
      orderBus.on(`order:${id}`, onEvent);
      req.on('close', cleanup);
    } catch (e) { next(e); }
  });

  r.get('/restaurants', optionalUser, wrap((req, res) => { res.json(searchRestaurants(me(req), flat(req.query))); }));
  r.get('/restaurants/:id/menu', optionalUser, wrap((req, res) => {
    res.json(getMenu(me(req), { ...flat(req.query), restaurant_id: String(req.params.id) }));
  }));
  return r;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    if (err.code === 'UNAUTHORIZED') res.setHeader('WWW-Authenticate', 'Bearer');
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err instanceof SyntaxError) { res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Malformed JSON body.' } }); return; }
  console.error(err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
}
