/**
 * Personalization eval: no LLM. Talks to the live API (REST for users/settings, MCP JSON-RPC for the tools under test).
 * Seeds history with real searches (+ one real order), then asserts the product rules on the MCP search_dishes output.
 *   EVAL_API_URL=http://localhost:4000 npm run eval:personalization
 * The stretch_picks feature-flag checks flip the flag through the admin API, so they need the API's admin secret:
 *   EVAL_ADMIN_SECRET=<the API's ADMIN_SECRET> npm run eval:personalization
 * Without EVAL_ADMIN_SECRET those checks are skipped (with a message) and the flag is left alone. The original value is restored at the end.
 * stretch_picks is OFF by default; the main scenario needs it ON, so with the admin secret the script turns it ON first (and restores the original value at the end). Without the secret the stretch checks fail unless the API runs with PERSONALIZATION_STRETCH=on.
 */
const API = (process.env.EVAL_API_URL || "http://localhost:4000").replace(/\/$/, "");
const CITY = process.env.EVAL_CITY || "Bengaluru";
const QUERIES = (process.env.EVAL_QUERIES || "dosa,biryani,paneer,curry,rice").split(",");

type Dish = { dish: { id: string; name: string; price: number; rating: number; allergens: string[] }; stretch: boolean; stretch_note?: string; safe_for_you: boolean };
type Out = { dishes: Dish[]; personalized: { applied: boolean; category?: string; preferred_max?: number; observations?: number; stretch_enabled?: boolean } };

async function rest(token: string, method: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch(API + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(j)}`);
  return j;
}
async function newUser(p: Record<string, unknown> = {}): Promise<string> {
  const res = await fetch(`${API}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ city: CITY, diet: "nonveg", ...p }) });
  const j = await res.json();
  if (!res.ok) throw new Error(`eval/token failed ${res.status}`);
  return j.token;
}
let rpcId = 1;
async function tool(token: string, name: string, args: Record<string, unknown>): Promise<any> {
  const res = await fetch(`${API}/mcp`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method: "tools/call", params: { name, arguments: args } }),
  });
  const j = await res.json();
  if (j.error || j.result?.isError) throw new Error(`${name} failed: ${JSON.stringify(j.error ?? j.result.content)}`);
  return j.result.structuredContent;
}
const search = (t: string, a: Record<string, unknown>) => tool(t, "search_dishes", { limit: 8, ...a }) as Promise<Out>;

const ADMIN = (process.env.EVAL_ADMIN_SECRET || "").trim();
let originalFlag: boolean | null = null;
const setStretchFlag = (enabled: boolean) => rest(ADMIN, "PUT", "/api/admin/flags/stretch_picks", { enabled });
async function restoreFlag(): Promise<void> {
  if (!ADMIN || originalFlag === null) return;
  try { await setStretchFlag(originalFlag); console.log(`stretch_picks flag restored to ${originalFlag ? "ON" : "OFF"}`); } catch (e) { console.error("WARNING: could not restore stretch_picks flag:", (e as Error).message); }
}

let pass = 0, fail = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  (${detail})` : ""}`);
  ok ? pass++ : fail++;
}
const ids = (o: Out) => o.dishes.map((d) => d.dish.id).join(",");

async function pickScenario(): Promise<{ q: string; limit: number }> {
  const probe = await newUser();
  for (const q of QUERIES) {
    const base = await tool(probe, "search_dishes", { query: q, limit: 20 }) as Out;
    const prices = [...new Set(base.dishes.map((d) => d.dish.price))].sort((a, b) => a - b);
    for (const L of prices) {
      if (!base.dishes.some((d) => d.dish.price > L && d.dish.price <= L * 1.1 && d.dish.rating >= 4.2)) continue;
      if (!base.dishes.some((d) => d.dish.price <= L)) continue;
      // verify with a throwaway user that this scenario really produces a stretch pick
      const t = await newUser();
      for (let i = 0; i < 3; i++) await search(t, { query: q, max_price: L });
      const r = await search(t, { query: q });
      if (r.personalized.applied && r.dishes.some((d) => d.stretch)) return { q, limit: L };
    }
  }
  throw new Error(`no scenario with a stretch candidate found for ${QUERIES.join(", ")}`);
}

