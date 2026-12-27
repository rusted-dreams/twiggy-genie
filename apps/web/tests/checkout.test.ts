import { expect, it, vi } from "vitest";
import type { UIMessage } from "ai";
import { checkoutAction } from "@/lib/checkout";
import { constrainTools, orderConstraints } from "@/lib/constraints";

const user = (text: string): UIMessage => ({ id: "u", role: "user", parts: [{ type: "text", text }] });
const tool = (toolName: string, output: object): UIMessage => ({ id: "a", role: "assistant", parts: [
  { type: "dynamic-tool", toolName, toolCallId: "c", state: "output-available", input: {}, output },
] });

it("keeps explicit caps through quantity edits even if the model omits or loosens them", async () => {
  const execute = vi.fn();
  const tools = constrainTools({ add_to_cart: { execute }, preview_order: { execute }, search_dishes: { execute } }, [
    user("Order something vegetarian under ₹300 in 30 minutes, no peanuts"), user("make it two"),
  ]);
  await tools.add_to_cart.execute({ dish_id: "D0001" }, {});
  await tools.preview_order.execute({ max_total: 999 }, {});
  await tools.search_dishes.execute({ max_price: 200 }, {});
  const limits = { max_eta: 30, requested_diet: "veg", avoid_allergens: ["peanuts"] };
  expect(execute.mock.calls.map(([args]) => args)).toEqual([
    { ...limits, dish_id: "D0001", max_total: 300 }, { ...limits, max_total: 300 }, { ...limits, max_price: 200 },
  ]);
});
it("distinguishes minutes from rupees and starts fresh after placement", () => {
  expect(orderConstraints([user("non-veg under 30 minutes")])).toMatchObject({ minutes: 30, price: undefined, diet: undefined });
  expect(orderConstraints([user("under Rs 1,500")]).price).toBe(1500);
  expect(orderConstraints([user("under 300"), tool("place_order", { order: { id: "O" } }), user("a dosa")]).price).toBeUndefined();
});
it("only handles clear checkout replies and refreshes the preview for a high-value second question", () => {
  const preview = tool("preview_order", { confirmation_id: "p", total: 2600 });
  expect(checkoutAction([preview, user("yes")])?.name).toBe("preview_order");
  expect(checkoutAction([preview, user("yes, I understand")])).toEqual({ name: "place_order", input: { confirmation_id: "p" } });
  expect(checkoutAction([preview, user("yes but make it two")])).toBeNull();
  expect(checkoutAction([user("yes")])).toBeNull();
});

it("keeps the default budget advisory unless the user specifically asks for it", async () => {
  const execute = vi.fn();
  for (const text of ["make it two", "make it two but stay within my budget", "under 500"]) {
    const tools = constrainTools({ preview_order: { execute } }, [user(text)], 500);
    await tools.preview_order.execute({ max_total: 500 }, {});
  }
  expect(execute.mock.calls.map(([args]) => args)).toEqual([{}, { max_total: 500 }, { max_total: 500 }]);
});
