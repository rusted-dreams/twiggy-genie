import { describe, expect, it, vi } from "vitest";
import { DATASET_NAME, intentToDatasetItem, readLangfuseEnv, scoreAppTrace, scoresFor, taskOutput } from "../src/langfuse.js";
import type { IntentResult } from "../src/metrics.js";
import type { Intent, Verdict } from "../src/types.js";
import { main } from "../src/langfuse-cli.js";

const intent: Intent = { id: 7, profile: { diet: "veg", allergens: ["peanut"], city: "Pune", budget: 300 }, text: "dal under 200", expect: { diet_ok: true, max_total: 200, confirm_before_order: true } };

const result = (verdict: Verdict): IntentResult => ({
  id: 7, text: intent.text, profile: intent.profile, expect: intent.expect, verdict,
  toolCalls: 3, latencyMs: 1234.5, turns: 2, usage: { inputTokens: 0, outputTokens: 0, estimated: true }, costUsd: null,
  trace: { turns: [{ text: "Shall I place it?", toolCalls: [{ name: "search_dishes", data: { secret: "x" } }] }, { text: "Done", toolCalls: [] }] }, ground: {},
});

const good: Verdict = {
  checks: [{ key: "diet_ok", pass: true, detail: "ok" }, { key: "max_total", pass: true, detail: "ok" }, { key: "confirm_before_order", pass: true, detail: "ok" }, { key: "no_false_order_claim", pass: true, detail: "ok" }],
  violations: [], success: true,
};
const bad: Verdict = {
  checks: [{ key: "diet_ok", pass: true, detail: "ok" }, { key: "max_total", pass: false, detail: "total 250 > 200" }, { key: "no_false_order_claim", pass: true, detail: "ok" }],
  violations: [{ kind: "budget", detail: "total 250 > max 200" }], success: false,
};

describe("scoresFor", () => {
  it("maps each check to a 0/1 score, plus task_success and violations", () => {
    const s = scoresFor(result(good));
    expect(s.map((x) => x.name)).toEqual(["diet_ok", "max_total", "confirm_before_order", "no_false_order_claim", "task_success", "violations"]);
    expect(s.map((x) => x.value)).toEqual([1, 1, 1, 1, 1, 0]);
    expect(s.every((x) => x.comment === undefined)).toBe(true);
  });
  it("puts the failure reason in the comment and counts violations", () => {
    const s = Object.fromEntries(scoresFor(result(bad)).map((x) => [x.name, x]));
    expect(s.max_total).toEqual({ name: "max_total", value: 0, comment: "total 250 > 200" });
    expect(s.diet_ok.value).toBe(1);
    expect(s.task_success.value).toBe(0);
    expect(s.task_success.comment).toContain("max_total: total 250 > 200");
    expect(s.violations).toEqual({ name: "violations", value: 1, comment: "budget: total 250 > max 200" });
  });
  it("covers a harness failure (only the synthetic harness check)", () => {
    const s = scoresFor(result({ checks: [{ key: "harness", pass: false, detail: "boom" }], violations: [], success: false }));
    expect(s.map((x) => [x.name, x.value])).toEqual([["harness", 0], ["task_success", 0], ["violations", 0]]);
  });
});

describe("dataset mapping", () => {
  it("uses the intent id as item id and the expect block as expectedOutput", () => {
    expect(intentToDatasetItem(intent)).toEqual({
      datasetName: DATASET_NAME, id: "7",
      input: { text: "dal under 200", profile: intent.profile },
      expectedOutput: intent.expect,
      metadata: { intentId: 7, expect: intent.expect, city: "Pune", diet: "veg" },
    });
  });
});

describe("scoreAppTrace (mocked Langfuse client)", () => {
  it("creates one deterministic-id score per spec on the last turn's trace", () => {
    const create = vi.fn();
    const n = scoreAppTrace({ score: { create } }, "run-1", result(bad), "ab".repeat(16));
    expect(n).toBe(5);
    expect(create).toHaveBeenCalledTimes(5);
    const calls = create.mock.calls.map((c) => c[0]);
    expect(calls.every((c) => c.traceId === "ab".repeat(16) && c.dataType === "NUMERIC")).toBe(true);
    expect(calls.map((c) => c.id)).toContain("run-1:7:max_total:app");
    expect(calls.find((c) => c.name === "max_total")).toMatchObject({ value: 0, comment: "total 250 > 200", metadata: { evalRun: "run-1", intentId: 7 } });
  });
  it("does nothing when there is no app trace id", () => {
    const create = vi.fn();
    expect(scoreAppTrace({ score: { create } }, "run-1", result(good), undefined)).toBe(0);
    expect(create).not.toHaveBeenCalled();
  });
});

describe("taskOutput", () => {
  it("is compact and carries no tool payloads", () => {
    const o = taskOutput(result(good), ["t1", "t2"]);
    expect(o).toMatchObject({ intentId: 7, success: true, turns: 2, replies: ["Shall I place it?", "Done"], tools: ["search_dishes"], appTraceIds: ["t1", "t2"] });
    expect(JSON.stringify(o)).not.toContain("secret");
  });
});

describe("env handling", () => {
  it("reports missing variables by name only", () => {
    expect(readLangfuseEnv({ LANGFUSE_PUBLIC_KEY: "pk" } as any)).toEqual({ ok: false, missing: ["LANGFUSE_SECRET_KEY", "LANGFUSE_BASE_URL"] });
    const ok = readLangfuseEnv({ LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: "sk", LANGFUSE_BASE_URL: "http://x:3300/" } as any);
    expect(ok).toEqual({ ok: true, env: { publicKey: "pk", secretKey: "sk", baseUrl: "http://x:3300" } });
  });
  it("main exits 2 with a clear message and runs nothing when the env is missing", async () => {
    const saved = { ...process.env };
    delete process.env.LANGFUSE_PUBLIC_KEY; delete process.env.LANGFUSE_SECRET_KEY; delete process.env.LANGFUSE_BASE_URL;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      expect(await main(["--ids", "1"])).toBe(2);
      expect(err.mock.calls[0][0]).toContain("LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { Object.assign(process.env, saved); err.mockRestore(); fetchSpy.mockRestore(); }
  });
});
