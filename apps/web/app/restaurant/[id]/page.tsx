import { notFound, redirect } from "next/navigation";
import { getToken, twiggyFetch } from "@/lib/server-api";
import { RestaurantMenu } from "@/components/store/RestaurantMenu";

export const dynamic = "force-dynamic";

export default async function RestaurantPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await getToken())) redirect("/login");
  const [me, menu] = await Promise.all([
    twiggyFetch("/api/me").catch(() => null),
    twiggyFetch(`/api/restaurants/${encodeURIComponent(id)}/menu`).catch(() => null),
  ]);
  if (!me || me.status === 401 || !menu) redirect("/login");
  if (menu.status === 404) notFound();
  if (!menu.ok) throw new Error("Could not load the menu");
  const { restaurant, dishes } = await menu.json();
  return <RestaurantMenu restaurant={restaurant} dishes={dishes} />;
}
