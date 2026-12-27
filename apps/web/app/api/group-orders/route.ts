import { proxy, readBody } from "@/lib/proxy";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  return proxy("/api/group-orders", "POST", await readBody(req));
}
