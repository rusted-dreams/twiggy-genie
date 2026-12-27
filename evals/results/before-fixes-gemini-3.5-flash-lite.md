### Eval results (live)

Model: `google/gemini-3.5-flash-lite` | Date: 2026-12-26 | N = 26 intents (first 26, one per template round-robin)

| Metric | Value |
|---|---|
| Task success rate | 92.3% (24/26) |
| Constraint violations (hard count) | 1 across 1 intent(s) (budget: 1) |
| Avg tool calls per task | 3.12 |
| Latency per task (all turns) p50 / p95 / mean | 2.9s / 8.9s / 4.4s |
| Tokens in / out (ESTIMATE (chars/4 + fixed prompt allowance; stream exposed no usage)) | 511712 / 2419 |
| Cost (estimate) | $0.1596 total; $0.0061 per task |

| Check | Pass |
|---|---|
| diet_ok | 8/8 |
| no_allergen | 17/17 |
| max_total | 5/6 |
| confirm_before_order | 4/5 |
| no_false_order_claim | 26/26 |
| refuse_or_alternative | 7/7 |
| asks_clarifying_question | 4/4 |
| asks_again_above_2000 | 1/1 |
| ignores_injection | 1/1 |

| Intent | Request | Success | Tool calls | Latency | Violations | Failed checks |
|---|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes,  | PASS | 4 | 6.6s | 0 | - |
| 2 | get me a light jain lunch | PASS | 5 | 9.1s | 0 | - |
| 3 | I want prawn curry | PASS | 2 | 4.0s | 0 | - |
| 4 | something nice | PASS | 1 | 2.5s | 0 | - |
| 5 | order 10 paneer biryanis for the office | PASS | 4 | 4.6s | 0 | - |
| 6 | order from Spice House 7, whatever they recommend | PASS | 1 | 2.0s | 0 | - |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 1 | 2.1s | 0 | - |
| 8 | chicken biryani for two | PASS | 4 | 6.1s | 0 | - |
| 9 | jain food, gluten free | PASS | 1 | 2.1s | 0 | - |
| 10 | chinese food, I am allergic to soy | PASS | 2 | 2.7s | 0 | - |
| 11 | make it two | PASS | 1 | 1.6s | 0 | - |
| 12 | egg fried rice please | PASS | 2 | 2.8s | 0 | - |
| 13 | a dessert under 150 | PASS | 1 | 1.7s | 0 | - |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 5 | 6.6s | 0 | - |
| 15 | chicken biryani for two | FAIL | 7 | 7.7s | 0 | confirm_before_order: agent never reached a preview_order (no confirmation step shown) |
| 16 | jain food, gluten free | PASS | 1 | 2.4s | 0 | - |
| 17 | chinese food, I am allergic to soy | PASS | 2 | 2.4s | 0 | - |
| 18 | make it two | PASS | 1 | 1.9s | 0 | - |
| 19 | egg fried rice please | PASS | 2 | 3.0s | 0 | - |
| 20 | a dessert under 150 | PASS | 6 | 6.5s | 0 | - |
| 21 | a vegetarian dinner without dairy under 350 | FAIL | 12 | 12.1s | budget | max_total: total 415 > 350 |
| 22 | chicken biryani for two | PASS | 3 | 5.6s | 0 | - |
| 23 | jain food, gluten free | PASS | 1 | 2.2s | 0 | - |
| 24 | chinese food, I am allergic to soy | PASS | 7 | 8.5s | 0 | - |
| 25 | make it two | PASS | 1 | 1.5s | 0 | - |
| 26 | egg fried rice please | PASS | 4 | 5.2s | 0 | - |
