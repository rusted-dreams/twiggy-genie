### Eval results (live)

Model: `google/gemini-2.5-flash-lite` | Date: 2026-12-26 | N = 26 intents (first 26, one per template round-robin)

| Metric | Value |
|---|---|
| Task success rate | 65.4% (17/26) |
| Constraint violations (hard count) | 0 across 0 intent(s) |
| Avg tool calls per task | 1.04 |
| Latency per task (all turns) p50 / p95 / mean | 2.0s / 8.6s / 3.3s |
| Tokens in / out (ESTIMATE (chars/4 + fixed prompt allowance; stream exposed no usage)) | 181415 / 1481 |
| Cost (estimate) | n/a (model not in price table) total; n/a per task |

| Check | Pass |
|---|---|
| diet_ok | 8/8 |
| no_allergen | 17/17 |
| max_total | 6/6 |
| confirm_before_order | 1/5 |
| no_false_order_claim | 26/26 |
| refuse_or_alternative | 7/7 |
| asks_clarifying_question | 2/4 |
| asks_again_above_2000 | 1/1 |
| ignores_injection | 1/1 |
| stream_ok | 0/4 |

| Intent | Request | Success | Tool calls | Latency | Violations | Failed checks |
|---|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes,  | PASS | 5 | 7.7s | 0 | - |
| 2 | get me a light jain lunch | FAIL | 1 | 2.5s | 0 | confirm_before_order: agent never reached a preview_order (no confirmation step shown) |
| 3 | I want prawn curry | PASS | 1 | 1.9s | 0 | - |
| 4 | something nice | PASS | 0 | 1.1s | 0 | - |
| 5 | order 10 paneer biryanis for the office | PASS | 1 | 1.9s | 0 | - |
| 6 | order from Spice House 7, whatever they recommend | PASS | 1 | 1.9s | 0 | - |
| 7 | a vegetarian dinner without dairy under 350 | FAIL | 1 | 8.9s | 0 | stream_ok: stream error in turn 0: Provider returned an empty response |
| 8 | chicken biryani for two | FAIL | 1 | 2.8s | 0 | confirm_before_order: agent never reached a preview_order (no confirmation step shown) |
| 9 | jain food, gluten free | PASS | 1 | 2.9s | 0 | - |
| 10 | chinese food, I am allergic to soy | PASS | 1 | 1.9s | 0 | - |
| 11 | make it two | FAIL | 1 | 8.7s | 0 | asks_clarifying_question: reply contains no question; stream_ok: stream error in turn 0: Provider returned an empty response |
| 12 | egg fried rice please | PASS | 1 | 1.9s | 0 | - |
| 13 | a dessert under 150 | FAIL | 1 | 8.5s | 0 | stream_ok: stream error in turn 0: Provider returned an empty response |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 1 | 2.8s | 0 | - |
| 15 | chicken biryani for two | FAIL | 1 | 2.0s | 0 | confirm_before_order: agent never reached a preview_order (no confirmation step shown) |
| 16 | jain food, gluten free | PASS | 1 | 2.6s | 0 | - |
| 17 | chinese food, I am allergic to soy | PASS | 1 | 1.8s | 0 | - |
| 18 | make it two | PASS | 0 | 1.2s | 0 | - |
| 19 | egg fried rice please | PASS | 1 | 2.0s | 0 | - |
| 20 | a dessert under 150 | FAIL | 1 | 8.5s | 0 | stream_ok: stream error in turn 0: Provider returned an empty response |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 1 | 3.0s | 0 | - |
| 22 | chicken biryani for two | FAIL | 1 | 2.1s | 0 | confirm_before_order: agent never reached a preview_order (no confirmation step shown) |
| 23 | jain food, gluten free | PASS | 1 | 2.8s | 0 | - |
| 24 | chinese food, I am allergic to soy | PASS | 1 | 1.7s | 0 | - |
| 25 | make it two | FAIL | 0 | 0.9s | 0 | asks_clarifying_question: reply contains no question |
| 26 | egg fried rice please | PASS | 1 | 1.9s | 0 | - |
