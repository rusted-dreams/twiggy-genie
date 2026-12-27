import { proxy } from "@/lib/proxy";

export const dynamic = "force-dynamic";
/** Hybrid dish search for the home search box: authenticated passthrough to the API's GET /api/search/dishes. */
export const GET = (req: Request) => proxy(`/api/search/dishes${new URL(req.url).search}`);
