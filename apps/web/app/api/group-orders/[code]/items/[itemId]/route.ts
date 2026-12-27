import { NextResponse } from "next/server";
import { getToken, twiggyFetch } from "@/lib/server-api";

export const dynamic = "force-dynamic";
export async function DELETE(req: Request, ctx: { params: Promise<{ code: string; itemId: string }> }) {
  const { code, itemId } = await ctx.params;
  const url = new URL(req.url);
  const qs = url.searchParams.toString();
  const token = await getToken();
  const res = await twiggyFetch(`/api/group-orders/${encodeURIComponent(code)}/items/${encodeURIComponent(itemId)}${qs ? `?${qs}` : ""}`, {
    method: "DELETE",
  }, token ?? "").catch(() => null);
  if (!res) return NextResponse.json({ error: { code: "UPSTREAM_DOWN", message: "Twiggy API is unreachable" } }, { status: 502 });
  return new NextResponse(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
}
