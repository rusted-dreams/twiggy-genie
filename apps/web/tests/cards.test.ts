import { describe, expect, it } from "vitest";
import { cardsFromResult, extractCards, parseVariant, stretchSummary, surfaceStretch, visibleCards, type ToolResultLike } from "@/lib/cards";

const dish = (id: string, over: Record<string, unknown> = {}) => ({
  id, restaurant_id: "R1", name: `Dish ${id}`, veg_type: "veg", jain_friendly: false, spice_level: 2, allergens: ["milk"],
  price: 120, prep_minutes: 15, rating: 4.5, ...over,
});
const hit = (id: string, over: Record<string, unknown> = {}) => ({
  dish: dish(id), restaurant: { id: "R1", name: "Sweet Co", cuisine: "Desserts", rating: 4.7, city: "Pune", price_band: 2, distance_km: 2 },
  eta_minutes: 31, safe_for_you: true, blocked_reason: null, why: ["tag: sweet"], ...over,
});
const view = (name: string, data: Record<string, unknown> | null, isError = false): ToolResultLike => ({ name, data, isError });

describe("parseVariant", () => {
  it("splits a trailing size variant", () => {
    expect(parseVariant("Rasmalai (Large)")).toEqual({ base: "Rasmalai", variant: "Large" });
    expect(parseVariant("Chocolate Brownie (Combo)")).toEqual({ base: "Chocolate Brownie", variant: "Combo" });
  });
  it("leaves plain names and non-trailing parentheses alone", () => {
    expect(parseVariant("Gulab Jamun")).toEqual({ base: "Gulab Jamun", variant: null });
    expect(parseVariant("Paneer (Tikka) Wrap")).toEqual({ base: "Paneer (Tikka) Wrap", variant: null });
    expect(parseVariant("(Large)")).toEqual({ base: "(Large)", variant: null });
  });
});

describe("cardsFromResult", () => {
  it("maps search_dishes hits, with restaurant, eta, why and open state", () => {
    const c = cardsFromResult(view("search_dishes", { dishes: [hit("D1")], hidden_unsafe_count: 3 }));
    expect(c.hiddenUnsafe).toBe(3);
    expect(c.dishes[0]).toMatchObject({ id: "D1", restaurant_name: "Sweet Co", eta_minutes: 31, restaurant_open: true, why: ["tag: sweet"], safe_for_you: true });
  });
  it("keeps blocked dishes but marks them with the reason", () => {
    const c = cardsFromResult(view("search_dishes", { dishes: [hit("D1", { safe_for_you: false, blocked_reason: "Contains peanuts" })] }));
    expect(c.dishes[0]).toMatchObject({ safe_for_you: false, blocked_reason: "Contains peanuts" });
  });
  it("get_menu uses the menu restaurant for every dish and lists safe dishes first", () => {
    const c = cardsFromResult(view("get_menu", {
      restaurant: { id: "R1", name: "Biryani Express 31", cuisine: "Desserts", rating: 4.7, is_open: false, price_band: 2 },
      dishes: [dish("A", { safe_for_you: false, blocked_reason: "No" }), dish("B", { safe_for_you: true, eta_minutes: 25 })],
    }));
    expect(c.dishes.map((d) => d.id)).toEqual(["B", "A"]);
    expect(c.dishes[0]).toMatchObject({ restaurant_name: "Biryani Express 31", restaurant_open: false, eta_minutes: 25 });
    expect(c.restaurants[0].is_open).toBe(false);
  });
  it("search_restaurants: a named lookup also yields its dishes, a broad one does not", () => {
    const r = (id: string) => ({ id, name: `R ${id}`, city: "Pune", cuisine: "Indian", rating: 4.2, price_band: 2, is_open: true, eta_minutes: 20, matching_dishes: [dish(`${id}-d`, { restaurant_id: id })] });
    const one = cardsFromResult(view("search_restaurants", { restaurants: [r("R1")], hidden_unsafe_dishes: 5 }));
    expect(one.restaurants).toHaveLength(1);
    expect(one.dishes).toHaveLength(1);
    expect(one.hiddenUnsafe).toBe(5);
    const many = cardsFromResult(view("search_restaurants", { restaurants: [r("R1"), r("R2"), r("R3")] }));
    expect(many.restaurants).toHaveLength(3);
    expect(many.dishes).toHaveLength(0);
  });
  it("ignores errors, other tools and malformed entries", () => {
    expect(cardsFromResult(view("search_dishes", null, true)).dishes).toHaveLength(0);
    expect(cardsFromResult(view("view_cart", { dishes: [hit("D1")] })).dishes).toHaveLength(0);
    const c = cardsFromResult(view("search_dishes", { dishes: [hit("D1"), { dish: { id: "X" } }, null, { dish: dish("Y", { veg_type: "maybe" }) }, { dish: dish("Z", { price: "12" }) }] }));
    expect(c.dishes.map((d) => d.id)).toEqual(["D1"]);
  });
  it("clamps spice and drops non-string allergens", () => {
    const c = cardsFromResult(view("search_dishes", { dishes: [{ ...hit("D1"), dish: dish("D1", { spice_level: 9, allergens: ["milk", 3, null] }) }] }));
    expect(c.dishes[0].spice_level).toBe(5);
    expect(c.dishes[0].allergens).toEqual(["milk"]);
  });
});

