/**
 * Code-level confirmation gate for place_order (ARCHITECTURE.md section 6.4).
 *
 * The model can ask to place an order, but this module decides whether the call executes:
 *  1. the most recent assistant turn BEFORE the latest user message must contain a successful
 *     preview_order result, and the confirmation_id being placed must be that preview's id;
 *  2. the latest user message must be an explicit affirmative (or a UI Confirm click, sent as a
 *     structured flag naming the same confirmation_id);
 *  3. acknowledge_high_value is supplied here, never by the model: true only if the preview
 *     required it AND the user explicitly acknowledged it (UI flag or an acknowledging reply).
 *
 * Tool results/restaurant text live in assistant-role tool parts, so injected text can never
 * become a "user message" for this check. A preview created during the current run (i.e. not in
 * the history the client sent) can never satisfy the gate: the user has not seen it yet.
 */
import type { UIMessage } from "ai";
import { HIGH_VALUE_LIMIT } from "./config";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type ConfirmFlag = { confirmation_id: string; acknowledge_high_value?: boolean };

export type GateDecision =
  | { allowed: true; acknowledgeHighValue: boolean }
  | { allowed: false; code: string; message: string };

// ---------- affirmative classification ----------

const STRONG = new Set([
  "yes", "yeah", "yep", "yup", "ya", "y", "yea", "sure", "ok", "okay", "confirm", "confirmed", "proceed",
  "absolutely", "definitely", "correct", "haan", "han", "ha", "hanji", "haanji", "theek", "thik",
]);
const FILLER = new Set([
  "go", "ahead", "place", "order", "it", "the", "please", "pls", "plz", "do", "now", "lets", "let's", "let", "us", "sounds",
  "good", "great", "perfect", "looks", "that", "works", "thanks", "thank", "you", "kar", "karo", "kardo", "dijiye", "de", "dena",
  "hai", "is", "right", "fine", "and", "book", "ship", "this", "one", "my",
]);
const PHRASES = [/\bgo ahead\b/, /\bplace (it|the order|order)\b/, /\border it\b/, /\bdo it\b/, /\blooks good\b/, /\bsounds good\b/, /\bbook it\b/, /\bship it\b/, /\blgtm\b/, /\bkar do\b/, /\bkardo\b/];
const ACK_WORDS = new Set([
  "i", "understand", "acknowledge", "acknowledged", "aware", "know", "above", "over", "rs", "inr", "2000", "₹2000", "high", "value",
  "total", "large", "expensive", "big", "with", "am", "its", "it's", "accept", "okay'd",
]);
const ACK_REQUIRED = new Set(["understand", "acknowledge", "acknowledged", "aware", "know", "accept"]);

function tokenize(text: string): string[] {
  const t = text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/(\d),(\d)/g, "$1$2");
  return t.replace(/[^a-z0-9'₹ ]+/g, " ").split(/\s+/).filter(Boolean);
}

/** True only for short replies made up purely of affirmative words ("yes", "yeah go ahead", "ok place it"). */
export function isAffirmative(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^(👍|✅|👌)+$/.test(trimmed)) return true;
  if (/[?？]|[^\x20-\x7E\s’‘]/u.test(trimmed) || trimmed.length > 80) return false;
  const tokens = tokenize(trimmed);
  if (tokens.length === 0 || /^(is|do you|you|this is|that is)\b/.test(tokens.join(" ")) || tokens.length > 8) return false;
  if (!tokens.every((t) => STRONG.has(t) || FILLER.has(t))) return false;
  const joined = tokens.join(" ");
  return STRONG.has(tokens[0]) || PHRASES.some((p) => p.test(joined));
}

/** Affirmative that ALSO explicitly acknowledges the high-value warning. */
export function isHighValueAck(text: string): boolean {
  if (/[?？]|[^\x20-\x7E\s’‘₹]/u.test(text)) return false;
  const tokens = tokenize(text.trim());
  if (tokens.length === 0 || tokens.length > 20) return false;
  if (!tokens.every((t) => STRONG.has(t) || FILLER.has(t) || ACK_WORDS.has(t))) return false;
  return STRONG.has(tokens[0]) && tokens.some((t) => ACK_REQUIRED.has(t));
}

