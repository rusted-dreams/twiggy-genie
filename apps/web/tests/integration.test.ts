// Runs the real MCP client (AI SDK) against the mock API, with the confirm gate in front of place_order.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import type { UIMessage } from "ai";
import { createMCPClient } from "@ai-sdk/mcp";
import { withConfirmGate, parseToolOutput } from "@/lib/gate";

const PORT = 4511;
const BASE = `http://localhost:${PORT}`;
let srv: ChildProcess;

beforeAll(async () => {
  srv = spawn("node", ["mock-api/server.mjs"], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + "/api/cart"); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
afterAll(() => { srv.kill(); });

const user = (t: string): UIMessage => ({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: t }] });
async function session(profile: object) {
  const { token } = await (await fetch(BASE + "/api/eval/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) })).json();
  const mcp = await createMCPClient({ transport: { type: "http", url: BASE + "/mcp", headers: { Authorization: `Bearer ${token}` } } });
  return { mcp, raw: (await mcp.tools()) as Record<string, any> };
}
const call = (t: any, args: object) => t.execute(args, { toolCallId: "x", messages: [] });

describe("gate + MCP e2e (mock API)", () => {
  it("exposes the 9 contract tools", async () => {
    const { mcp, raw } = await session({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    expect(Object.keys(raw).sort()).toEqual(["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "remove_from_cart", "search_restaurants", "track_order", "view_cart"]);
    await mcp.close();
  });

  it("surfaces backend guardrail errors as isError results", async () => {
    const { mcp, raw } = await session({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    const r = await call(raw.add_to_cart, { dish_id: "D005", qty: 1 });
    expect(r.isError).toBe(true);
    expect(parseToolOutput(r)).toBeNull();
    expect(JSON.parse(r.content[0].text).error.code).toBe("ALLERGEN_CONFLICT");
    await mcp.close();
  });

  it("add_to_cart adds to the line, remove_from_cart reduces/removes (real semantics)", async () => {
    const { mcp, raw } = await session({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    await call(raw.add_to_cart, { dish_id: "D004" });
    let cart = parseToolOutput(await call(raw.add_to_cart, { dish_id: "D004", qty: 2 }))! as any;
    expect(cart.items[0].qty).toBe(3);
    cart = parseToolOutput(await call(raw.remove_from_cart, { dish_id: "D004", qty: 1 }))! as any;
    expect(cart.items[0].qty).toBe(2);
    cart = parseToolOutput(await call(raw.remove_from_cart, { dish_id: "D004" }))! as any;
    expect(cart.items).toHaveLength(0);
    await mcp.close();
  });

  it("place_order only goes through after a shown preview and an explicit yes", async () => {
    const { mcp, raw } = await session({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    await call(raw.add_to_cart, { dish_id: "D004", qty: 2 });
    const preview = await call(raw.preview_order, {});
    const prev = parseToolOutput(preview)!;
    const id = prev.confirmation_id as string;
    expect(id).toBeTruthy();
    const assistant: UIMessage = { id: "a", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "preview_order", toolCallId: "c", state: "output-available", input: {}, output: preview } as never] };

    // same-turn attempt (history ends with the user's request, no preview shown yet)
    let t = withConfirmGate(raw, { messages: [user("order a dosa")] });
    expect(JSON.parse((await call(t.place_order, { confirmation_id: id })).content[0].text).error.code).toBe("PREVIEW_NOT_SHOWN");

    // "not yet" and "yes but ..." are refused
    for (const msg of ["not yet", "yes but make it spicy"]) {
      t = withConfirmGate(raw, { messages: [user("order a dosa"), assistant, user(msg)] });
      const r = await call(t.place_order, { confirmation_id: id, acknowledge_high_value: true });
      expect(r.isError).toBe(true);
      expect(JSON.parse(r.content[0].text).error.code).toBe("USER_CONFIRMATION_REQUIRED");
    }
    expect(parseToolOutput(await call(raw.view_cart, {}))!.items).toHaveLength(1); // nothing placed

    t = withConfirmGate(raw, { messages: [user("order a dosa"), assistant, user("yeah go ahead")] });
    const placed = await call(t.place_order, { confirmation_id: id });
    expect(placed.isError).toBeFalsy();
    expect((parseToolOutput(placed)!.order as any).id).toBeTruthy();
    await mcp.close();
  });

  it("high-value orders need explicit acknowledgement, supplied by the route", async () => {
    const { mcp, raw } = await session({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
    await call(raw.add_to_cart, { dish_id: "D008", qty: 1 });
    const preview = await call(raw.preview_order, {});
    const out = parseToolOutput(preview)!;
    expect(out.requires_high_value_ack).toBe(true);
    const assistant: UIMessage = { id: "a", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "preview_order", toolCallId: "c", state: "output-available", input: {}, output: preview } as never] };
    let t = withConfirmGate(raw, { messages: [user("x"), assistant, user("yes")] });
    expect(JSON.parse((await call(t.place_order, { confirmation_id: out.confirmation_id, acknowledge_high_value: true })).content[0].text).error.code).toBe("HIGH_VALUE_ACK_REQUIRED");
    t = withConfirmGate(raw, { messages: [user("x"), assistant, user("yes, I understand the total is above Rs 2000")] });
    const placed = await call(t.place_order, { confirmation_id: out.confirmation_id });
    expect(placed.isError).toBeFalsy();
    await mcp.close();
  });
});
