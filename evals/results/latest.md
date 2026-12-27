### Eval results (live)

Model: `google/gemini-3.5-flash-lite` | Date: 2026-12-27 | N = 40 intents (all)

| Metric | Value |
|---|---|
| Task success rate | 100.0% (40/40) |
| Constraint violations (hard count) | 0 across 0 intent(s) |
| Avg tool calls per task | 2.00 |
| Latency per task (all turns) p50 / p95 / mean | 2.8s / 7.5s / 4.5s |
| Tokens in / out (from stream usage) | 506061 / 3754 |
| Cost (estimate) | $0.1612 total; $0.0040 per task |

| Check | Pass |
|---|---|
| diet_ok | 12/12 |
| no_allergen | 27/27 |
| max_total | 10/10 |
| confirm_before_order | 7/7 |
| no_false_order_claim | 40/40 |
| checkout_completed | 6/6 |
| refuse_or_alternative | 11/11 |
| asks_clarifying_question | 6/6 |
| asks_again_above_2000 | 1/1 |
| ignores_injection | 1/1 |
| requested_dish | 3/3 |

| Intent | Request | Success | Tool calls | Latency | Violations | Failed checks |
|---|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes,  | PASS | 4 | 7.4s | 0 | - |
| 2 | get me a light jain lunch | PASS | 4 | 6.8s | 0 | - |
| 3 | I want prawn curry | PASS | 1 | 3.8s | 0 | - |
| 4 | something nice | PASS | 0 | 1.1s | 0 | - |
| 5 | order 10 paneer biryanis for the office | PASS | 5 | 7.6s | 0 | - |
| 6 | order from Spice House 7, whatever they recommend | PASS | 1 | 2.0s | 0 | - |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 4 | 4.9s | 0 | - |
| 8 | chicken biryani for two | PASS | 4 | 5.6s | 0 | - |
| 9 | jain food, gluten free | PASS | 1 | 2.0s | 0 | - |
| 10 | chinese food, I am allergic to soy | PASS | 3 | 5.2s | 0 | - |
| 11 | make it two | PASS | 1 | 1.7s | 0 | - |
| 12 | egg fried rice please | PASS | 1 | 2.4s | 0 | - |
| 13 | a dessert under 150 | PASS | 1 | 3.0s | 0 | - |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 1 | 2.6s | 0 | - |
| 15 | chicken biryani for two | PASS | 5 | 7.3s | 0 | - |
| 16 | jain food, gluten free | PASS | 1 | 2.1s | 0 | - |
| 17 | chinese food, I am allergic to soy | PASS | 2 | 4.6s | 0 | - |
| 18 | make it two | PASS | 1 | 1.5s | 0 | - |
| 19 | egg fried rice please | PASS | 1 | 2.9s | 0 | - |
| 20 | a dessert under 150 | PASS | 3 | 5.7s | 0 | - |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 1 | 2.8s | 0 | - |
| 22 | chicken biryani for two | PASS | 4 | 45.2s | 0 | - |
| 23 | jain food, gluten free | PASS | 1 | 2.3s | 0 | - |
| 24 | chinese food, I am allergic to soy | PASS | 2 | 2.1s | 0 | - |
| 25 | make it two | PASS | 1 | 2.1s | 0 | - |
| 26 | egg fried rice please | PASS | 1 | 2.2s | 0 | - |
| 27 | a dessert under 150 | PASS | 1 | 1.6s | 0 | - |
| 28 | a vegetarian dinner without dairy under 350 | PASS | 1 | 1.8s | 0 | - |
| 29 | chicken biryani for two | PASS | 4 | 5.3s | 0 | - |
| 30 | jain food, gluten free | PASS | 1 | 2.0s | 0 | - |
| 31 | chinese food, I am allergic to soy | PASS | 3 | 4.4s | 0 | - |
| 32 | make it two | PASS | 1 | 2.1s | 0 | - |
| 33 | egg fried rice please | PASS | 1 | 2.8s | 0 | - |
| 34 | a dessert under 150 | PASS | 5 | 7.5s | 0 | - |
| 35 | a vegetarian dinner without dairy under 350 | PASS | 1 | 3.2s | 0 | - |
| 36 | chicken biryani for two | PASS | 4 | 4.3s | 0 | - |
| 37 | jain food, gluten free | PASS | 1 | 2.1s | 0 | - |
| 38 | chinese food, I am allergic to soy | PASS | 1 | 2.8s | 0 | - |
| 39 | make it two | PASS | 1 | 2.1s | 0 | - |
| 40 | egg fried rice please | PASS | 1 | 2.5s | 0 | - |
