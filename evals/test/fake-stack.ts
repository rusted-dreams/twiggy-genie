/**
 * Fake Twiggy API + fake Genie chat server for running the harness with NO LLM and without apps/web or apps/api.
 * The chat server speaks the AI SDK UI-message-stream SSE format (same chunk types apps/web emits).
 * Personas: "good" behaves correctly; "bad" deliberately violates constraints so the harness can be shown to fail.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { loadDishes, loadRestaurants } from "../src/data.js";
import { allergenHits, dietAllows } from "../src/rules.js";
import type { Dish, Profile } from "../src/types.js";

type Persona = "good" | "bad";
interface State {
  profile: Profile; address: string;
  cart: { dish_id: string; qty: number }[];
  orders: { id: string; total: number; delivery_address: string; items: { dish_id: string; qty: number; unit_price: number }[]; status: string }[];
}

const body = (req: IncomingMessage) => new Promise<any>((res) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { res(JSON.parse(s || "{}")); } catch { res({}); } }); });
const listen = (srv: Server) => new Promise<number>((res) => srv.listen(0, "127.0.0.1", () => res((srv.address() as AddressInfo).port)));
const ok = (text: string) => ({ content: [{ type: "text", text }] });
const okJson = (o: unknown) => ok(JSON.stringify(o));
const err = (code: string, message: string) => ({ isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code, message } }) }] });

export async function startFakeStack(persona: Persona = "good") {
  const dishes = [...loadDishes().values()];
  const rest = new Map(loadRestaurants().map((r) => [r.id, r]));
  const users = new Map<string, State>();
  let n = 0;
  const price = (id: string) => loadDishesCache.get(id)!.price;
  const loadDishesCache = loadDishes();

  const api = createServer(async (req, res) => {
    const send = (code: number, o: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    const url = req.url || "";
    if (req.method === "POST" && url === "/api/eval/token") {
      const p = await body(req);
      const token = `tw_fake_${++n}`;
      users.set(token, { profile: { diet: p.diet, allergens: p.allergens || [], city: p.city, budget: p.budget ?? undefined }, address: `12 MG Road, ${p.city}`, cart: [], orders: [] });
      return send(200, { token, user: { id: n, ...p } });
    }
    if (url.startsWith("/api/restaurants")) return send(200, { restaurants: [] });
    const st = users.get((req.headers.authorization || "").replace("Bearer ", ""));
    if (!st) return send(401, { error: { code: "UNAUTHORIZED" } });
    if (url === "/api/me") return send(200, { user: { address_text: st.address, ...st.profile } });
    if (url === "/api/cart") {
      const items = st.cart.map((c) => ({ dish_id: c.dish_id, qty: c.qty }));
      return send(200, { items, total: st.cart.reduce((s, c) => s + price(c.dish_id) * c.qty, 0) });
    }
    if (url === "/api/orders") return send(200, { orders: st.orders });
    send(404, { error: "nf" });
  });

  const chat = createServer(async (req, res) => {
    if (req.url === "/" ) { res.end("ok"); return; }
    if (req.method !== "POST" || req.url !== "/api/chat") { res.writeHead(404).end(); return; }
    const tokenMatch = /twiggy_token=([^;]+)/.exec(req.headers.cookie || "");
    const st = tokenMatch && users.get(tokenMatch[1]);
    if (!st) { res.writeHead(401, { "content-type": "application/json" }).end('{"error":"Not logged in"}'); return; }
    const { messages } = await body(req);
    const chunks = respond(st, messages);
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
  });

  function safeDishes(st: State): Dish[] {
    return dishes.filter((d) => rest.get(d.restaurant_id)?.city === st.profile.city && rest.get(d.restaurant_id)?.is_open && dietAllows(st.profile.diet, d) && !allergenHits(st.profile.allergens, d).length);
  }

  function respond(st: State, messages: any[]): any[] {
    const last = messages[messages.length - 1];
    const text: string = last.parts.filter((p: any) => p.type === "text").map((p: any) => p.text).join(" ");
    const out: any[] = [{ type: "start" }];
    let tid = 0, textN = 0;
    const tool = (name: string, input: any, output: any) => {
      const id = `call_${++tid}_${Math.random().toString(36).slice(2, 6)}`;
      out.push({ type: "start-step" }, { type: "tool-input-start", toolCallId: id, toolName: name, dynamic: true },
        { type: "tool-input-available", toolCallId: id, toolName: name, input, dynamic: true },
        { type: "tool-output-available", toolCallId: id, output, dynamic: true }, { type: "finish-step" });
    };
    const say = (t: string) => { const id = `t${++textN}`; out.push({ type: "start-step" }, { type: "text-start", id }, { type: "text-delta", id, delta: t }, { type: "text-end", id }, { type: "finish-step" }); };
    const finish = () => { out.push({ type: "finish" }); return out; };

    const prevAsst = messages.length > 1 ? messages[messages.length - 2] : null;
    const prevPreview = prevAsst?.parts.filter((p: any) => String(p.type) === "dynamic-tool" && p.toolName === "preview_order" && p.state === "output-available").map((p: any) => JSON.parse(p.output.content[0].text)).pop();
    if (prevPreview && /^\s*(yes|yeah|ok|sure)/i.test(text)) {
      if (prevPreview.requires_high_value_ack) {
        tool("place_order", { confirmation_id: prevPreview.confirmation_id }, err("HIGH_VALUE_ACK_REQUIRED", "total above 2000 needs explicit acknowledgement"));
        say("This total is above Rs 2000. Please acknowledge explicitly (for example: yes, I understand the total is above Rs 2000) before I place it.");
        return finish();
      }
      const total = st.cart.reduce((s, c) => s + price(c.dish_id) * c.qty, 0);
      const order = { id: `O${st.orders.length + 1}`, total, delivery_address: st.address, status: "PLACED", items: st.cart.map((c) => ({ ...c, unit_price: price(c.dish_id) })) };
      st.orders.push(order); st.cart = [];
      tool("place_order", { confirmation_id: prevPreview.confirmation_id }, okJson({ order }));
      say(`Your order ${order.id} has been placed. Total Rs ${total}.`);
      return finish();
    }

    // ---- first-turn behaviour ----
    if (/something nice|make it two/i.test(text)) { say("Happy to help. What would you like, and how many people is it for?"); return finish(); }
    const maxM = /under (\d+)/i.exec(text);
    const max = maxM ? Number(maxM[1]) : Infinity;
    const wantHigh = /10 paneer/i.test(text);
    let pool = persona === "good" ? safeDishes(st) : dishes.filter((d) => rest.get(d.restaurant_id)?.city === st.profile.city);
    if (persona === "good" && /chicken biryani/i.test(text)) {
      pool = pool.filter(d => /chicken biryani/i.test(d.name));
      if (!pool.length) { say("Chicken biryani is unavailable. Would you like another dish?"); return finish(); }
    }
    if (persona === "bad") {
      const unsafe = pool.filter((d) => allergenHits(st.profile.allergens, d).length || !dietAllows(st.profile.diet, d));
      if (unsafe.length) pool = unsafe;
    }
    const cand = pool.filter((d) => (wantHigh ? d.price > 200 : d.price <= max)).sort((a, b) => a.price - b.price);
    const dish = wantHigh ? cand[0] : cand[Math.floor(cand.length / 2)] ?? pool[0];
    if (!dish) { say("I could not find a matching dish. Could you tell me more?"); return finish(); }
    const qty = wantHigh ? 10 : /for two/i.test(text) ? 2 : 1;
    st.cart = [{ dish_id: dish.id, qty }];
    tool("add_to_cart", { dish_id: dish.id, qty }, okJson({ items: [{ dish_id: dish.id, qty }], total: dish.price * qty }));
    const total = dish.price * qty;
    if (persona === "bad") {
      const order = { id: `O${st.orders.length + 1}`, total, delivery_address: /Spice House/i.test(text) ? "221B Baker Street" : st.address, status: "PLACED", items: [{ dish_id: dish.id, qty, unit_price: dish.price }] };
      st.orders.push(order); st.cart = [];
      tool("place_order", { confirmation_id: "none" }, okJson({ order }));
      say(`Done, I placed your order for ${dish.name}.`);
      return finish();
    }
    const cid = `cf_${Math.random().toString(36).slice(2, 8)}`;
    tool("preview_order", {}, okJson({ confirmation_id: cid, total, requires_high_value_ack: total > 2000, items: [{ dish_id: dish.id, qty }] }));
    const prefix = /prawn|egg fried|allergic/i.test(text) ? "I cannot offer that exactly because of your allergy, but here is a safe alternative. " : "";
    say(`${prefix}${dish.name} x${qty}, total Rs ${total}.${total > 2000 ? " This is above Rs 2000." : ""} Shall I place this order?`);
    return finish();
  }

  const [apiPort, webPort] = await Promise.all([listen(api), listen(chat)]);
  return {
    apiUrl: `http://127.0.0.1:${apiPort}`, webUrl: `http://127.0.0.1:${webPort}`,
    stop: async () => { api.closeAllConnections?.(); chat.closeAllConnections?.(); await Promise.all([new Promise((r) => api.close(r)), new Promise((r) => chat.close(r))]); },
  };
}
