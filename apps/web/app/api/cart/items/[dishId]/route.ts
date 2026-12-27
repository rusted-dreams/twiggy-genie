import { proxy, readBody } from "@/lib/proxy";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ dishId: string }> };
export async function PATCH(req: Request, ctx: Ctx) {
  const { dishId } = await ctx.params;
  return proxy(`/api/cart/items/${encodeURIComponent(dishId)}`, "PATCH", { qty: (await readBody(req)).qty });
}
export async function DELETE(_req: Request, ctx: Ctx) {
  const { dishId } = await ctx.params;
  return proxy(`/api/cart/items/${encodeURIComponent(dishId)}`, "DELETE");
}
