import { describe, it, expect } from "vitest";
import {
  buildReorderMessage, DISCOVERY_SEEDS, dishesUnder, festiveDishes, filterDishes, filterRestaurants, isFestive, lastOrder, NO_FILTERS,
  pickEmptyState, recentDistinctOrders, topRatedRestaurants, type Dish, type Restaurant,
} from "@/lib/storefront";

const dish = (o: Partial<Dish>): Dish => ({
  id: "D1", restaurant_id: "R1", name: "Masala Dosa", veg_type: "veg", jain_friendly: false, spice_level: 2, allergens: [], price: 150,
  prep_minutes: 10, rating: 4.2, safe_for_you: true, blocked_reason: null, eta_minutes: 25, restaurant_name: "A", restaurant_cuisine: "South Indian", restaurant_open: true, ...o,
});
const rest = (o: Partial<Restaurant>): Restaurant => ({ id: "R1", name: "A", city: "Pune", cuisine: "South Indian", rating: 4.5, price_band: 2, is_open: true, open_hours: "", description: "", eta_minutes: 25, has_veg: true, ...o });

describe("festive rule", () => {
  it("matches biryani and sweets, ignoring variant suffixes", () => {
    for (const n of ["Egg Biryani", "Mutton Biryani (Large)", "Gulab Jamun", "Rasmalai (Special)", "Peanut Chikki", "Chocolate Brownie", "Fruit Custard"]) expect(isFestive({ name: n })).toBe(true);
    for (const n of ["Masala Dosa", "Veg Thali", "Dal Makhani"]) expect(isFestive({ name: n })).toBe(false);
  });
  it("includes everything from Desserts restaurants", () => {
    expect(isFestive({ name: "Anything", restaurant_cuisine: "Desserts" })).toBe(true);
  });
  it("festiveDishes drops unsafe and closed dishes, best rated first", () => {
    const ds = [dish({ id: "a", name: "Gulab Jamun", rating: 4.0 }), dish({ id: "b", name: "Egg Biryani", rating: 4.8 }), dish({ id: "c", name: "Egg Biryani", safe_for_you: false, rating: 5 }),
      dish({ id: "d", name: "Rasmalai", restaurant_open: false, rating: 5 }), dish({ id: "e", name: "Masala Dosa" })];
    expect(festiveDishes(ds).map((d) => d.id)).toEqual(["b", "a"]);
  });
});

describe("filters", () => {
  const ds = [dish({ id: "1", price: 150, eta_minutes: 20, rating: 4.4 }), dish({ id: "2", price: 250, veg_type: "nonveg", rating: 3.5, eta_minutes: 40 }), dish({ id: "3", price: 120, restaurant_open: false, rating: 4.4 })];
  it("applies each pill", () => {
    expect(filterDishes(ds, { ...NO_FILTERS, vegOnly: true }).map((d) => d.id)).toEqual(["1", "3"]);
    expect(filterDishes(ds, { ...NO_FILTERS, under200: true }).map((d) => d.id)).toEqual(["1", "3"]);
    expect(filterDishes(ds, { ...NO_FILTERS, under300: true }).length).toBe(3);
    expect(filterDishes(ds, { ...NO_FILTERS, rating4: true }).map((d) => d.id)).toEqual(["1", "3"]);
    expect(filterDishes(ds, { ...NO_FILTERS, fast: true }).map((d) => d.id)).toEqual(["1", "3"]);
    expect(filterDishes(ds, { ...NO_FILTERS, openNow: true }).map((d) => d.id)).toEqual(["1", "2"]);
    expect(filterDishes(ds, NO_FILTERS, "DOSA").length).toBe(3);
  });
  it("filters restaurants, incl. price pill via cheapest dish and dish-name search", () => {
    const rs = [rest({ id: "R1" }), rest({ id: "R2", name: "B", is_open: false, rating: 3.9 })];
    const dd = [dish({ restaurant_id: "R1", price: 250 }), dish({ restaurant_id: "R2", price: 100, name: "Pizza" })];
    expect(filterRestaurants(rs, dd, { ...NO_FILTERS, under200: true }).map((r) => r.id)).toEqual(["R2"]);
    expect(filterRestaurants(rs, dd, { ...NO_FILTERS, openNow: true }).map((r) => r.id)).toEqual(["R1"]);
    expect(filterRestaurants(rs, dd, { ...NO_FILTERS, rating4: true }).map((r) => r.id)).toEqual(["R1"]);
    expect(filterRestaurants(rs, dd, NO_FILTERS, "pizza").map((r) => r.id)).toEqual(["R2"]);
  });
  it("dishesUnder caps price and top rated restaurants put open ones first", () => {
    expect(dishesUnder([dish({ id: "x", price: 199 }), dish({ id: "y", price: 201 })], 200).map((d) => d.id)).toEqual(["x"]);
    expect(topRatedRestaurants([rest({ id: "c", is_open: false, rating: 5 }), rest({ id: "o", rating: 4 })]).map((r) => r.id)).toEqual(["o", "c"]);
  });
});

describe("reorder + empty state", () => {
  const o1 = { id: "O1", status: "DELIVERED", restaurant: { name: "Chaat Hub 1" }, items: [{ name: "Masala Dosa", qty: 2 }, { name: "Idli Sambar", qty: 1 }] };
  const cancelled = { id: "O2", status: "CANCELLED", restaurant: { name: "X" }, items: [{ name: "Y", qty: 1 }] };
  const cart = { items: [{ name: "Z", qty: 1 }] };
  it("builds the reorder message", () => {
    expect(buildReorderMessage(o1)).toBe("Order my usual again: 2x Masala Dosa, 1x Idli Sambar from Chaat Hub 1");
    expect(buildReorderMessage({ items: [{ name: "A", qty: 1 }] })).toBe("Order my usual again: 1x A");
  });
  it("priority: reorder > cart > discover", () => {
    expect(pickEmptyState([o1], cart)).toBe("reorder");
    expect(pickEmptyState([o1], { items: [] })).toBe("reorder");
    expect(pickEmptyState([], cart)).toBe("cart");
    expect(pickEmptyState(null, cart)).toBe("cart");
    expect(pickEmptyState([], { items: [] })).toBe("discover");
    expect(pickEmptyState(undefined, null)).toBe("discover");
  });
  it("cancelled orders do not count as past orders", () => {
    expect(lastOrder([cancelled])).toBeNull();
    expect(pickEmptyState([cancelled], { items: [] })).toBe("discover");
    expect(pickEmptyState([cancelled], cart)).toBe("cart");
    expect(lastOrder([cancelled, o1])?.id).toBe("O1");
  });
  it("dedupes recent orders", () => {
    expect(recentDistinctOrders([o1, { ...o1, id: "O9" }, cancelled]).map((o) => o.id)).toEqual(["O1"]);
  });
  it("has the four discovery seeds", () => {
    expect(DISCOVERY_SEEDS.map((s) => s.label)).toEqual(["Under Rs 200", "Under Rs 300", "Festive favourites", "Top rated"]);
    expect(DISCOVERY_SEEDS[0].message).toBe("Show me the best dishes under 200 rupees");
  });
});
