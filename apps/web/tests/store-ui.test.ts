import { describe, expect, it } from "vitest";
import {
  cuisineArt, featuredDish, FILTER_CHIPS, filterRestaurants, heroSuggestion, initials, NO_FILTERS, safetySummary, toggleFilter,
  type Dish, type Restaurant,
} from "@/lib/storefront";

const dish = (o: Partial<Dish>): Dish => ({
  id: "D1", restaurant_id: "R1", name: "Dosa", veg_type: "veg", jain_friendly: false, spice_level: 1, allergens: [], price: 150, prep_minutes: 10, rating: 4.2,
  safe_for_you: true, blocked_reason: null, eta_minutes: 25, restaurant_open: true, ...o,
});
const rest = (o: Partial<Restaurant>): Restaurant => ({ id: "R1", name: "A", city: "Pune", cuisine: "South Indian", rating: 4.0, price_band: 2, is_open: true, open_hours: "", description: "", eta_minutes: 30, ...o });

describe("initials", () => {
  it("takes first and last initials", () => {
    expect(initials("Asha Rao")).toBe("AR");
    expect(initials("  asha  ")).toBe("A");
    expect(initials("Mary Ann Smith")).toBe("MS");
    expect(initials("")).toBe("?");
    expect(initials(null)).toBe("?");
  });
});

describe("featured dish", () => {
  const ds = [
    dish({ id: "unsafe", rating: 5, safe_for_you: false }), dish({ id: "best", rating: 4.8, price: 300 }), dish({ id: "cheap", rating: 4.8, price: 120 }),
    dish({ id: "nv", rating: 4.9, veg_type: "nonveg", price: 100 }), dish({ id: "low", rating: 3 }),
  ];
  it("never picks an unsafe dish; best rated, then cheaper", () => {
    expect(featuredDish(ds)?.id).toBe("nv");
    expect(featuredDish(ds.filter((d) => d.id !== "nv"))?.id).toBe("cheap");
  });
  it("respects chips", () => {
    expect(featuredDish(ds, { ...NO_FILTERS, vegOnly: true })?.id).toBe("cheap");
    expect(featuredDish(ds, { ...NO_FILTERS, under200: true })?.id).toBe("nv");
    expect(featuredDish([dish({ price: 500 })], { ...NO_FILTERS, under300: true })).toBeNull();
  });
  it("is null for closed restaurants or empty menus", () => {
    expect(featuredDish([dish({ restaurant_open: false })])).toBeNull();
    expect(featuredDish([])).toBeNull();
  });
});

describe("filter chips", () => {
  it("has the five chips and no Offers chip", () => {
    const labels = FILTER_CHIPS.map((c) => c.label);
    expect(labels).toEqual(["Veg only", "Rating 4.3+", "Under Rs 200", "Under Rs 300", "Under 30 min"]);
  });
  it("price caps are mutually exclusive, others toggle independently", () => {
    let f = toggleFilter(NO_FILTERS, "under200");
    f = toggleFilter(f, "under300");
    expect(f.under200).toBe(false); expect(f.under300).toBe(true);
    f = toggleFilter(toggleFilter(f, "vegOnly"), "fast");
    expect(f).toMatchObject({ vegOnly: true, fast: true, under300: true });
    expect(toggleFilter(f, "vegOnly").vegOnly).toBe(false);
  });
  it("rating chip is 4.3+ on restaurants and the 30 min chip is strict", () => {
    const rs = [rest({ id: "a", rating: 4.3, eta_minutes: 20 }), rest({ id: "b", rating: 4.29, eta_minutes: 29 }), rest({ id: "c", rating: 4.5, eta_minutes: 30 })];
    expect(filterRestaurants(rs, [], { ...NO_FILTERS, rating4: true }).map((r) => r.id)).toEqual(["a", "c"]);
    expect(filterRestaurants(rs, [], { ...NO_FILTERS, fast: true }).map((r) => r.id)).toEqual(["a", "b"]);
  });
});

describe("banner + hero helpers", () => {
  it("only shows the safety summary when allergens or a diet exist", () => {
    expect(safetySummary({ allergens: [], diet: "none" }, 3)).toBeNull();
    expect(safetySummary(null, 3)).toBeNull();
    expect(safetySummary({ allergens: ["peanut"], diet: "veg" }, 185)).toEqual({ title: "Allergen filter on", detail: "185 dishes hidden" });
    expect(safetySummary({ allergens: [], diet: "veg" }, 1)).toEqual({ title: "Diet filter on", detail: "1 dish hidden" });
    expect(safetySummary({ allergens: ["peanut", "dairy"] }, null)?.detail).toBe("allergens: peanut, dairy");
  });
  it("hero suggestion follows the diet; cuisine art maps cuisines", () => {
    expect(heroSuggestion("veg")).toContain("veg");
    expect(heroSuggestion("nonveg")).not.toContain("veg");
    expect(cuisineArt({ cuisine: "Street Food", name: "X" })).toBe("chaat");
    expect(cuisineArt({ cuisine: "North Indian", name: "Biryani Express" })).toBe("biryani");
    expect(cuisineArt({ cuisine: "Other", name: "X" })).toBe("plate");
  });
});

