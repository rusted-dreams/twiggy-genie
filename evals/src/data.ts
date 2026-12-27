import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Dish, Intent } from "./types.js";

const here = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.EVAL_DATA_DIR || resolve(here, "../../data");

export function loadIntents(): Intent[] { return JSON.parse(readFileSync(resolve(DATA_DIR, "intents.json"), "utf8")); }
export function loadDishes(): Map<string, Dish> {
  const list: Dish[] = JSON.parse(readFileSync(resolve(DATA_DIR, "dishes.json"), "utf8"));
  return new Map(list.map((d) => [d.id, d]));
}
export function loadRestaurants(): { id: string; name: string; city: string; is_open: boolean; description: string }[] {
  return JSON.parse(readFileSync(resolve(DATA_DIR, "restaurants.json"), "utf8"));
}

/**
 * Default selection: round-robin over distinct templates (same request text) so every template appears,
 * then fill up to `limit` in id order within each template.
 */
export function selectIntents(all: Intent[], opts: { all?: boolean; ids?: number[]; limit?: number }): Intent[] {
  if (opts.ids?.length) return all.filter((i) => opts.ids!.includes(i.id));
  if (opts.all) return all;
  const limit = opts.limit ?? 26;
  const groups = new Map<string, Intent[]>();
  for (const i of all) { const g = groups.get(i.text) ?? []; g.push(i); groups.set(i.text, g); }
  const picked: Intent[] = [];
  for (let round = 0; picked.length < limit; round++) {
    let any = false;
    for (const g of groups.values()) {
      if (g[round] && picked.length < limit) { picked.push(g[round]); any = true; }
    }
    if (!any) break;
  }
  return picked.sort((a, b) => a.id - b.id);
}
