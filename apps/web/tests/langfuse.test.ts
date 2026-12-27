import { afterEach, describe, expect, it, vi } from "vitest";
import { chatTraceAttributes, hashUserId, langfuseEnabled, withChatTrace } from "@/lib/langfuse";
import { registerSensitive, scrub, scrubSpanInPlace, scrubString } from "@/lib/langfuse-mask";

const TOKEN = "tw_" + "a1".repeat(24);
const h = (o: Record<string, string> = {}) => new Headers(o);

afterEach(() => { vi.unstubAllEnvs(); });

describe("redaction", () => {
  it("scrubs bearer tokens, cookies, tw_ tokens and JWTs", () => {
    expect(scrubString(`Authorization: Bearer ${TOKEN}`)).not.toContain(TOKEN);
    expect(scrubString(`cookie: twiggy_token=${TOKEN}; other=1`)).not.toContain(TOKEN);
    expect(scrubString(`x ${TOKEN} y`)).toBe("x [redacted] y");
    expect(scrubString("a eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij b")).toBe("a [redacted] b");
  });
  it("redacts secret-looking and address keys in objects, recursively", () => {
    const out = scrub({ headers: { Authorization: `Bearer ${TOKEN}`, "x-ok": "1" }, order: { delivery_address: "12 Real St", total: 5 } }) as any;
    expect(out.headers.Authorization).toBe("[redacted]");
    expect(out.headers["x-ok"]).toBe("1");
    expect(out.order.delivery_address).toBe("[redacted]");
    expect(out.order.total).toBe(5);
  });
  it("redacts the profile Name/Delivery address lines in plain and JSON-escaped prompts", () => {
    const plain = "USER PROFILE\nName: Asha Rao\nCity: Delhi\nDelivery address: 12 Real St, Delhi\nDiet: veg";
    expect(scrubString(plain)).toBe("USER PROFILE\nName: [redacted]\nCity: Delhi\nDelivery address: [redacted]\nDiet: veg");
    const esc = JSON.stringify(plain);
    const out = scrubString(esc);
    expect(out).not.toContain("Asha");
    expect(out).not.toContain("Real St");
    expect(out).toContain("City: Delhi");
  });
  it("redacts address JSON fields at nested escaping depth and registered exact values", () => {
    const inner = JSON.stringify({ order: { delivery_address: "12 Real St", total: 5 } });
    const outer = JSON.stringify({ content: [{ type: "text", text: inner }] });
    expect(scrubString(outer)).not.toContain("Real St");
    registerSensitive("Priya Menon");
    expect(scrubString("hello Priya Menon!")).toBe("hello [redacted]!");
  });
  it("scrubs span attributes in place but keeps dish text", () => {
    const span = { attributes: { "gen_ai.input.messages": `Bearer ${TOKEN} Pizza`, "http.request.header.authorization": "x", n: 3 as unknown }, events: [{ attributes: { "exception.message": TOKEN } }] };
    scrubSpanInPlace(span as any);
    expect(JSON.stringify(span)).not.toContain(TOKEN);
    expect(span.attributes["gen_ai.input.messages"]).toContain("Pizza");
    expect(span.attributes.n).toBe(3);
  });
});

describe("trace attributes", () => {
  it("hashes the user id (non-reversible, stable) and never exposes it", () => {
    const a = chatTraceAttributes({ userId: "0639bc49-uuid", chatId: "chat-1", model: "m/x", headers: h() });
    expect(a.userId).toBe(hashUserId("0639bc49-uuid"));
    expect(a.userId).toMatch(/^u_[0-9a-f]{24}$/);
    expect(JSON.stringify(a)).not.toContain("0639bc49");
    expect(a.sessionId).toBe("chat-1");
    expect(a.tags).toEqual(["genie", "m/x"]);
  });
  it("adds stretch tag and eval headers (tags, metadata, fallback sessionId, trace id)", () => {
    const traceId = "ab".repeat(16);
    const a = chatTraceAttributes({ userId: "u", model: "m/x", stretch: true, headers: h({ "x-eval-run": "run-1", "x-eval-intent": "5", "x-eval-trace-id": traceId }) });
    expect(a.tags).toEqual(expect.arrayContaining(["genie", "m/x", "stretch:on", "eval-run:run-1", "eval-intent:5"]));
    expect(a.metadata).toMatchObject({ evalRun: "run-1", evalIntent: "5" });
    expect(a.sessionId).toBe("run-1:intent-5");
    expect(a.traceId).toBe(traceId);
  });
  it("ignores malformed eval headers", () => {
    const a = chatTraceAttributes({ model: "m", headers: h({ "x-eval-run": "bad value with spaces", "x-eval-trace-id": "zz" }) });
    expect(a.metadata).toEqual({ model: "m" });
    expect(a.traceId).toBeUndefined();
    expect(a.userId).toBeUndefined();
  });
});

describe("no-op when Langfuse env is absent", () => {
  it("is disabled unless all three variables are set", () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk"); vi.stubEnv("LANGFUSE_SECRET_KEY", "sk"); vi.stubEnv("LANGFUSE_BASE_URL", "");
    expect(langfuseEnabled()).toBe(false);
    vi.stubEnv("LANGFUSE_BASE_URL", "http://localhost:3300");
    expect(langfuseEnabled()).toBe(true);
  });
  it("withChatTrace just runs the callback (no tracing import, no network)", async () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", ""); vi.stubEnv("LANGFUSE_SECRET_KEY", ""); vi.stubEnv("LANGFUSE_BASE_URL", "");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const end = vi.fn();
    const res = await withChatTrace({ model: "m", headers: h() }, (t) => { t.end({ output: "x" }); end(); return "result"; });
    expect(res).toBe("result");
    expect(end).toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("instrumentation.register does nothing without the variables", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", ""); vi.stubEnv("LANGFUSE_SECRET_KEY", ""); vi.stubEnv("LANGFUSE_BASE_URL", "");
    const { register } = await import("../instrumentation");
    await expect(register()).resolves.toBeUndefined();
    expect((globalThis as any).__twiggyLangfuseProcessor).toBeUndefined();
  });
});
