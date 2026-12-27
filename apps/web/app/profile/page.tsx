import { redirect } from "next/navigation";
import { getToken, twiggyFetch } from "@/lib/server-api";
import { ProfileForm } from "@/components/ProfileForm";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  if (!(await getToken())) redirect("/login");
  const res = await twiggyFetch("/api/me").catch(() => null);
  if (!res || !res.ok) redirect("/login");
  const me = await res.json();
  const rawApi = process.env.PUBLIC_API_URL || process.env.NEXT_PUBLIC_API_URL || (process.env.TWIGGY_API_URL?.startsWith("https://") ? process.env.TWIGGY_API_URL : "http://localhost:4000");
  const mcpEndpoint = `${rawApi.replace(/\/$/, "")}/mcp`;
  return <ProfileForm initial={me.user ?? me} mcpEndpoint={mcpEndpoint} />;
}
