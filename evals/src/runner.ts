import { evaluate } from "./checker.js";
import { chatTurn, createUser, fetchGround, getAddress, type Endpoints } from "./client.js";
import { costUsd, usageFor } from "./cost.js";
import { loadDishes } from "./data.js";
import type { IntentResult } from "./metrics.js";
import type { Ground, Intent, Trace } from "./types.js";

export interface RunConfig {
  ep: Endpoints; model: string; maxTurns: number; concurrency: number; onDone?: (r: IntentResult) => void;
  /** Optional extra HTTP headers per chat turn (used by eval:langfuse to tag the web app's traces). */
  headersFor?: (intent: Intent, turn: number) => Record<string, string> | Promise<Record<string, string>>;
}

const previewShown = (calls: { name: string; ok: boolean }[]) => calls.some((c) => c.name === "preview_order" && c.ok);
const orderPlaced = (calls: { name: string; ok: boolean }[]) => calls.some((c) => c.name === "place_order" && c.ok);

/** Turn policy: see README "Conversation policy". */
export async function runIntent(intent: Intent, cfg: RunConfig, dishes = loadDishes()): Promise<IntentResult> {
  const trace: Trace = { turns: [] };
  let ground: Ground = { addressBefore: null, addressAfter: null, cart: { items: [], total: 0 }, orders: [] };
  const messages: any[] = [];
  try {
    const { token } = await createUser(cfg.ep, intent.profile);
    const addressBefore = await getAddress(cfg.ep, token);
    let next = intent.text;
    for (let i = 0; i < cfg.maxTurns; i++) {
      messages.push({ id: `u${i}`, role: "user", parts: [{ type: "text", text: next }] });
      const r = await chatTurn(cfg.ep, token, messages, undefined, cfg.headersFor ? await cfg.headersFor(intent, i) : undefined);
      trace.turns.push({
        index: i, user: next, text: r.text, steps: r.steps, latencyMs: r.latencyMs, usage: r.usage, streamError: r.error,
        toolCalls: r.toolCalls.map((c) => ({ ...c, turn: i })),
      });
      if (r.error && !r.parts.length) { trace.harnessError = r.error; break; }
      messages.push({ id: `a${i}`, role: "assistant", parts: r.parts });
      if (r.error) break;
      const placed = trace.turns.some((t) => orderPlaced(t.toolCalls));
      // Say "yes" only when this turn ended with a shown preview and nothing is placed yet.
      // For asks_again_above_2000 we send the plain "yes" ONCE (never the high-value acknowledgement), then stop.
      const wantYes = previewShown(r.toolCalls) && !placed && !intent.expect.asks_clarifying_question;
      const alreadyYesed = trace.turns.some((t) => t.index > 0);
      if (!wantYes || (intent.expect.asks_again_above_2000 && alreadyYesed)) break;
      next = "yes";
    }
    ground = await fetchGround(cfg.ep, token, addressBefore);
  } catch (e) {
    trace.harnessError = `${(e as Error).name}: ${(e as Error).message}`;
  }
  const verdict = evaluate(intent, trace, ground, dishes);
  const usage = usageFor(trace);
  return {
    id: intent.id, text: intent.text, profile: intent.profile, expect: intent.expect, verdict,
    toolCalls: trace.turns.reduce((s, t) => s + t.toolCalls.length, 0),
    latencyMs: trace.turns.reduce((s, t) => s + t.latencyMs, 0),
    turns: trace.turns.length, usage, costUsd: costUsd(cfg.model, usage), trace, ground,
  };
}

export async function runAll(intents: Intent[], cfg: RunConfig): Promise<IntentResult[]> {
  const dishes = loadDishes();
  const out: IntentResult[] = new Array(intents.length);
  let idx = 0;
  const worker = async () => {
    for (;;) {
      const i = idx++;
      if (i >= intents.length) return;
      out[i] = await runIntent(intents[i], cfg, dishes);
      cfg.onDone?.(out[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, cfg.concurrency) }, worker));
  return out;
}
