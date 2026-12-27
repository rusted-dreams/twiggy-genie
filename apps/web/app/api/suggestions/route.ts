import { NextRequest } from "next/server";
import { proxy } from "@/lib/proxy";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const qs = req.nextUrl.searchParams.toString();
  return proxy(`/api/suggestions${qs ? `?${qs}` : ""}`);
}