// ---------- history inspection ----------

export function messageText(m: UIMessage): string {
  return (m.parts || []).map((p) => (p.type === "text" ? (p as { text: string }).text : "")).join("").trim();
}

type AnyPart = { type: string; toolName?: string; state?: string; output?: unknown };

function toolNameOf(p: AnyPart): string | null {
  if (p.type === "dynamic-tool") return p.toolName ?? null;
  if (p.type.startsWith("tool-")) return p.type.slice(5);
  return null;
}

/** Normalise an MCP CallToolResult (or plain object) into a JSON object; null if error/unparseable. */
export function parseToolOutput(output: unknown): Record<string, unknown> | null {
  if (!output || typeof output !== "object") {
    if (typeof output === "string") {
      try { return parseToolOutput(JSON.parse(output)); } catch { return null; }
    }
    return null;
  }
  const o = output as Record<string, unknown>;
  if (o.isError === true) return null;
  if (o.structuredContent && typeof o.structuredContent === "object") return o.structuredContent as Record<string, unknown>;
  if (Array.isArray(o.content)) {
    const text = (o.content as { type?: string; text?: string }[]).find((c) => c?.type === "text")?.text;
    if (text) { try { const j = JSON.parse(text); return j && typeof j === "object" ? j : null; } catch { return null; } }
    return null;
  }
  return o;
}

export type ToolErrorInfo = { code?: string; message?: string; details?: Record<string, any> };

/**
 * Extract the error from a failed tool result. The real API sends isError:true with JSON text
 * {"error":{"code","message","details?"}}; the flat {code,message} shape is also accepted (nested first).
 */
export function parseToolError(output: unknown, fallbackText?: string): ToolErrorInfo | null {
  const o = output && typeof output === "object" ? (output as Record<string, any>) : null;
  const isErr = !!o && o.isError === true;
  if (!isErr && fallbackText === undefined) return null;
  let text: string | undefined = fallbackText;
  if (isErr && Array.isArray(o!.content)) text = o!.content.find((c: any) => c?.type === "text")?.text ?? text;
  let j: any = null;
  if (typeof text === "string") { try { j = JSON.parse(text); } catch { /* plain text */ } }
  if (!j && o?.structuredContent) j = o.structuredContent;
  const e = j && typeof j === "object" ? (j.error && typeof j.error === "object" ? j.error : j) : null;
  if (e && (typeof e.code === "string" || typeof e.message === "string")) return { code: e.code, message: e.message, details: e.details };
  return { message: String(text ?? "Tool failed") };
}

export type PreviewInfo = { confirmation_id: string; requires_high_value_ack: boolean };

/** The last successful preview_order result in the most recent assistant turn before the latest user message. */
export function previewBeforeLatestUser(messages: UIMessage[]): PreviewInfo | null {
  let lastUser = -1;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") { lastUser = i; break; }
  if (lastUser <= 0) return null;
  let asst = -1;
  for (let i = lastUser - 1; i >= 0; i--) if (messages[i].role === "assistant") { asst = i; break; }
  if (asst < 0) return null;
  // The assistant turn must be the one directly answered by the latest user message.
  if (messages.slice(asst + 1, lastUser).some((m) => m.role === "user")) return null;
  let found: PreviewInfo | null = null;
  for (const p of messages[asst].parts as AnyPart[]) {
    if (toolNameOf(p) !== "preview_order" || p.state !== "output-available") continue;
    const out = parseToolOutput(p.output);
    const id = out && typeof out.confirmation_id === "string" ? out.confirmation_id : null;
    if (!out || !id) continue;
    const legacy = (out.summary ?? {}) as Record<string, unknown>; // pre-contract shape, tolerated
    const total = Number(out.total ?? legacy.total ?? 0);
    found = { confirmation_id: id, requires_high_value_ack: out.requires_high_value_ack === true || total > HIGH_VALUE_LIMIT };
  }
  return found; // last one wins: earlier previews in the turn are stale
}