function table(title: string, off: Out, on: Out, pm?: number): void {
  console.log(`\n${title}`);
  console.log("rank | OFF".padEnd(46) + "| ON");
  const row = (d?: Dish) => (d ? `${d.dish.name.slice(0, 28).padEnd(28)} Rs ${String(d.dish.price).padStart(3)} ${d.dish.rating.toFixed(1)}${d.stretch ? " STRETCH" : d.dish.price <= (pm ?? 0) ? " usual" : ""}` : "");
  for (let i = 0; i < Math.max(off.dishes.length, on.dishes.length); i++) console.log(`${String(i + 1).padStart(4)} | ${row(off.dishes[i]).padEnd(41)}| ${row(on.dishes[i])}`);
}

async function main() {
  if (ADMIN) {
    const g = await rest(ADMIN, "GET", "/api/admin/flags");
    originalFlag = !!g.flags.find((f: any) => f.key === "stretch_picks")?.enabled;
    await setStretchFlag(true); // the scenario below is defined for stretch ON
  } else console.log("note: EVAL_ADMIN_SECRET is not set; the stretch_picks flag checks will be SKIPPED (the stretch scenario then needs the API to run with PERSONALIZATION_STRETCH=on).");
  const { q, limit: L } = await pickScenario();
  console.log(`scenario: query "${q}", stated limit Rs ${L} (3x) -> expected stretch band (${L}, ${(L * 1.1).toFixed(1)}]\n`);

  const fresh = await newUser();
  const before = await search(fresh, { query: q });
  check("fresh user: personalized.applied is false and no stretch", before.personalized.applied === false && before.dishes.every((d) => d.stretch === false));

  const A = await newUser();
  for (let i = 0; i < 3; i++) await search(A, { query: q, max_price: L });
  // one real order of the cheapest in-range dish (an 'ordered' observation, weight 1.0)
  const hard0 = await search(A, { query: q, max_price: L });
  const cheap = [...hard0.dishes].sort((a, b) => a.dish.price - b.dish.price)[0];
  await tool(A, "add_to_cart", { dish_id: cheap.dish.id });
  const pv = await tool(A, "preview_order", {});
  await tool(A, "place_order", { confirmation_id: pv.confirmation_id });

  const on = await search(A, { query: q });
  const pm = on.personalized.preferred_max ?? 0;
  const profile = await rest(A, "GET", "/api/me/personalization");
  console.log("learned:", JSON.stringify(profile.categories.map((c: any) => ({ category: c.category, preferred_max: c.preferred_max, observations: c.observations }))));
  check("learned band applied after 3 stated limits + 1 order", on.personalized.applied && on.personalized.observations! >= 4 && pm > 0, JSON.stringify(on.personalized));
  const stretch = on.dishes.filter((d) => d.stretch);
  check("1..2 stretch picks", stretch.length >= 1 && stretch.length <= 2, `${stretch.length}`);
  check("every stretch pick is in (preferred_max, +10%] and labelled", stretch.every((d) => d.dish.price > pm && d.dish.price <= pm * 1.1 && /a little above your usual/.test(d.stretch_note ?? "")));
  check("every stretch pick is strong (rating >= 4.2)", stretch.every((d) => d.dish.rating >= 4.2));
  const plain = on.dishes.filter((d) => !d.stretch);
  check("non-stretch results are never in the unlabelled stretch band", plain.every((d) => d.dish.price <= pm || d.dish.price > pm * 1.1));
  check("usual-range dishes come first, stretch picks last", on.dishes.slice(0, Math.min(2, plain.length)).every((d) => d.dish.price <= pm) && on.dishes.slice(plain.length).every((d) => d.stretch));
  check("all results safe_for_you", on.dishes.every((d) => d.safe_for_you));

  // explicit limit = hard limit, exactly today's behaviour (compared with a fresh user's identical request)
  const hard = await search(A, { query: q, max_price: L });
  await rest(A, "PATCH", "/api/me/personalization", { enabled: false });
  const hardOff = await search(A, { query: q, max_price: L });
  await rest(A, "PATCH", "/api/me/personalization", { enabled: true });
  check("explicit limit: nothing above it, zero stretch, applied=false", hard.dishes.every((d) => d.dish.price <= L && !d.stretch) && !hard.personalized.applied);
  check("explicit limit: identical to the same user's personalization-off result", ids(hard) === ids(hardOff));
  const textLimit = await search(A, { query: `${q} under ${L}` });
  check("limit written in the query text also disables stretch", !textLimit.personalized.applied && textLimit.dishes.every((d) => !d.stretch));
  const lower = await search(A, { query: q, max_price: Math.max(50, Math.floor(L * 0.8)) });
  check("a lower stated limit than history wins", lower.dishes.every((d) => !d.stretch));

  // isolation + opt-out + env-independent baseline
  const B = await newUser();
  const bPlain = await search(B, { query: q });
  check("user isolation: B (no history) == fresh baseline", ids(bPlain) === ids(before));
  await rest(A, "PATCH", "/api/me/personalization", { enabled: false });
  const off = await search(A, { query: q });
  check("opted-out user gets exactly the plain result", !off.personalized.applied && ids(off) === ids(before));
  table(`before/after, same user, same query "${q}" (no limit stated; usual max Rs ${pm})`, off, on, pm);
  await rest(A, "PATCH", "/api/me/personalization", { enabled: true });

  // feature flag: same user, same query, stretch ON vs OFF (flipped live via the admin endpoint)
  if (!ADMIN) console.log("\nSKIPPED stretch_picks flag checks: set EVAL_ADMIN_SECRET (the API's ADMIN_SECRET) to run them.");
  else {
    const sOn = await search(A, { query: q });
    await setStretchFlag(false);
    const sOff = await search(A, { query: q });
    const profOff = await rest(A, "GET", "/api/me/personalization");
    const hardFlagOff = await search(A, { query: q, max_price: L });
    const freshOff = await search(await newUser(), { query: q });
    await setStretchFlag(true);
    const profOn = await rest(A, "GET", "/api/me/personalization");
    check("flag ON: stretch picks present and stretch_enabled=true", sOn.dishes.some((d) => d.stretch) && sOn.personalized.stretch_enabled === true && profOn.stretch_enabled === true);
    check("flag OFF: zero stretch picks, nothing labelled, stretch_enabled=false", sOff.dishes.every((d) => !d.stretch && d.stretch_note === undefined) && sOff.personalized.stretch_enabled === false && profOff.stretch_enabled === false);
    check("flag OFF: in-range boost still applied (applied=true, usual range first)", sOff.personalized.applied && sOff.dishes.length > 0 && sOff.dishes[0].dish.price <= pm);
    check("flag OFF: explicit limit unchanged", ids(hardFlagOff) === ids(hard) && hardFlagOff.dishes.every((d) => d.dish.price <= L && !d.stretch));
    check("flag OFF: fresh user unaffected", ids(freshOff) === ids(before));
    table(`stretch_picks flag, same user, same query "${q}": OFF (range only) vs ON (usual max Rs ${pm})`, sOff, sOn, pm);
  }

  // safety: an allergic user with the same history never gets an allergen dish, stretch or not
  const C = await newUser({ allergens: ["dairy", "gluten"] });
  for (let i = 0; i < 3; i++) await search(C, { query: q, max_price: L });
  const c = await search(C, { query: q });
  check("allergic user: no stretch/other pick contains their allergens", c.dishes.every((d) => !d.dish.allergens.some((a) => ["dairy", "gluten"].includes(a)) && d.safe_for_you));

  // forget
  await rest(A, "DELETE", "/api/me/personalization");
  const afterForget = await search(A, { query: q });
  const after = await rest(A, "GET", "/api/me/personalization");
  check("forget: bands gone and the result is plain again", after.categories.length === 0 && !afterForget.personalized.applied && ids(afterForget) === ids(before));

  await restoreFlag();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch(async (e) => { console.error(e); await restoreFlag(); process.exit(2); });
