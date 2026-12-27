import { NextResponse } from "next/server";
import { TOKEN_COOKIE } from "@/lib/config";
import { twiggyFetch, cookieOpts } from "@/lib/server-api";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const res = await twiggyFetch("/api/auth/signup", { method: "POST", body: JSON.stringify(body) }, "").catch(() => null);
  if (!res) return NextResponse.json({ error: { code: "UPSTREAM_DOWN", message: "Twiggy API is unreachable" } }, { status: 502 });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) return NextResponse.json(data.error ? data : { error: { code: "AUTH_FAILED", message: "Authentication failed" } }, { status: res.status === 200 ? 401 : res.status });
  const out = NextResponse.json({ user: data.user });
  out.cookies.set(TOKEN_COOKIE, data.token, cookieOpts);
  return out;
}
