import { API_URL } from "@/lib/config";
import { getToken } from "@/lib/server-api";

export const dynamic = "force-dynamic";

/** Pass-through of the backend SSE stream (adds the bearer token from the httpOnly cookie). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const token = await getToken();
  if (!token) return new Response("Not logged in", { status: 401 });
  const { id } = await ctx.params;
  const upstream = await fetch(`${API_URL}/api/orders/${encodeURIComponent(id)}/stream`, {
    headers: { authorization: `Bearer ${token}`, accept: "text/event-stream" },
    signal: req.signal,
    cache: "no-store",
  }).catch(() => null);
  if (!upstream || !upstream.ok || !upstream.body) return new Response("Upstream unavailable", { status: upstream?.status ?? 502 });
  return new Response(upstream.body, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