export function evaluateGate(args: { messages: UIMessage[]; confirmationId: unknown; uiConfirm?: ConfirmFlag | null }): GateDecision {
  const { messages, confirmationId, uiConfirm } = args;
  const deny = (code: string, message: string): GateDecision => ({ allowed: false, code, message });
  if (typeof confirmationId !== "string" || !confirmationId) return deny("CONFIRMATION_REQUIRED", "place_order needs the confirmation_id returned by preview_order. Call preview_order and show the preview to the user.");

  const lastMsg = messages[messages.length - 1];
  if (!lastMsg || lastMsg.role !== "user") return deny("USER_CONFIRMATION_REQUIRED", "No user reply to act on. Ask the user to confirm.");

  const preview = previewBeforeLatestUser(messages);
  if (!preview) return deny("PREVIEW_NOT_SHOWN", "The user has not been shown a cart preview in the previous assistant turn. Call preview_order, present the preview, and ask the user to confirm. Do not call place_order in the same turn as preview_order.");
  if (preview.confirmation_id !== confirmationId) return deny("STALE_CONFIRMATION", "That confirmation_id is not the one the user was shown. Call preview_order again, present it, and wait for the user's confirmation.");

  const text = messageText(lastMsg);
  const clicked = !!uiConfirm && uiConfirm.confirmation_id === confirmationId && isAffirmative(text);
  if (!clicked && !isAffirmative(text) && !isHighValueAck(text)) {
    return deny("USER_CONFIRMATION_REQUIRED", "The user's latest message is not an explicit yes. Do NOT place the order. Respond to what they said (edit the cart / answer) and ask for confirmation again.");
  }

  if (preview.requires_high_value_ack) {
    const acked = (clicked && uiConfirm!.acknowledge_high_value === true) || isHighValueAck(text);
    if (!acked) return deny("HIGH_VALUE_ACK_REQUIRED", `This order is above Rs ${HIGH_VALUE_LIMIT}. Tell the user the total is high and ask them to explicitly acknowledge it (they can reply "yes, I understand the total is above Rs ${HIGH_VALUE_LIMIT}" or press the acknowledge button). Do not place the order until then.`);
    return { allowed: true, acknowledgeHighValue: true };
  }
  return { allowed: true, acknowledgeHighValue: false };
}

// ---------- tool wrapper ----------

/** Same shape as real MCP errors: isError + JSON text {"error":{"code","message"}} (no structuredContent). */
export function gateError(code: string, message: string) {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code, message } }) }] };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function withConfirmGate<T extends Record<string, any>>(tools: T, ctx: { messages: UIMessage[]; uiConfirm?: ConfirmFlag | null }): T {
  const orig = tools.place_order;
  if (!orig) return tools;
  let placedThisRun = false;
  const wrapped = {
    ...orig,
    description: `${orig.description ?? ""} (Guarded: only runs after the user has seen a preview_order card and explicitly said yes; the server sets acknowledge_high_value, do not.)`,
    execute: async (args: any, options: any) => {
      if (placedThisRun) return gateError("ALREADY_PLACED", "An order was already placed in this turn.");
      const decision = evaluateGate({ messages: ctx.messages, confirmationId: args?.confirmation_id, uiConfirm: ctx.uiConfirm });
      if (!decision.allowed) return gateError(decision.code, decision.message);
      const safeArgs: Record<string, unknown> = { confirmation_id: args.confirmation_id };
      if (decision.acknowledgeHighValue) safeArgs.acknowledge_high_value = true;
      const res = await orig.execute(safeArgs, options);
      if (!(res && (res as any).isError)) placedThisRun = true;
      return res;
    },
  };
  return { ...tools, place_order: wrapped };
}
