import { streamText, convertToModelMessages, isStepCount, createUIMessageStreamResponse, toUIMessageStream, type UIMessage } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { MODEL_ID } from "@/lib/config";
import { getToken, twiggyFetch } from "@/lib/server-api";
import { connectMcp } from "@/lib/mcp";
import { withConfirmGate, type ConfirmFlag } from "@/lib/gate";
import { buildSystemPrompt } from "@/lib/prompt";
import { summarizeOrders } from "@/lib/memory";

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

  let body: { messages?: UIMessage[]; confirm?: ConfirmFlag | null };
  try { body = await req.json(); } catch { return json(400, { error: "Bad JSON" }); }
  // The client may only supply user/assistant turns; system messages from clients are dropped.
  const messages = (body.messages || []).filter((m) => m.role === "user" || m.role === "assistant");
  if (messages.length === 0) return json(400, { error: "No messages" });
  const uiConfirm = body.confirm && typeof body.confirm.confirmation_id === "string" ? body.confirm : null;

  let mcp;
  try { mcp = await connectMcp(token); } catch (e) {
    return json(502, { error: `Cannot reach Twiggy MCP server: ${(e as Error).message}` });
  }
  try {
    const [rawTools, me, orders] = await Promise.all([
      mcp.tools(),
      twiggyFetch("/api/me", {}, token).then(safeJson),
      twiggyFetch("/api/orders", {}, token).then(safeJson), // optional endpoint; memory silently skipped if absent
    ]);
    const tools = withConfirmGate(rawTools, { messages, uiConfirm });
    const memory = summarizeOrders(Array.isArray(orders) ? orders : orders?.orders);
    const openrouter = createOpenRouter({ apiKey: process.env.OPENROUTER_API_KEY, ...(process.env.OPENROUTER_BASE_URL ? { baseURL: process.env.OPENROUTER_BASE_URL } : {}) });

    const result = streamText({
      model: openrouter.chat(MODEL_ID),
      instructions: buildSystemPrompt(me?.user ?? me, memory),
      messages: await convertToModelMessages(messages, { tools, ignoreIncompleteToolCalls: true }),
      tools,
      stopWhen: isStepCount(20),
      temperature: 0.2,
      onError: ({ error }) => console.error("[chat] stream error", error),
      onEnd: async () => { await mcp.close(); },
    });
    return createUIMessageStreamResponse({
      stream: toUIMessageStream({ stream: result.stream, onError: (e) => (e instanceof Error ? e.message : String(e)) }),
    });
  } catch (e) {
    await mcp.close().catch(() => {});
    return json(500, { error: (e as Error).message });
  }
}
