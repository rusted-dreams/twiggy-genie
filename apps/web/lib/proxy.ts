import { NextResponse } from "next/server";
import { getToken, twiggyFetch } from "./server-api";

/** Thin authenticated passthrough to the real Twiggy REST API. The API stays the authority for every guardrail; errors pass through verbatim. */
export async function proxy(path: string, method = "GET", body?: unknown) {
  if (!(await getToken())) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Not logged in" } }, { status: 401 });
  const res = await twiggyFetch(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }).catch(() => null);
  if (!res) return NextResponse.json({ error: { code: "UPSTREAM_DOWN", message: "Twiggy API is unreachable" } }, { status: 502 });
  return new NextResponse(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
}
export const readBody = async (req: Request) => { try { return await req.json(); } catch { return {}; } };
