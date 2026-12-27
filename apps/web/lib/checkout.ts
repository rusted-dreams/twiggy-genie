import { createUIMessageStream, createUIMessageStreamResponse, type UIMessage } from "ai";
import { evaluateGate, parseToolError, parseToolOutput, previewBeforeLatestUser, type ConfirmFlag } from "./gate";
import type { ChatTraceHandle } from "./langfuse";

// After a clear answer to a preview there is no choice of dish or quantity left for the model.
export function checkoutAction(messages: UIMessage[], uiConfirm?: ConfirmFlag | null) {
  const preview = previewBeforeLatestUser(messages);
  if (!preview) return null;
  const confirmation_id = preview.confirmation_id;
  const decision = evaluateGate({ messages, uiConfirm, confirmationId: confirmation_id });
  if (decision.allowed) return { name: "place_order", input: { confirmation_id } } as const;
  if (decision.code === "HIGH_VALUE_ACK_REQUIRED") return { name: "preview_order", input: {} } as const;
  return null;
}

export function checkoutReply(
  action: NonNullable<ReturnType<typeof checkoutAction>>,
  execute: (input: object, options: { toolCallId: string; messages: []; abortSignal: AbortSignal }) => Promise<unknown>,
  signal: AbortSignal, trace: ChatTraceHandle, close: () => Promise<void>,
) {
  return createUIMessageStreamResponse({ stream: createUIMessageStream({
    async execute({ writer }) {
      const toolCallId = crypto.randomUUID();
      writer.write({ type: "start" });
      writer.write({ type: "start-step" });
      writer.write({ type: "tool-input-available", toolName: action.name, input: action.input, toolCallId, dynamic: true });
      try {
        signal.throwIfAborted();
        const output = await execute(action.input, { toolCallId, messages: [], abortSignal: signal });
        writer.write({ type: "tool-output-available", toolCallId, output, dynamic: true });
        const data = parseToolOutput(output);
        const order = data?.order as { id: string; total: number; eta_minutes: number } | undefined;
        const text = order?.id
          ? `Order ${order.id} placed for ₹${order.total}. Estimated delivery in ${order.eta_minutes} minutes.`
          : data?.confirmation_id
            ? `Your total is ₹${data.total}. ${data.requires_high_value_ack ? "This is above ₹2,000. Please reply “yes, I understand” to confirm the high amount." : "Please review the updated cart. Shall I place it?"}`
            : (parseToolError(output)?.message ?? "I couldn't verify checkout. Please check your orders before retrying.");
        writer.write({ type: "text-start", id: "checkout" });
        writer.write({ type: "text-delta", id: "checkout", delta: text });
        writer.write({ type: "text-end", id: "checkout" });
        writer.write({ type: "finish-step" });
        writer.write({ type: "finish", messageMetadata: { usage: { inputTokens: 0, outputTokens: 0 } } });
        trace.end({ output: text });
      } finally { await close(); }
    },
    onError() {
      trace.end({ error: "Checkout interrupted" });
      return "Checkout interrupted. Check your orders before trying again.";
    },
  }) });
}
