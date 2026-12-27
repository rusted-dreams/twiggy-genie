import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { readBody } from "@/lib/proxy";
import { twiggyFetch, cookieOpts } from "@/lib/server-api";

export const dynamic = "force-dynamic";
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const jar = await cookies();
  const key = jar.get("twiggy_guest")?.value ?? randomBytes(24).toString("hex");
  const res = await twiggyFetch(`/api/group-orders/${encodeURIComponent(code)}/items`, {
    method: "POST", headers: { "X-Group-Key": key },
    body: JSON.stringify(await readBody(req)),
  }).catch(() => null);
  if (!res) return NextResponse.json({ error: { code: "UPSTREAM_DOWN", message: "Twiggy API is unreachable" } }, { status: 502 });
  if (res.ok) jar.set("twiggy_guest", key, cookieOpts);
  return new NextResponse(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
}