describe("extractCards", () => {
  it("dedupes dishes across calls (first wins) and sinks unsafe ones", () => {
    const a = view("search_dishes", { dishes: [hit("D1", { safe_for_you: false, blocked_reason: "x" }), hit("D2")] });
    const b = view("search_dishes", { dishes: [hit("D2", { eta_minutes: 99 }), hit("D3")] });
    const c = extractCards([a, b]);
    expect(c.dishes.map((d) => d.id)).toEqual(["D2", "D3", "D1"]);
    expect(c.dishes[0].eta_minutes).toBe(31);
  });
  it("skips ids already shown earlier in the message", () => {
    const seen = { dishes: new Set(["D1"]) };
    expect(extractCards([view("search_dishes", { dishes: [hit("D1"), hit("D2")] })], seen).dishes.map((d) => d.id)).toEqual(["D2"]);
  });
  it("a menu does not also spawn a restaurant carousel", () => {
    const menu = view("get_menu", { restaurant: { id: "R1", name: "X" }, dishes: [dish("A")] });
    const c = extractCards([menu]);
    expect(c.dishes).toHaveLength(1);
    expect(c.restaurants).toHaveLength(0);
  });
  it("dedupes restaurants", () => {
    const r = { id: "R1", name: "X", is_open: true };
    expect(extractCards([view("search_restaurants", { restaurants: [r, r] }), view("search_restaurants", { restaurants: [r] })]).restaurants).toHaveLength(1);
  });
});

describe("visibleCards", () => {
  const xs = Array.from({ length: 11 }, (_, i) => i);
  it("shows 4, expands to 8, reports overflow", () => {
    expect(visibleCards(xs, false)).toMatchObject({ more: 4, overflow: 3 });
    expect(visibleCards(xs, false).shown).toHaveLength(4);
    expect(visibleCards(xs, true)).toMatchObject({ more: 0, overflow: 3 });
    expect(visibleCards(xs, true).shown).toHaveLength(8);
    expect(visibleCards([1, 2], false)).toMatchObject({ more: 0, overflow: 0 });
  });
});

