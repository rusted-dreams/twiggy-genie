import { NextResponse } from "next/server";
import { readBody } from "@/lib/proxy";
import { twiggyFetch } from "@/lib/server-api";

export const dynamic = "force-dynamic";
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const res = await twiggyFetch(`/api/group-orders/${encodeURIComponent(code)}/items`, {
    method: "POST",
    body: JSON.stringify(await readBody(req)),
  }, "").catch(() => null);
  if (!res) return NextResponse.json({ error: { code: "UPSTREAM_DOWN", message: "Twiggy API is unreachable" } }, { status: 502 });
  return new NextResponse(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
}
