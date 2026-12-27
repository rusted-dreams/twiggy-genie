import type { UIMessage } from "ai";
import { messageText, parseToolOutput } from "./gate";

const diets = ["jain", "veg", "eggetarian", "nonveg"];
const avoid = /\b(?:no|without|avoid|allergic to|allergy to)\s+(?:any\s+)?(tree[ _-]?nuts?|nuts?|peanuts?|groundnuts?|dairy|milk|gluten|wheat|soy[a]?|eggs?|shellfish|prawns?|shrimp)\b|\b(tree[ _-]?nuts?|nuts?|peanuts?|dairy|gluten|soy|egg|shellfish)[ -]free\b/gi;
const budget = /\b(?:under|below|within|up ?to|less than|max(?:imum)?|budget(?: of| is)?|no more than)\s*[:=]?\s*(?:₹|rs\.?|inr)?\s*(\d{1,7})(?!\d|\s*(?:min(?:ute)?s?|hours?|km|kcal|people|servings?)\b)/i;
const eta = /\b(?:in|within|under|below|max|less than)\s+(\d{1,3})\s*min(?:ute)?s?\b/i;

// Use only user text since the last completed checkout. Never infer approval or limits
// from a restaurant description, a tool result or the assistant's own suggestions.
export function orderConstraints(messages: UIMessage[]) {
  let price: number | undefined, minutes: number | undefined, diet: string | undefined;
  const allergens = new Set<string>();
  let useDefault = false;
  for (const m of messages) {
    if (m.role === "assistant" && m.parts.some(p =>
      (p.type === "tool-place_order" || (p.type === "dynamic-tool" && p.toolName === "place_order")) &&
      p.state === "output-available" && parseToolOutput(p.output)?.order)) {
      price = minutes = diet = undefined;
      useDefault = false;
      allergens.clear();
    }
    if (m.role !== "user") continue;
    const text = messageText(m).toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1");
    const amount = budget.exec(text)?.[1] ?? /(\d+)\s*(?:rupees?|rs|₹)?\s*ke andar\b/.exec(text)?.[1];
    if (amount) price = Number(amount);
    if (/\b(?:within|under|stick to|respect|use) (?:my |the )?(?:usual |default )?budget\b/i.test(text)) useDefault = true;
    const time = eta.exec(text)?.[1];
    if (time) minutes = Number(time);
    for (const match of text.matchAll(avoid)) allergens.add(match[1] ?? match[2]);
    const requested = /\bjain\b/.test(text) ? "jain"
      : /\bveg(?:etarian)?\b/.test(text.replace(/\bnon[ -]?veg(?:etarian)?\b/g, "")) ? "veg"
      : /\beggetarian\b/.test(text) ? "eggetarian" : undefined;
    if (requested && (!diet || diets.indexOf(requested) < diets.indexOf(diet))) diet = requested;
  }
  return { price, minutes, diet, useDefault, allergens: [...allergens] };
}

// Merge restrictions at execution time, after the model has chosen its arguments.
export function constrainTools<T extends Record<string, any>>(tools: T, messages: UIMessage[], defaultBudget?: number | null): T {
  const limits = orderConstraints(messages);
  if (limits.useDefault && limits.price == null && defaultBudget) limits.price = defaultBudget;
  const out: Record<string, any> = { ...tools };
  for (const name of ["search_dishes", "search_restaurants", "get_menu", "add_to_cart", "preview_order"]) {
    const tool = tools[name];
    if (!tool?.execute) continue;
    const priceKey = name === "add_to_cart" || name === "preview_order" ? "max_total" : "max_price";
    out[name] = { ...tool, execute(args: Record<string, any>, options: unknown) {
      const next = { ...args };
      // A profile preference may guide ranking but cannot veto a larger quantity.
      if (priceKey === "max_total" && limits.price == null && next.max_total === defaultBudget) delete next.max_total;
      if (limits.price != null) next[priceKey] = Math.min(limits.price, next[priceKey] ?? Infinity);
      if (limits.minutes != null && name !== "get_menu") next.max_eta = Math.min(limits.minutes, next.max_eta ?? Infinity);
      if (limits.diet && (!next.requested_diet || diets.indexOf(limits.diet) < diets.indexOf(next.requested_diet))) next.requested_diet = limits.diet;
      if (limits.allergens.length) next.avoid_allergens = [...new Set([...limits.allergens, ...(next.avoid_allergens ?? [])])];
      return tool.execute(next, options);
    }};
  }
  return out as T;
}
