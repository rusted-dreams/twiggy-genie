import { NextResponse } from "next/server";
import { twiggyFetch, getToken } from "@/lib/server-api";

async function proxy(method: string, body?: string) {
  if (!(await getToken())) return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  const res = await twiggyFetch("/api/me", { method, body }).catch(() => null);
  if (!res) return NextResponse.json({ error: "Twiggy API is unreachable" }, { status: 502 });
  return new NextResponse(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
}
export const dynamic = "force-dynamic";
export const GET = () => proxy("GET");
export async function PUT(req: Request) {
  const b = await req.json().catch(() => ({}));
  // whitelist profile fields
  const pick = ["name", "address_text", "city", "diet", "allergens", "budget", "lat", "lng"];
  return proxy("PUT", JSON.stringify(Object.fromEntries(pick.filter((k) => k in b).map((k) => [k, b[k]]))));
}
