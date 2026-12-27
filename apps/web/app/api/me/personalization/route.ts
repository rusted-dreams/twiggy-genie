import { proxy, readBody } from "@/lib/proxy";

export const dynamic = "force-dynamic";
/** What Genie learned (per-category usual price range), the on/off switch, and "forget my data". Passthrough to the API; all scoped to the signed-in user by token. */
export const GET = () => proxy("/api/me/personalization");
export async function PATCH(req: Request) {
  const b = await readBody(req);
  return proxy("/api/me/personalization", "PATCH", { enabled: b?.enabled });
}
export const DELETE = () => proxy("/api/me/personalization", "DELETE");
