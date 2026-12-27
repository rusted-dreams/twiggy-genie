import { NextResponse } from "next/server";
import { twiggyFetch } from "@/lib/server-api";

export const dynamic = "force-dynamic";
export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const url = new URL(req.url);
  const qs = url.searchParams.toString();
  const res = await twiggyFetch(`/api/group-orders/${encodeURIComponent(code)}${qs ? `?${qs}` : ""}`).catch(() => null);
  if (!res) return NextResponse.json({ error: { code: "UPSTREAM_DOWN", message: "Twiggy API is unreachable" } }, { status: 502 });
  return new NextResponse(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
}
