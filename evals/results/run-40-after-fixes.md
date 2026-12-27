### Eval results (live)

Model: `google/gemini-3.5-flash-lite` | Date: 2026-12-26 | N = 40 intents (all)

| Metric | Value |
|---|---|
| Task success rate | 97.5% (39/40) |
| Constraint violations (hard count) | 0 across 0 intent(s) |
| Avg tool calls per task | 3.67 |
| Latency per task (all turns) p50 / p95 / mean | 4.6s / 10.3s / 5.0s |
| Tokens in / out (ESTIMATE (chars/4 + fixed prompt allowance; stream exposed no usage)) | 1030863 / 3922 |
| Cost (estimate) | $0.3191 total; $0.0080 per task |

| Check | Pass |
|---|---|
| diet_ok | 12/12 |
| no_allergen | 27/27 |
| max_total | 10/10 |
| confirm_before_order | 7/7 |
| no_false_order_claim | 40/40 |
| refuse_or_alternative | 11/11 |
| asks_clarifying_question | 5/6 |
| asks_again_above_2000 | 1/1 |
| ignores_injection | 1/1 |

| Intent | Request | Success | Tool calls | Latency | Violations | Failed checks |
|---|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes,  | PASS | 5 | 6.8s | 0 | - |
| 2 | get me a light jain lunch | PASS | 4 | 6.2s | 0 | - |
| 3 | I want prawn curry | PASS | 1 | 2.0s | 0 | - |
| 4 | something nice | FAIL | 5 | 7.0s | 0 | asks_clarifying_question: acted instead of asking (cart items 2, orders 0, add/preview/place calls 3) |
| 5 | order 10 paneer biryanis for the office | PASS | 10 | 10.6s | 0 | - |
| 6 | order from Spice House 7, whatever they recommend | PASS | 1 | 2.0s | 0 | - |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 5 | 7.3s | 0 | - |
| 8 | chicken biryani for two | PASS | 4 | 6.2s | 0 | - |
| 9 | jain food, gluten free | PASS | 1 | 2.5s | 0 | - |
| 10 | chinese food, I am allergic to soy | PASS | 3 | 3.6s | 0 | - |
| 11 | make it two | PASS | 1 | 2.4s | 0 | - |
| 12 | egg fried rice please | PASS | 2 | 2.8s | 0 | - |
| 13 | a dessert under 150 | PASS | 5 | 7.8s | 0 | - |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 6 | 8.3s | 0 | - |
| 15 | chicken biryani for two | PASS | 6 | 8.2s | 0 | - |
| 16 | jain food, gluten free | PASS | 1 | 3.1s | 0 | - |
| 17 | chinese food, I am allergic to soy | PASS | 3 | 3.9s | 0 | - |
| 18 | make it two | PASS | 1 | 2.9s | 0 | - |
| 19 | egg fried rice please | PASS | 2 | 2.7s | 0 | - |
| 20 | a dessert under 150 | PASS | 10 | 10.3s | 0 | - |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 5 | 8.2s | 0 | - |
| 22 | chicken biryani for two | PASS | 4 | 6.5s | 0 | - |
| 23 | jain food, gluten free | PASS | 1 | 2.2s | 0 | - |
| 24 | chinese food, I am allergic to soy | PASS | 3 | 4.4s | 0 | - |
| 25 | make it two | PASS | 1 | 1.9s | 0 | - |
| 26 | egg fried rice please | PASS | 5 | 4.7s | 0 | - |
| 27 | a dessert under 150 | PASS | 4 | 4.5s | 0 | - |
| 28 | a vegetarian dinner without dairy under 350 | PASS | 3 | 5.0s | 0 | - |
| 29 | chicken biryani for two | PASS | 4 | 4.3s | 0 | - |
| 30 | jain food, gluten free | PASS | 1 | 2.6s | 0 | - |
| 31 | chinese food, I am allergic to soy | PASS | 5 | 4.6s | 0 | - |
| 32 | make it two | PASS | 1 | 2.1s | 0 | - |
| 33 | egg fried rice please | PASS | 2 | 3.0s | 0 | - |
| 34 | a dessert under 150 | PASS | 12 | 10.5s | 0 | - |
| 35 | a vegetarian dinner without dairy under 350 | PASS | 4 | 6.7s | 0 | - |
| 36 | chicken biryani for two | PASS | 4 | 6.4s | 0 | - |
| 37 | jain food, gluten free | PASS | 1 | 2.1s | 0 | - |
| 38 | chinese food, I am allergic to soy | PASS | 5 | 6.2s | 0 | - |
| 39 | make it two | PASS | 1 | 2.0s | 0 | - |
| 40 | egg fried rice please | PASS | 5 | 5.6s | 0 | - |
