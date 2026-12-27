import { describe, expect, it } from "vitest";
import { parseSseText, parseToolOutput } from "../src/stream.js";
import { selectIntents, loadIntents } from "../src/data.js";
import { percentile } from "../src/metrics.js";

const sse = (chunks: any[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";

describe("stream parsing", () => {
  const text = sse([
    { type: "start" }, { type: "start-step" },
    { type: "tool-input-start", toolCallId: "1", toolName: "preview_order", dynamic: true },
    { type: "tool-input-available", toolCallId: "1", toolName: "preview_order", input: {}, dynamic: true },
    { type: "tool-output-available", toolCallId: "1", dynamic: true, output: { content: [{ type: "text", text: '{"confirmation_id":"c1","total":120}' }] } },
    { type: "tool-input-available", toolCallId: "2", toolName: "place_order", input: { confirmation_id: "c1" } },
    { type: "tool-output-available", toolCallId: "2", output: { isError: true, content: [{ type: "text", text: '{"error":{"code":"USER_CONFIRMATION_REQUIRED","message":"nope"}}' }] } },
    { type: "finish-step", usage: { inputTokens: 100, outputTokens: 20 } },
    { type: "start-step" }, { type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Total " }, { type: "text-delta", id: "t", delta: "Rs 120?" }, { type: "text-end", id: "t" },
    { type: "finish-step", usage: { inputTokens: 150, outputTokens: 10 } }, { type: "finish" },
  ]);
  const r = parseSseText(text);
  it("collects text, steps and tool calls", () => {
    expect(r.text).toBe("Total Rs 120?");
    expect(r.steps).toBe(2);
    expect(r.toolCalls.map((c) => [c.name, c.ok, c.errorCode])).toEqual([["preview_order", true, undefined], ["place_order", false, "USER_CONFIRMATION_REQUIRED"]]);
    expect(r.toolCalls[0].data.confirmation_id).toBe("c1");
  });
  it("sums per-step usage when exposed", () => expect(r.usage).toEqual({ inputTokens: 250, outputTokens: 30, estimated: false }));
  it("rebuilds assistant parts for history (dynamic-tool and tool-<name>)", () => {
    expect(r.parts.find((p) => p.type === "dynamic-tool")?.toolName).toBe("preview_order");
    expect(r.parts.find((p) => p.type === "tool-place_order")?.state).toBe("output-available");
  });
  it("captures stream errors", () => expect(parseSseText(sse([{ type: "error", errorText: "boom" }])).error).toBe("boom"));
  it("parseToolOutput handles structuredContent, plain objects and flat errors", () => {
    expect(parseToolOutput({ structuredContent: { a: 1 }, content: [] }).data).toEqual({ a: 1 });
    expect(parseToolOutput({ order: { id: "x" } }).ok).toBe(true);
    expect(parseToolOutput({ error: { code: "X", message: "m" } }).ok).toBe(false);
  });
});

describe("selection and stats", () => {
  const all = loadIntents();
  it("default selection has >= 25 intents and every distinct template", () => {
    const sel = selectIntents(all, {});
    expect(sel.length).toBeGreaterThanOrEqual(25);
    expect(new Set(sel.map((i) => i.text)).size).toBe(new Set(all.map((i) => i.text)).size);
  });
  it("--all, --ids, --limit", () => {
    expect(selectIntents(all, { all: true }).length).toBe(40);
    expect(selectIntents(all, { ids: [3, 5] }).map((i) => i.id)).toEqual([3, 5]);
    expect(selectIntents(all, { limit: 13 }).length).toBe(13);
  });
  it("percentile", () => { expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3); expect(percentile([10], 95)).toBe(10); });
});
