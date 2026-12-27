import { describe, expect, it } from "vitest";
import { applyPills, hitsToDishes, isFreeText, NO_FILTERS, type Dish, type SearchHit } from "@/lib/storefront";
import { summarizeTool } from "@/lib/ui-utils";
import { toolLabel } from "@/lib/agent-state";
import { buildSystemPrompt } from "@/lib/prompt";

const d = (name: string): Pick<Dish, "name" | "restaurant_name" | "restaurant_cuisine"> => ({ name, restaurant_name: "Dosa Co", restaurant_cuisine: "South Indian" });

describe("home search routing", () => {
  const dishes = [d("Masala Dosa"), d("Egg Biryani")];
  it("short or matching single words stay client-side", () => {
    expect(isFreeText("do", dishes)).toBe(false);
    expect(isFreeText("dosa", dishes)).toBe(false);
    expect(isFreeText("south indian", dishes)).toBe(true); // 2 words go semantic
  });
  it("cravings, typos and Hinglish go to the semantic endpoint", () => {
    expect(isFreeText("light lunch", dishes)).toBe(true);
    expect(isFreeText("biriyani", dishes)).toBe(true);
    expect(isFreeText("meetha", dishes)).toBe(true);
  });
  it("maps hits onto the storefront Dish shape and pills still filter", () => {
    const hit: SearchHit = {
      dish: { id: "D1", restaurant_id: "R1", name: "Gulab Jamun", veg_type: "veg", jain_friendly: true, spice_level: 1, allergens: [], price: 120, prep_minutes: 10, rating: 4.6 },
      restaurant: { id: "R1", name: "Sweet Co", cuisine: "Desserts" }, eta_minutes: 30, safe_for_you: true, blocked_reason: null, why: ["tag: sweet"],
    };
    const [m] = hitsToDishes([hit]);
    expect(m).toMatchObject({ id: "D1", restaurant_name: "Sweet Co", restaurant_open: true, eta_minutes: 30 });
    expect(applyPills([m], { ...NO_FILTERS, under200: true })).toHaveLength(1);
    expect(applyPills([m], { ...NO_FILTERS, fast: true })).toHaveLength(0);
  });
});

describe("agent wiring for search_dishes", () => {
  it("has a label and a trace summary", () => {
    expect(toolLabel("search_dishes")).toMatch(/dish/i);
    const v: any = { name: "search_dishes", state: "output-available", isError: false, data: { dishes: [1, 2, 3, 4, 5, 6], relaxed: [{ filter: "max_price" }], hidden_unsafe_count: 0, source: "index" } };
    expect(summarizeTool(v)).toBe("found 6 dishes, relaxed max_price");
  });
  it("prompt makes it the primary discovery tool and keeps the ordering rules", () => {
    const p = buildSystemPrompt(null, null);
    expect(p).toMatch(/search_dishes as the PRIMARY tool/);
    expect(p).toMatch(/exclude_dish_ids/);
    expect(p).toMatch(/relaxed\[\]/);
    expect(p).toMatch(/exactly ONE short clarifying question/);
    expect(p).toMatch(/Call place_order ONLY/);
  });
  it("prompt explains stretch picks without letting personalization override a stated limit", () => {
    const p = buildSystemPrompt(null, null);
    expect(p).toMatch(/stretch=true/);
    expect(p).toMatch(/NEVER claim a stretch dish fits a budget/);
    expect(p).toMatch(/personalization is off and the limit is absolute/);
    expect(p).toMatch(/Do not mention internal terms/);
  });
});
