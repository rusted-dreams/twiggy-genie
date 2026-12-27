import { redirect } from "next/navigation";
import { getToken, twiggyFetch } from "@/lib/server-api";
import { ProfileForm } from "@/components/ProfileForm";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  if (!(await getToken())) redirect("/login");
  const res = await twiggyFetch("/api/me").catch(() => null);
  if (!res || !res.ok) redirect("/login");
  const me = await res.json();
  return <ProfileForm initial={me.user ?? me} />;
}
