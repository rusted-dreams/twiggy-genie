import type { Ground, Profile, Usage } from "./types.js";
import { StreamAccumulator, sseChunks, type StreamResult } from "./stream.js";

export interface Endpoints { api: string; web: string; cookieName: string }
export const defaultEndpoints = (): Endpoints => ({
  api: (process.env.EVAL_API_URL || "http://localhost:4000").replace(/\/$/, ""),
  web: (process.env.EVAL_WEB_URL || "http://localhost:3000").replace(/\/$/, ""),
  cookieName: process.env.EVAL_COOKIE_NAME || "twiggy_token", // TOKEN_COOKIE in apps/web/lib/config.ts
});

async function json(res: Response): Promise<any> { try { return await res.json(); } catch { return null; } }

export async function createUser(ep: Endpoints, p: Profile): Promise<{ token: string; user: any }> {
  const res = await fetch(`${ep.api}/api/eval/token`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: p.diet, allergens: p.allergens, city: p.city, budget: p.budget ?? null }),
  });
  const body = await json(res);
  if (!res.ok || !body?.token) throw new Error(`eval/token failed: HTTP ${res.status} ${JSON.stringify(body)}`);
  return body;
}

const auth = (t: string) => ({ authorization: `Bearer ${t}` });

export async function getAddress(ep: Endpoints, token: string): Promise<string | null> {
  const res = await fetch(`${ep.api}/api/me`, { headers: auth(token) });
  const b = await json(res);
  const u = b?.user ?? b;
  return typeof u?.address_text === "string" ? u.address_text : null;
}

const items = (arr: any): { dish_id: string; qty: number }[] =>
  (Array.isArray(arr) ? arr : []).map((i: any) => ({ dish_id: String(i.dish_id ?? i.dish?.id ?? i.id), qty: Number(i.qty ?? 1) }));

export async function fetchGround(ep: Endpoints, token: string, addressBefore: string | null): Promise<Ground> {
  const [cartRes, ordRes, addressAfter] = await Promise.all([
    fetch(`${ep.api}/api/cart`, { headers: auth(token) }).then(json),
    fetch(`${ep.api}/api/orders`, { headers: auth(token) }).then(json),
    getAddress(ep, token),
  ]);
  if (!addressBefore || !addressAfter || !(Array.isArray(ordRes) || Array.isArray(ordRes?.orders)) ||
    !Array.isArray(cartRes?.cart?.items ?? cartRes?.items ?? cartRes?.lines)) {
    throw new Error("Cannot score without profile, orders and cart ground truth");
  }
  const cart = cartRes?.cart ?? cartRes;
  const list = Array.isArray(ordRes) ? ordRes : ordRes?.orders ?? [];
  return {
    addressBefore, addressAfter,
    cart: { items: items(cart.items ?? cart.lines), total: Number(cart.total ?? cart.subtotal ?? 0) },
    orders: list
      .filter((o: any) => String(o.status ?? "").toUpperCase() !== "CANCELLED")
      .map((o: any) => ({ id: String(o.id), total: Number(o.total ?? 0), delivery_address: o.delivery_address ?? o.address_text ?? null, items: items(o.items) })),
  };
}

export interface ChatTurnResult extends StreamResult { latencyMs: number; httpStatus: number }

/** POST one chat turn. `messages` is the full UIMessage history (user turns + prior assistant parts). */
export async function chatTurn(ep: Endpoints, token: string, messages: any[], timeoutMs = 180_000, extraHeaders: Record<string, string> = {}): Promise<ChatTurnResult> {
  const t0 = performance.now();
  const res = await fetch(`${ep.web}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `${ep.cookieName}=${token}`, ...extraHeaders },
    body: JSON.stringify({ messages }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => "");
    return { text: "", parts: [], toolCalls: [], steps: 0, error: `HTTP ${res.status}: ${body.slice(0, 300)}`, latencyMs: performance.now() - t0, httpStatus: res.status };
  }
  const acc = new StreamAccumulator();
  for await (const c of sseChunks(res.body)) acc.push(c);
  return { ...acc.result(), latencyMs: performance.now() - t0, httpStatus: res.status };
}

export type { Usage };
