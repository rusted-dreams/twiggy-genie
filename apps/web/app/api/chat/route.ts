import { streamText, convertToModelMessages, isStepCount, createUIMessageStreamResponse, toUIMessageStream, type UIMessage } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { constrainTools } from "@/lib/constraints";
import { checkoutAction, checkoutReply } from "@/lib/checkout";
import { MODEL_ID } from "@/lib/config";
import { getToken, twiggyFetch } from "@/lib/server-api";
import { connectMcp } from "@/lib/mcp";
import { withConfirmGate, type ConfirmFlag } from "@/lib/gate";
import { buildSystemPrompt } from "@/lib/prompt";
import { summarizeOrders } from "@/lib/memory";
import { langfuseEnabled, withChatTrace } from "@/lib/langfuse";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function safeJson(res: Response) {
  try { return res.ok ? await res.json() : null; } catch { return null; }
}

export async function POST(req: Request) {
  const token = await getToken();
  if (!token) return json(401, { error: "Not logged in" });
  if (!process.env.OPENROUTER_API_KEY) return json(500, { error: "OPENROUTER_API_KEY is not set on the web server" });

  let body: { id?: string; messages?: UIMessage[]; confirm?: ConfirmFlag | null };
  try { body = await req.json(); } catch { return json(400, { error: "Bad JSON" }); }
  // The client may only supply user/assistant turns; system messages from clients are dropped.
  if (!Array.isArray(body?.messages)) return json(400, { error: "Expected messages" });
  const messages = body.messages.filter((m) => m?.role === "user" || m?.role === "assistant");
  if (messages.at(-1)?.role !== "user" || messages.some(m => !Array.isArray(m.parts) || !m.parts.length ||
    m.parts.some(p => !p || typeof p.type !== "string" || (m.role === "user" && p.type !== "text") ||
      (p.type === "text" && typeof p.text !== "string") || p.type === "file"))) {
    return json(400, { error: "Expected a text message" });
  }

  const uiConfirm = body.confirm && typeof body.confirm.confirmation_id === "string" ? body.confirm : null;

  let mcp;
  try { mcp = await connectMcp(token); } catch (e) {
    return json(502, { error: `Cannot reach Twiggy MCP server: ${(e as Error).message}` });
  }
  try {
    const tracing = langfuseEnabled();
    const [rawTools, me, orders, personalization] = await Promise.all([
      mcp.tools(),
      twiggyFetch("/api/me", {}, token).then(safeJson),
      twiggyFetch("/api/orders", {}, token).then(safeJson), // optional endpoint; memory silently skipped if absent
      tracing ? twiggyFetch("/api/me/personalization", {}, token).then(safeJson).catch(() => null) : null, // trace tag only
    ]);
    const profile = me?.user ?? me;
    const tools = withConfirmGate(constrainTools(rawTools, messages, profile?.budget), { messages, uiConfirm });
    const memory = summarizeOrders(Array.isArray(orders) ? orders : orders?.orders);
    const openrouter = createOpenRouter({ apiKey: process.env.OPENROUTER_API_KEY, ...(process.env.OPENROUTER_BASE_URL ? { baseURL: process.env.OPENROUTER_BASE_URL } : {}) });

    const modelMessages = await convertToModelMessages(messages, { tools, ignoreIncompleteToolCalls: true });
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    const inputText = lastUser?.parts?.map((p) => (p.type === "text" ? p.text : "")).join("") ?? "";
    return await withChatTrace(
      {
        userId: profile?.id, chatId: body.id, model: MODEL_ID, headers: req.headers, inputText,
        stretch: typeof personalization?.stretch_enabled === "boolean" ? personalization.stretch_enabled : undefined,
        sensitive: [token, profile?.name, profile?.email, profile?.address_text],
      },
      (trace) => {
        const action = checkoutAction(messages, uiConfirm);
        if (action) {
          const execute = tools[action.name]?.execute;
          if (!execute) throw new Error("Checkout tool unavailable");
          return checkoutReply(action, async (args, opts) => execute(args, { ...opts, context: {} }), req.signal, trace, () => mcp.close());
        }
        const result = streamText({
          model: openrouter.chat(MODEL_ID),
          instructions: buildSystemPrompt(profile, memory),
          messages: modelMessages,
          tools,
          stopWhen: isStepCount(20),
          temperature: 0.2,
          abortSignal: req.signal,
          onError: ({ error }) => { console.error("[chat] stream error", error); trace.end({ error: error instanceof Error ? error.message : String(error) }); },
          onAbort: async () => { trace.end({ error: "aborted" }); await mcp.close(); },
          onEnd: async (r) => { trace.end({ output: r.text }); await mcp.close(); },
        });
        return createUIMessageStreamResponse({
          stream: toUIMessageStream({ stream: result.stream,
            messageMetadata: ({ part }) => part.type === "finish" ? { usage: {
              inputTokens: part.totalUsage.inputTokens, outputTokens: part.totalUsage.outputTokens,
            } } : undefined,
            onError: () => "Genie could not complete the request. Please check your cart and try again." }),
        });
      },
    );
  } catch (e) {
    await mcp.close().catch(() => {});
    return json(500, { error: (e as Error).message });
  }
}
