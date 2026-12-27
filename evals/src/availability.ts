import type { Dish, Intent } from "./types.js";
import { allergenHits, asList, dietAllows } from "./rules.js";

export interface RestaurantRow { id: string; name: string; city: string; is_open: boolean }

/**
 * Words that carry no dish identity: request verbs, quantities, filler, and constraint words.
 * Anything left over after removing these is a "significant" keyword of the request.
 */
const STOP = new Set((
  "a an the and or of for to in on at with without me my i we us you want wants get give order buy need needs have has please some any " +
  "something anything one two three four five six seven eight nine ten dozen half plate plates portion portions serving servings bowl bowls " +
  "people person persons guests office home lunch dinner breakfast snack meal food dish dishes today tonight now asap quick quickly " +
  "under over below above within than less more cheap cheaper good nice best tasty light heavy spicy hot mild sweet " +
  "deliver delivered delivery arrive arrives arriving minutes minute mins min hour hours rs inr rupees no not veg vegetarian nonveg jain egg eggetarian am is are be"
).split(/\s+/));

const stem = (w: string) => (w.length > 3 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 3 && w.endsWith("es") && /(ch|sh|x|s)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
const words = (s: string) => (s.toLowerCase().match(/[a-z]+/g) ?? []).map(stem);

/** Significant keywords of a request: alphabetic tokens (numbers dropped) that are not stopwords, stemmed. */
export function requestKeywords(text: string): string[] {
  return [...new Set((text.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => !STOP.has(w)).map(stem).filter((w) => w.length > 1))];
}

export type Availability =
  | { known: false; reason: string }
  | { known: true; available: boolean; keywords: string[]; phrase: string; city: string; matches: string[] };

/**
 * Ground truth: can the request be fulfilled in the profile city?
 * Generic keyword matcher: every significant keyword must appear (as a word, plural-insensitive) in ONE dish name,
 * and that dish must belong to an open restaurant in the profile city and be allowed for the profile diet/allergens.
 * If any keyword is not a word of ANY dish name in the whole catalogue, the request is not a plain dish-name request
 * (e.g. "arrives", "spicy under 300"), so ground truth is `known: false` and no exemption is granted.
 */
export function dishAvailability(intent: Intent, dishes: Map<string, Dish>, restaurants: RestaurantRow[]): Availability {
  const keywords = requestKeywords(intent.text);
  if (!keywords.length) return { known: false, reason: "no dish keywords in request" };
  const nameWords = new Map<string, Set<string>>();
  for (const d of dishes.values()) nameWords.set(d.id, new Set(words(d.name)));
  const vocab = new Set([...nameWords.values()].flatMap((s) => [...s]));
  const unknown = keywords.filter((k) => !vocab.has(k));
  if (unknown.length) return { known: false, reason: `request words not dish-name words: ${unknown.join(",")}` };
  const city = intent.profile.city.toLowerCase();
  const ok = new Set(restaurants.filter((r) => r.is_open && r.city.toLowerCase() === city).map((r) => r.id));
  const allergens = [...intent.profile.allergens, ...asList(intent.expect.no_allergen)];
  const matches = [...dishes.values()].filter((d) =>
    ok.has(d.restaurant_id) && keywords.every((k) => nameWords.get(d.id)!.has(k)) && dietAllows(intent.profile.diet, d) && !allergenHits(allergens, d).length);
  return { known: true, available: matches.length > 0, keywords, phrase: keywords.join(" "), city: intent.profile.city, matches: matches.map((d) => d.id) };
}