describe("personalization fields", () => {
  it("carries stretch + note only for a real boolean true, and flags the group when applied", () => {
    const c = cardsFromResult(view("search_dishes", {
      dishes: [hit("D1"), hit("D2", { stretch: true, stretch_note: "a little above your usual (about Rs 120)" }), hit("D3", { stretch: "yes", stretch_note: "x" })],
      personalized: { applied: true, category: "dosa", preferred_max: 120, observations: 3 },
    }));
    expect(c.personalized).toBe(true);
    expect(c.dishes.find((d) => d.id === "D1")?.stretch).toBeUndefined();
    expect(c.dishes.find((d) => d.id === "D2")).toMatchObject({ stretch: true, stretch_note: "a little above your usual (about Rs 120)" });
    expect(c.dishes.find((d) => d.id === "D3")?.stretch).toBeUndefined();
  });
  it("is not flagged personalized when not applied, and extractCards aggregates the flag", () => {
    expect(cardsFromResult(view("search_dishes", { dishes: [hit("D1")], personalized: { applied: false } })).personalized).toBeUndefined();
    const all = extractCards([view("search_dishes", { dishes: [hit("A")], personalized: { applied: false } }), view("search_dishes", { dishes: [hit("B", { stretch: true })], personalized: { applied: true } })]);
    expect(all.personalized).toBe(true);
    expect(all.dishes.find((d) => d.id === "B")?.stretch).toBe(true);
  });
});

describe("stretch picks stay visible (web layer only)", () => {
  const note = "a little above your usual (about Rs 272)";
  const ids = (ds: { id: string }[]) => ds.map((d) => d.id);
  const eight = (stretchIdx: number[], extra: (i: number) => Record<string, unknown> = () => ({})) =>
    Array.from({ length: 8 }, (_, i) => hit(`D${i + 1}`, { ...(stretchIdx.includes(i) ? { stretch: true, stretch_note: note } : {}), ...extra(i) }));
  const run = (dishes: unknown[], pm = 272) => extractCards([view("search_dishes", { dishes, personalized: { applied: true, preferred_max: pm } })]);

  it("moves a hidden 8th-card stretch dish to position 4 and keeps the rest of the order", () => {
    const c = run(eight([7]));
    expect(ids(c.dishes)).toEqual(["D1", "D2", "D3", "D8", "D4", "D5", "D6", "D7"]);
    expect(visibleCards(c.dishes, false).shown.some((d) => d.stretch)).toBe(true);
  });
  it("two hidden stretch picks fill the last two visible slots, in their original order", () => {
    expect(ids(run(eight([6, 7])).dishes)).toEqual(["D1", "D2", "D7", "D8", "D3", "D4", "D5", "D6"]);
  });
  it("leaves already-visible stretch dishes and plain results untouched", () => {
    expect(ids(run(eight([2])).dishes)).toEqual(["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"]);
    expect(ids(run(eight([])).dishes)).toEqual(["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"]);
  });
  it("keeps unsafe dishes last (never surfaced) and dedupes", () => {
    const c = run([...eight([7]), hit("D1", { stretch: true })]);
    expect(ids(c.dishes)).toEqual(["D1", "D2", "D3", "D8", "D4", "D5", "D6", "D7"]);
    const u = run(eight([7], (i) => (i === 7 ? { safe_for_you: false, blocked_reason: "allergen" } : {})));
    expect(ids(u.dishes)[7]).toBe("D8");
  });
  it("surfaceStretch is a pure no-op without stretch", () => {
    const xs = [{ id: "a", stretch: false }, { id: "b" }];
    expect(surfaceStretch(xs)).toBe(xs);
  });
  it("stretchSummary counts visible stretch picks and uses preferred_max, else the note; null when none", () => {
    expect(stretchSummary(run(eight([7])))).toEqual({ count: 1, usualMax: 272 });
    const noPm = extractCards([view("search_dishes", { dishes: eight([7]) })]);
    expect(stretchSummary(noPm)).toEqual({ count: 1, usualMax: 272 });
    expect(stretchSummary(run(eight([])))).toBeNull();
    expect(stretchSummary(run(eight([6, 7])))?.count).toBe(2);
  });
});
