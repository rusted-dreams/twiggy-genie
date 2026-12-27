import { proxy } from "@/lib/proxy";

export const dynamic = "force-dynamic";
export const POST = () => proxy("/api/me/mcp-token", "POST");
