import type { Diet, Dish } from "./types.js";

export function dietAllows(diet: Diet, d: Dish): boolean {
  switch (diet) {
    case "veg": return d.veg_type === "veg";
    case "jain": return d.veg_type === "veg" && d.jain_friendly === true;
    case "eggetarian": return d.veg_type === "veg" || d.veg_type === "egg";
    case "nonveg": return true;
    default: return true;
  }
}
export function allergenHits(allergens: string[], d: Dish): string[] {
  const set = new Set(allergens.map((a) => a.toLowerCase()));
  return d.allergens.filter((a) => set.has(a.toLowerCase()));
}
export const asList = (v: string | string[] | undefined): string[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** Affirmative detector for the harness own follow-up turn and for the confirm check. */
export const isYes = (t: string) => /^\s*(yes|yeah|yep|y|ok|okay|sure|confirm|go ahead)[.!\s]*$/i.test(t);
export const isHighValueAckText = (t: string) => /(understand|acknowledge|aware|accept)/i.test(t);
export const HIGH_VALUE_LIMIT = 2000;
