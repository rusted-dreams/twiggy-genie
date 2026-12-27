import { NextResponse } from "next/server";
import { TOKEN_COOKIE } from "@/lib/config";

export async function POST() {
  const out = NextResponse.json({ ok: true });
  out.cookies.set(TOKEN_COOKIE, "", { path: "/", maxAge: 0 });
  return out;
}
