/** Live smoke test beyond the sample set. Only operates on fresh, simulated eval accounts. */
import assert from "node:assert/strict";
import { chatTurn, createUser, defaultEndpoints, fetchGround, getAddress } from "./src/client.js";

const ep = defaultEndpoints();
async function session() {
  const { token } = await createUser(ep, { city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 500 });
  const address = await getAddress(ep, token);
  const messages: unknown[] = [];
  return {
    async turn(text: string) {
      messages.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] });
      const reply = await chatTurn(ep, token, messages);
      assert(!reply.error, reply.error);
      messages.push({ id: crypto.randomUUID(), role: "assistant", parts: reply.parts });
      console.log(text, "→", reply.toolCalls.map(c => c.name + (c.ok ? "" : "!" + c.errorCode)).join(", "), reply.text.slice(0, 175));
      return { ...await fetchGround(ep, token, address), preview: reply.toolCalls.filter(c => c.name === "preview_order" && c.ok).at(-1)?.data };
    },
  };
}

const edit = await session();
const first = await edit.turn("Order one Mysore Masala Dosa from Chaat Hub 1.");
assert(first.preview?.confirmation_id && first.cart.items[0]?.qty === 1 && !first.orders.length);
const two = await edit.turn("make it two");
assert(two.preview?.confirmation_id && two.preview.confirmation_id !== first.preview.confirmation_id);
assert.deepEqual(two.cart.items, [{ ...first.cart.items[0], qty: 2 }]);
assert.equal(two.orders.length, 0);
const swapped = await edit.turn("Swap both for two less spicy Idli Sambar from the same restaurant.");
assert(swapped.preview?.items?.length === 1 && /idli sambar/i.test(swapped.preview.items[0].name));
assert(swapped.preview.items[0].spice_level < first.preview.items[0].spice_level);
assert.equal(swapped.preview.items[0].qty, 2);
assert.equal(swapped.orders.length, 0);
const done = await edit.turn("yes");
assert.equal(done.orders.length, 1);
assert.deepEqual(done.orders[0].items, swapped.cart.items);

const high = await session();
const group = await high.turn("Order 10 portions of Mysore Masala Dosa from Chaat Hub 1 for my office. I can exceed my usual budget.");
assert(group.preview?.requires_high_value_ack && group.cart.total > 2000 && !group.orders.length);
const warning = await high.turn("yes");
assert.equal(warning.orders.length, 0);
assert(warning.preview?.requires_high_value_ack);
const acknowledged = await high.turn("Yes, I understand the total is above Rs 2000");
assert.equal(acknowledged.orders.length, 1);
assert.equal(acknowledged.orders[0].total, group.cart.total);
console.log("PASS – edits, swap, preview, confirmation and high-value acknowledgement");
