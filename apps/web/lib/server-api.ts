import { cookies } from "next/headers";
import { API_URL, TOKEN_COOKIE } from "./config";

export async function getToken(): Promise<string | null> {
  return (await cookies()).get(TOKEN_COOKIE)?.value ?? null;
}

/** Call the Twiggy REST API with the session token from the httpOnly cookie. */
export async function twiggyFetch(path: string, init: RequestInit = {}, token?: string | null) {
  const t = token ?? (await getToken());
  return fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init.headers || {}), ...(t ? { authorization: `Bearer ${t}` } : {}) },
    cache: "no-store",
  });
}

export const cookieOpts = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "1",
  path: "/",
  maxAge: 60 * 60 * 24 * 7,
};
