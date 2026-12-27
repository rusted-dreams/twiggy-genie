import { proxy } from "@/lib/proxy";

export const dynamic = "force-dynamic";
export const GET = () => proxy("/api/cart");
/** Clear the whole cart (guardrail-free by nature; ordering still needs preview + confirm). */
export const DELETE = () => proxy("/api/cart", "DELETE");
