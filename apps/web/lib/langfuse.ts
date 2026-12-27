/**
 * Langfuse tracing for POST /api/chat. Entirely env-driven and a strict no-op when
 * LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and LANGFUSE_BASE_URL are not all set: nothing is imported,
 * started or sent (instrumentation.ts registers nothing, withChatTrace just runs the callback).
 */
import { createHash } from "node:crypto";
import { after } from "next/server";
import { registerSensitive } from "./langfuse-mask";

export const langfuseEnabled = (): boolean =>
  !!(process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY && process.env.LANGFUSE_BASE_URL);

/** Stable, non-reversible pseudonym of the Twiggy user id. Email, name and address are never used. */
export const hashUserId = (id: string): string => "u_" + createHash("sha256").update(`twiggy-user:${id}`).digest("hex").slice(0, 24);

const SAFE = /^[A-Za-z0-9._:/-]{1,120}$/;
const TRACE_ID = /^[0-9a-f]{32}$/;
const safe = (v: string | null | undefined) => (v && SAFE.test(v) ? v : undefined);

export interface ChatTraceMeta {
  /** Twiggy user id (hashed before leaving the process). */
  userId?: string;
  /** Conversation id: useChat's `id` from the request body. */
  chatId?: string;
  model: string;
  stretch?: boolean;
  /** Sensitive strings of this request to scrub from every span (token, name, address, email). */
  sensitive?: (string | null | undefined)[];
  inputText?: string;
  headers: Headers;
}

export function chatTraceAttributes(m: ChatTraceMeta) {
  const evalRun = safe(m.headers.get("x-eval-run"));
  const evalIntent = safe(m.headers.get("x-eval-intent"));
  const sessionId = safe(m.chatId) ?? (evalRun && evalIntent ? `${evalRun}:intent-${evalIntent}` : undefined);
  const tags = ["genie", m.model];
  if (m.stretch !== undefined) tags.push(`stretch:${m.stretch ? "on" : "off"}`);
  const metadata: Record<string, string> = { model: m.model };
  if (evalRun) { tags.push(`eval-run:${evalRun}`); metadata.evalRun = evalRun; }
  if (evalIntent) { tags.push(`eval-intent:${evalIntent}`); metadata.evalIntent = evalIntent; }
  return {
    traceName: "genie-chat-turn",
    userId: m.userId ? hashUserId(m.userId) : undefined,
    sessionId,
    tags: tags.filter((t) => t.length <= 200),
    metadata,
    traceId: (() => { const t = m.headers.get("x-eval-trace-id"); return t && TRACE_ID.test(t) ? t : undefined; })(),
  };
}

export interface ChatTraceHandle {
  /** Call once with the final reply text (or error). Safe to call multiple times. */
  end(result: { output?: string; error?: string }): void;
}
const NOOP: ChatTraceHandle = { end() {} };

/**
 * Runs `run` inside a root "genie-chat-turn" observation with userId/sessionId/tags propagated to every child
 * span (model steps, tool calls). The root is closed by handle.end() when the stream finishes; flushing is
 * scheduled with after() so short requests are not lost. Returns run()'s value untouched.
 */
export async function withChatTrace<T>(m: ChatTraceMeta, run: (h: ChatTraceHandle) => T): Promise<T> {
  if (!langfuseEnabled()) return run(NOOP);
  let tracing: typeof import("@langfuse/tracing");
  try { tracing = await import("@langfuse/tracing"); } catch { return run(NOOP); }
  registerSensitive(...(m.sensitive ?? []));
  const a = chatTraceAttributes(m);
  const parentSpanContext = a.traceId ? { traceId: a.traceId, spanId: createHash("sha256").update(a.traceId).digest("hex").slice(0, 16), traceFlags: 1 } : undefined;
  const { startActiveObservation, propagateAttributes } = tracing;
  return startActiveObservation(
    a.traceName,
    (root) => {
      root.update({ input: m.inputText });
      let ended = false;
      const handle: ChatTraceHandle = {
        end({ output, error }) {
          if (ended) return;
          ended = true;
          try {
            root.update(error ? { output: error, level: "ERROR", statusMessage: error } : { output });
            root.end();
          } catch { /* tracing must never break chat */ }
        },
      };
      try {
        after(async () => { try { await (globalThis as any).__twiggyLangfuseProcessor?.forceFlush(); } catch { /* ignore */ } });
      } catch { /* after() unavailable outside a request scope */ }
      return propagateAttributes(
        { traceName: a.traceName, userId: a.userId, sessionId: a.sessionId, tags: a.tags, metadata: a.metadata },
        () => run(handle),
      );
    },
    { endOnExit: false, ...(parentSpanContext ? { parentSpanContext } : {}) },
  ) as T;
}
