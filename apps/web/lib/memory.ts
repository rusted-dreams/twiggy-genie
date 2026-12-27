/** Preference memory (G2): compact summary of past orders for the system prompt. */
type AnyOrder = {
  status?: string;
  restaurant?: { name?: string } | string | null;
  restaurant_name?: string;
  items?: { name?: string; dish_name?: string; qty?: number; quantity?: number }[];
};

function restName(o: AnyOrder): string | null {
  if (typeof o.restaurant === "string") return o.restaurant;
  return o.restaurant?.name || o.restaurant_name || null;
}

export function summarizeOrders(orders: AnyOrder[] | null | undefined, maxOrders = 20): string | null {
  const done = (orders || []).filter((o) => o && o.status !== "CANCELLED").slice(0, maxOrders);
  if (done.length === 0) return null;
  const rest = new Map<string, number>();
  const dish = new Map<string, number>();
  for (const o of done) {
    const r = restName(o);
    if (r) rest.set(r, (rest.get(r) || 0) + 1);
    for (const it of o.items || []) {
      const n = it.name || it.dish_name;
      if (n) dish.set(n, (dish.get(n) || 0) + (it.qty ?? it.quantity ?? 1));
    }
  }
  const top = (m: Map<string, number>, k: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([n, c]) => `${n} (x${c})`).join(", ");
  const last = done[0];
  const lastTxt = `${restName(last) ?? "unknown"}: ${(last.items || []).map((i) => `${i.qty ?? i.quantity ?? 1}x ${i.name || i.dish_name}`).join(", ")}`;
  return `${done.length} past orders. Favourite restaurants: ${top(rest, 3) || "n/a"}. Most ordered dishes: ${top(dish, 5) || "n/a"}. Most recent order: ${lastTxt}.`;
}
