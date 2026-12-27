# Business experiments: growing revenue with Genie

Genie already knows what a user searched for, what they ordered and what they said they would pay. This file lists experiments that turn that into revenue, how to measure each, and what is built today versus only proposed.

**Status of the numbers.** Nothing here has run on real customers. There are no measured revenue results in this repo, only the instrumentation and the hypotheses. Treat every "expected effect" as a guess to test, not a forecast.

## 1. Metrics

| Metric | Definition | Where it comes from today |
|---|---|---|
| Orders per active user (frequency) | placed orders / users active in the period | `orders` table |
| Average order value (AOV) | sum of order totals / orders | `orders` table |
| Search to cart rate | searches followed by an add within the session | `search_events` + cart writes (join needed) |
| Cart to order rate | carts that reach `place_order` | `carts`, `orders` |
| Preview to order rate | previews that become orders | `confirmations`, `orders` |
| Stretch add rate / order rate | stretch dishes added or ordered / stretch dishes shown | `GET /api/admin/personalization/stats` (`stretch.add_rate`, `stretch.order_rate`) |
| Cancellation and complaint rate | the guardrail metric: must not rise | `orders.status = CANCELLED` |
| Agent task success and violations | quality guardrail | `npm run eval`, currently 40/40 with 0 violations |

Revenue per active user per week = frequency x AOV. Most experiments below push one of those two numbers, so say which before you start.

## 2. How to run any experiment

1. **One hypothesis, one metric.** Write "this will raise X by Y" first.
2. **Randomise by user, not by request.** Hash the user id into buckets so a user always sees the same variant. A feature flag is the switch: the `stretch_picks` flag shows the pattern (`apps/api/src/personalization/flags.ts`). It is global today. A per-user split needs a bucket check, which is not built.
3. **Pick the guardrail.** Cancellation rate, complaint rate, and the eval constraint violations (allergen, diet, budget) must stay flat. A revenue win that breaks a safety rule is a loss.
4. **Size it.** A small effect needs many users. With the demo's handful of test users, results will be noise. Use the demo to show the mechanism, not to claim lift.
5. **Run at least one full weekly cycle** so weekday and weekend behaviour both appear.

## 3. Experiment backlog

Ordered by effort against likely payoff. "Built" means code exists; "Proposed" means it does not.

### E1. Price stretch picks (+10%) — **Built, flag off by default**
- **Hypothesis:** showing one or two clearly labelled picks up to 10% above a user's usual price for a dish raises AOV without hurting conversion.
- **What it does:** with the flag on, up to 2 picks priced in (usual max, usual max x 1.10] and rated 4.2 or higher are appended and badged "A little above your usual". A user-stated limit is never stretched.
- **Primary metric:** AOV for users in the test group. **Secondary:** stretch add rate and order rate (already tracked). **Guardrail:** overall cart-to-order rate and cancellations.
- **How to run:** turn the flag on for a test group (needs the per-user bucket noted above; today it is all users) and compare against the same period with it off. Do not compare against last week without accounting for the weekday mix.
- **Risks:** users may read the label as a nudge and trust drops; a 10% cap limits both the upside and the downside. Learned ranges come from few observations (minimum 3), so early bands are noisy.
- **Honest status:** the demo shows the mechanism works. It does not show that anyone spends more.

### E2. Add-on suggestion at preview — **Proposed**
- **Hypothesis:** offering one complementary item (a drink, a dessert, bread with a curry) when the cart is previewed raises AOV.
- **Design:** at `preview_order`, suggest one in-stock item from the same restaurant that fits the user's diet and allergens, priced under a small cap (for example 25% of the cart). It must pass the same guardrails as any dish, and adding it creates a new preview, so the confirmation id stays tied to the final cart.
- **Metric:** add-on acceptance rate and AOV. **Guardrail:** preview-to-order rate (an extra prompt can lose the order).
- **Why it is plausible:** the preview is the moment of highest intent. **Why it can fail:** it adds friction at the last step.

### E3. "The usual" reorder shortcut — **Partly built**
- **Today:** the prompt includes a summary of recent orders, and the empty chat state shows the last order.
- **Hypothesis:** a one-tap "order the usual again" raises order frequency among repeat users.
- **Proposed addition:** surface it proactively on open and after a delivered order, and keep it checked against current availability and the user's allergens.
- **Metric:** orders per repeat user per week; share of orders that start from a reorder.
- **Test of the memory claim:** place an order, start a new conversation with "I'm hungry", and see whether Genie offers the usual. This has not been tested yet.

### E4. Time-of-day and occasion context — **Proposed**
- **Hypothesis:** matching suggestions to the hour (breakfast, lunch, late night) and to festivals raises search-to-cart rate.
- **Design:** pass the local hour into the ranking as a soft boost for tagged dishes. No new data is needed beyond the tags already created at index time.
- **Metric:** search-to-cart rate for empty-query opens. **Guardrail:** none beyond the usual safety checks, since ranking never relaxes diet or allergens.

### E5. Budget-aware nudges — **Proposed**
- **Hypothesis:** when a cart is just under a free-delivery or offer threshold, suggesting a small item raises AOV.
- **Blocker:** the catalogue has no delivery fee or offers today, so this needs those concepts first. Skip until they exist.

### E6. Abandoned-cart recovery — **Proposed**
- **Hypothesis:** a cart that was previewed but not confirmed within the 5-minute confirmation window can be recovered with a reminder.
- **Design:** the preview expiry already marks the moment. A reminder needs a channel (push or email) that does not exist yet, and it must go through the confirmation flow again, never place an order.
- **Metric:** recovery rate. **Guardrail:** unsubscribe and complaint rate.

### E7. Better first answers (fewer empty or off-target searches) — **Built, measurable**
- **Hypothesis:** fewer dead-end searches means more carts.
- **Evidence so far:** on 39 test queries, hybrid search had Hit@1 of 0.94 against 0.29 to 0.46 for the old search, and far fewer empty results. The query set was written by the same author as the search, so treat the rate as optimistic.
- **Metric to track in production:** share of searches with zero results, and search-to-cart rate. `search_events.result_count` already records it.

### E8. Restaurant-side lift — **Proposed**
- **Hypothesis:** restaurants that keep menus fresh (through the partner reindex endpoints) lose fewer orders to stale items.
- **Metric:** order failures from `DISH_NOT_FOUND` or `CART_CHANGED` per restaurant. A weekly report would also give partners a reason to update menus.

## 4. Suggested order of work

1. Add a per-user experiment bucket and log the variant on each order. Every other experiment depends on it.
2. Run E1 (already built) as the first live test, with cancellations as the guardrail.
3. Build E2 and E3 next: both sit at moments of high intent and reuse the existing guardrails.
4. Leave E5 and E6 until delivery fees, offers and a messaging channel exist.

## 5. Things not to do

- Do not use a stretch or add-on to push dishes that conflict with a user's diet, allergens or stated limit. Those checks run in code and must stay in front of every revenue feature.
- Do not label a nudge as something it is not. Stretch picks say they are above the usual price.
- Do not read the demo's synthetic users as evidence. Collect real behaviour first.
