import type { Trace, Usage } from "./types.js";

/** USD per 1M tokens [input, output]. Approximate public list prices; verify before quoting. Used ONLY when the stream exposes no usage. */
export const PRICE_TABLE: Record<string, [number, number]> = {
  "google/gemini-2.5-flash": [0.30, 2.50],
  "google/gemini-3.5-flash-lite": [0.30, 2.50],
  "google/gemini-2.5-pro": [1.25, 10],
  "openai/gpt-4o-mini": [0.15, 0.60],
  "openai/gpt-4.1-mini": [0.40, 1.60],
  "openai/gpt-4.1": [2, 8],
  "anthropic/claude-sonnet-4.5": [3, 15],
  "anthropic/claude-haiku-4.5": [1, 5],
};
/** Assumed fixed tokens per LLM step for system prompt + tool schemas (not observable from outside). */
export const FIXED_PROMPT_TOKENS = 3000;
const tok = (s: string) => Math.ceil(s.length / 4);

/** Estimate usage for a whole conversation from chars/4. Every step re-sends the growing history. */
export function estimateUsage(trace: Trace): Usage {
  let history = 0, input = 0, output = 0;
  for (const t of trace.turns) {
    history += tok(t.user);
    const perStep = Math.max(1, t.steps);
    const toolIn = t.toolCalls.reduce((s, c) => s + tok(JSON.stringify(c.input ?? {})), 0);
    const toolOut = t.toolCalls.reduce((s, c) => s + tok(JSON.stringify(c.data ?? c.errorText ?? "")), 0);
    const textOut = tok(t.text);
    for (let s = 0; s < perStep; s++) {
      // approximation: tool results accumulate across steps, so step s sees a proportional share of them
      input += FIXED_PROMPT_TOKENS + history + Math.round((toolOut * s) / perStep);
    }
    output += textOut + toolIn;
    history += textOut + toolIn + toolOut;
  }
  return { inputTokens: input, outputTokens: output, estimated: true };
}

export function usageFor(trace: Trace): Usage {
  const real = trace.turns.map((t) => t.usage);
  if (real.length && real.every((u) => u && !u.estimated)) {
    return { inputTokens: real.reduce((s, u) => s + u!.inputTokens, 0), outputTokens: real.reduce((s, u) => s + u!.outputTokens, 0), estimated: false };
  }
  return estimateUsage(trace);
}

export function costUsd(model: string, u: Usage): number | null {
  const p = PRICE_TABLE[model];
  return p ? (u.inputTokens * p[0] + u.outputTokens * p[1]) / 1e6 : null;
}
