import { redirect } from "next/navigation";
import { getToken, twiggyFetch } from "@/lib/server-api";
import { StoreHome } from "@/components/store/StoreHome";

export const dynamic = "force-dynamic";

export default async function Home() {
  const token = await getToken();
  if (!token) redirect("/login");
  const res = await twiggyFetch("/api/me").catch(() => null);
  if (!res || res.status === 401) redirect("/login");
  const me = res.ok ? await res.json() : {};
  return <StoreHome initialUser={me.user ?? me} />;
}
