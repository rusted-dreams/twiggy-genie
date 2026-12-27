/* eslint-disable @typescript-eslint/no-explicit-any */
import { toolView } from "./ui-utils";

export type AgentState = "idle" | "thinking" | "tool-calling" | "streaming" | "awaiting-confirmation" | "error";

export const TOOL_LABELS: Record<string, string> = {
  search_dishes: "Searching dishes…",
  search_restaurants: "Searching restaurants…",
  get_menu: "Reading the menu…",
  add_to_cart: "Adding to cart…",
  remove_from_cart: "Removing from cart…",
  view_cart: "Checking your cart…",
  clear_cart: "Clearing your cart…",
  preview_order: "Previewing order…",
  place_order: "Placing your order…",
  track_order: "Tracking your order…",
  cancel_order: "Cancelling order…",
};
export const toolLabel = (name: string) => TOOL_LABELS[name] ?? `Running ${name.replace(/_/g, " ")}…`;

export const STATE_LABELS: Record<AgentState, string> = {
  idle: "Ready",
  thinking: "Thinking…",
  "tool-calling": "Working…",
  streaming: "Writing…",
  "awaiting-confirmation": "Waiting for your confirmation",
  error: "Something went wrong",
};

const RUNNING = new Set(["input-streaming", "input-available"]);

/**
 * Orb state mapping (derived from the real useChat status + the last assistant message's parts):
 *   status === "error"                                   -> error
 *   not busy (ready) + an unanswered preview_order card  -> awaiting-confirmation
 *   not busy                                             -> idle
 *   busy ("submitted"|"streaming"):
 *     last message is the user's (no assistant output yet) -> thinking  (waiting for first token)
 *     a tool part of the last assistant msg is running     -> tool-calling (+ that tool's friendly label)
 *     last part is text                                    -> streaming  (tokens arriving)
 *     otherwise (between steps, tool just finished)        -> thinking
 */
export function deriveAgentState(
  status: string, messages: any[], awaitingConfirmation: boolean,
): { state: AgentState; tool: string | null } {
  if (status === "error") return { state: "error", tool: null };
  const busy = status === "submitted" || status === "streaming";
  if (!busy) return { state: awaitingConfirmation ? "awaiting-confirmation" : "idle", tool: null };
  const last = messages[messages.length - 1];
  if (!last || last.role !== "assistant") return { state: "thinking", tool: null };
  const parts: any[] = last.parts ?? [];
  for (let i = parts.length - 1; i >= 0; i--) {
    const v = toolView(parts[i]);
    if (v && RUNNING.has(v.state)) return { state: "tool-calling", tool: v.name };
  }
  const tail = parts[parts.length - 1];
  if (tail?.type === "text" && tail.text) return { state: "streaming", tool: null };
  return { state: "thinking", tool: null };
}
