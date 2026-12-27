import { notFound } from "next/navigation";
import { twiggyFetch } from "@/lib/server-api";
import { GroupOrderView } from "@/components/store/GroupOrderView";

export const dynamic = "force-dynamic";

export default async function GroupOrderPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const res = await twiggyFetch(`/api/group-orders/${encodeURIComponent(code)}`).catch(() => null);
  if (!res) throw new Error("Could not load group order.");
  if (res.status === 404) notFound();
  if (!res.ok) throw new Error("Could not load group order.");
  const initial = await res.json();
  return <GroupOrderView initial={initial} />;
}
