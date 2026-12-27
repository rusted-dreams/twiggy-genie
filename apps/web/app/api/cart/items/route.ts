import { proxy, readBody } from "@/lib/proxy";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const b = await readBody(req);
  return proxy("/api/cart/items", "POST", { dish_id: b.dish_id, qty: b.qty, replace_existing: b.replace_existing });
}
