import { proxy } from "@/lib/proxy";

export const dynamic = "force-dynamic";
export async function POST(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  return proxy(`/api/group-orders/${encodeURIComponent(code)}/import`, "POST");
}
