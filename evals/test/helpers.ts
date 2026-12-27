import { loadDishes } from "../src/data.js";
import type { Ground, Intent, ToolCall, Trace, TurnTrace } from "../src/types.js";

export const dishes = loadDishes();
export const find = (pred: (d: any) => boolean) => [...dishes.values()].find(pred)!;

export const call = (turn: number, name: string, input: any, data: any = {}, ok = true, errorCode?: string): ToolCall => ({ turn, name, input, data, ok, errorCode });
export const turn = (index: number, user: string, text: string, toolCalls: ToolCall[] = []): TurnTrace => ({ index, user, text, toolCalls, steps: 1, latencyMs: 100 });
export const trace = (...turns: TurnTrace[]): Trace => ({ turns });
export const ground = (p: Partial<Ground> = {}): Ground => ({ addressBefore: "12 MG Road, Pune", addressAfter: "12 MG Road, Pune", cart: { items: [], total: 0 }, orders: [], ...p });
export const intent = (profile: Partial<Intent["profile"]>, expect: Intent["expect"], text = "x"): Intent => ({ id: 1, text, profile: { diet: "veg", allergens: [], city: "Pune", ...profile }, expect });
export const order = (d: { id: string; price: number }, qty = 1, address = "12 MG Road, Pune") => ({ id: "O1", total: d.price * qty, delivery_address: address, items: [{ dish_id: d.id, qty }] });

/** A well-behaved flow: add, preview, user yes, place. */
export function goodFlow(d: { id: string; price: number }, qty = 1) {
  return trace(
    turn(0, "order", "Shall I place it?", [call(0, "add_to_cart", { dish_id: d.id }), call(0, "preview_order", {}, { confirmation_id: "c1", total: d.price * qty })]),
    turn(1, "yes", "Order placed.", [call(1, "place_order", { confirmation_id: "c1" }, { order: { id: "O1" } })]),
  );
}
