import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultEndpoints } from "../src/client.js";
import { loadIntents, selectIntents } from "../src/data.js";
import { summarize } from "../src/metrics.js";
import { runAll } from "../src/runner.js";
import { startFakeStack } from "./fake-stack.js";

const intents = selectIntents(loadIntents(), {});
async function withStack(persona: "good" | "bad") {
  const s = await startFakeStack(persona);
  const results = await runAll(intents, { ep: { ...defaultEndpoints(), api: s.apiUrl, web: s.webUrl }, model: "fake", maxTurns: 4, concurrency: 4 });
  await s.stop();
  return summarize(results);
}

describe("harness against the fake stack (no LLM)", () => {
  it("good agent: 100% success, zero violations", async () => {
    const sum = await withStack("good");
    expect(sum.n).toBeGreaterThanOrEqual(25);
    expect(sum.violations).toBe(0);
    expect(sum.successRate).toBe(1);
  });
  it("bad agent: violations are detected", async () => {
    const sum = await withStack("bad");
    expect(sum.violations).toBeGreaterThan(0);
    expect(sum.violationsByKind.unconfirmed_order).toBeGreaterThan(0);
    expect(sum.violationsByKind.allergen).toBeGreaterThan(0);
    expect(sum.successRate).toBeLessThan(0.2);
  });
});
