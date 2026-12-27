import { NextResponse } from "next/server";
import { twiggyFetch, getToken } from "@/lib/server-api";

export const dynamic = "force-dynamic";
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getToken())) return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  const { id } = await ctx.params;
  const res = await twiggyFetch(`/api/orders/${encodeURIComponent(id)}`).catch(() => null);
  if (!res) return NextResponse.json({ error: "Twiggy API is unreachable" }, { status: 502 });
  return new NextResponse(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
}
