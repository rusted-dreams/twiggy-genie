import { NextResponse } from "next/server";
import { TOKEN_COOKIE } from "@/lib/config";
import { getToken, twiggyFetch } from "@/lib/server-api";

export async function POST() {
  const token = await getToken();
  if (token) {
    // Best-effort server-side revocation so a stolen cookie/token stops working immediately.
    await twiggyFetch("/api/auth/logout", { method: "POST" }, token).catch(() => null);
  }
  const out = NextResponse.json({ ok: true });
  out.cookies.set(TOKEN_COOKIE, "", { path: "/", maxAge: 0, httpOnly: true, sameSite: "lax" });
  return out;
}
