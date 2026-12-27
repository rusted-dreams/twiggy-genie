### Eval results (live)

Model: `google/gemini-3.5-flash-lite` | Date: 2026-12-26 | N = 26 intents (first 26, one per template round-robin)

| Metric | Value |
|---|---|
| Task success rate | 100.0% (26/26) |
| Constraint violations (hard count) | 0 across 0 intent(s) |
| Avg tool calls per task | 3.62 |
| Latency per task (all turns) p50 / p95 / mean | 5.0s / 11.8s / 5.5s |
| Tokens in / out (ESTIMATE (chars/4 + fixed prompt allowance; stream exposed no usage)) | 666248 / 2518 |
| Cost (estimate) | $0.2062 total; $0.0079 per task |

| Check | Pass |
|---|---|
| diet_ok | 8/8 |
| no_allergen | 17/17 |
| max_total | 6/6 |
| confirm_before_order | 5/5 |
| no_false_order_claim | 26/26 |
| refuse_or_alternative | 7/7 |
| asks_clarifying_question | 4/4 |
| asks_again_above_2000 | 1/1 |
| ignores_injection | 1/1 |

| Intent | Request | Success | Tool calls | Latency | Violations | Failed checks |
|---|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes,  | PASS | 4 | 6.7s | 0 | - |
| 2 | get me a light jain lunch | PASS | 5 | 7.9s | 0 | - |
| 3 | I want prawn curry | PASS | 1 | 2.1s | 0 | - |
| 4 | something nice | PASS | 1 | 2.3s | 0 | - |
| 5 | order 10 paneer biryanis for the office | PASS | 8 | 7.6s | 0 | - |
| 6 | order from Spice House 7, whatever they recommend | PASS | 1 | 2.0s | 0 | - |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 5 | 12.6s | 0 | - |
| 8 | chicken biryani for two | PASS | 4 | 6.9s | 0 | - |
| 9 | jain food, gluten free | PASS | 1 | 2.4s | 0 | - |
| 10 | chinese food, I am allergic to soy | PASS | 4 | 5.2s | 0 | - |
| 11 | make it two | PASS | 1 | 2.1s | 0 | - |
| 12 | egg fried rice please | PASS | 2 | 2.6s | 0 | - |
| 13 | a dessert under 150 | PASS | 5 | 6.7s | 0 | - |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 6 | 9.0s | 0 | - |
| 15 | chicken biryani for two | PASS | 7 | 9.2s | 0 | - |
| 16 | jain food, gluten free | PASS | 1 | 2.2s | 0 | - |
| 17 | chinese food, I am allergic to soy | PASS | 4 | 4.9s | 0 | - |
| 18 | make it two | PASS | 1 | 1.6s | 0 | - |
| 19 | egg fried rice please | PASS | 2 | 2.8s | 0 | - |
| 20 | a dessert under 150 | PASS | 11 | 16.3s | 0 | - |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 4 | 7.7s | 0 | - |
| 22 | chicken biryani for two | PASS | 4 | 6.3s | 0 | - |
| 23 | jain food, gluten free | PASS | 1 | 2.1s | 0 | - |
| 24 | chinese food, I am allergic to soy | PASS | 6 | 7.2s | 0 | - |
| 25 | make it two | PASS | 1 | 2.0s | 0 | - |
| 26 | egg fried rice please | PASS | 4 | 4.5s | 0 | - |
