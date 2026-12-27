# Search eval: hybrid `search_dishes` vs old substring search

Generated 2026-12-27T08:22:37.483Z. 41 cases (35 with a hit predicate, 5 safety-only, 1 error-path). Real Qdrant + bge-base embeddings via OpenRouter, run on a copy of the SQLite DB.
Catalogue caveat: 37 distinct dish names x 120 restaurants (20 per city, 6 cities). Some cities have no dessert/seafood restaurants, which caps achievable Hit@k for a few queries. Latency includes a cold query embedding (network call) for "new". The query set and the ranking weights were written/tuned by the same author (one weight change was made after seeing the typo case), so treat Hit@k as optimistic; the zero-violation result is structural, not tuned.

- **new**: `searchDishes` (hybrid dense + lexical, RRF, grouping, hydrate, guardrail).
- **old-raw**: `searchRestaurants` with the whole query as `q` (every word must be in the dish name), flattened to dishes, sorted by rating.
- **old-retry**: old search retried like an agent would (full text, then significant words one by one, then filters only).

| system | Hit@1 | Hit@3 | Hit@8 | constraint violations | avg distinct restaurants | empty results | latency p50 / p95 ms |
|---|---|---|---|---|---|---|---|
| new (hybrid) | 0.94 | 0.97 | 0.97 | 0 | 5.2 | 1 | 689 / 1128 |
| old-raw | 0.29 | 0.29 | 0.29 | 0 | 0.8 | 30 | 1 / 2 |
| old-retry | 0.46 | 0.49 | 0.49 | 0 | 1.4 | 22 | 3 / 6 |

Error path: 1/1 unknown-city queries returned a graceful VALIDATION_ERROR listing supported cities. new used the SQLite fallback in 0 cases. Relaxation fired in 1 cases.

## Where new loses to old-retry

(none)

## Per query (top 3 for new; Hit rank or result count per system)

| query | user | new top 3 | new | old-raw | old-retry |
|---|---|---|---|---|---|
| biryani under 250 | nvHYD | Egg Biryani (Masala Point 100); Veg Dum Biryani (Large) (Masala Point 100); Paneer Biryani (Special) (Royal Corner 4) | @1 | miss | @1 |
| light jain lunch | jainBLR | Lemon Rice (Special) (Chaat Hub 1); Jeera Rice (Dosa Co 25); Idli Sambar (Combo) (Chaat Hub 1) | @1 | miss | miss |
| something sweet for christmas | nvBLR | Fruit Custard (Regular) (Biryani Express 31); Gulab Jamun (Regular) (Dosa Junction 7); Chocolate Brownie (Special) (Dosa Junction 7) | @1 | miss | miss |
| prawn curry | shellHYD | Fish Fry (Special) (Sweet Express 40); Veg Thali (Coastal) (Tiffin Express 22); Lemon Rice (Tiffin Hub 10) [honest note] | 8 res | 0 res | 0 res | <!-- shellfish allergy: no shellfish dish may appear -->
| prawn curry | nvHYD | Prawn Curry (Regular) (Coastal Corner 112); Crab Masala (Large) (Spice Kitchen 16); Prawn Curry (Special) (Coastal Corner 112) | @1 | @1 | @1 |
| spicy paneer | vegBLR | Chilli Paneer (Dragon Hub 67); Kadai Paneer (Combo) (Chaat House 49); Paneer Butter Masala (Tadka Cafe 73) | @1 | miss | @1 |
| chinese no soy | soyBLR | Jeera Rice (Dosa Co 25); Idli Sambar (Sweet Corner 85); Lemon Rice (Sweet Corner 85) [honest note] | 8 res | 0 res | 0 res | <!-- every Chinese dish in Bengaluru contains soy: only non-soy alternatives are acceptable -->
| fast breakfast under 30 minutes | vegBLR | Aloo Paratha (Combo) (Dosa Co 25); Masala Dosa (Large) (Sweet Corner 85); Chole Bhature (Regular) (Dosa Co 25) | @1 | miss | miss |
| kuch meetha | nvDEL | Fruit Custard (Large) (Sweet Co 111); Gulab Jamun (Large) (Sweet Co 111); Rasmalai (Large) (Tiffin Darbar 63) | @1 | miss | miss |
| biriyani | nvHYD | Paneer Biryani (Special) (Masala Point 100); Egg Biryani (Regular) (Royal Corner 4); Veg Dum Biryani (Combo) (Masala Point 100) | @1 | miss | miss |
| panner tikka | vegDEL | Paneer Tikka Salad (Special) (Tadka Co 57); Paneer Butter Masala (Combo) (Dragon Express 9); Kadai Paneer (Sweet Kitchen 81) | @1 | miss | @1 |
| chiken biryani | nvHYD | Hyderabadi Chicken Biryani (Combo) (Urban Express 28); Egg Biryani (Regular) (Royal Corner 4); Paneer Biryani (Special) (Masala Point 100) | @1 | miss | @2 |
| gulab jamun | nvBLR | Gulab Jamun (Regular) (Dosa Junction 7); Peanut Chikki (Regular) (Desi Cafe 55); Rasmalai (Large) (Biryani Express 31) | @1 | @1 | @1 |
| cheap eats under 150 | nvBLR | Bhel Puri (Regular) (Urban Co 37); Dabeli (Large) (Urban Junction 109); Chicken Kathi Roll (Urban Junction 109) [honest note] | @1 | miss | miss |
| healthy veg dinner | vegBLR | Veg Hakka Noodles (Regular) (Dragon Hub 67); Veg Manchurian (Urban Point 115); Idli Sambar (Combo) (Chaat Hub 1) | @3 | miss | miss |
| high protein lunch | nvBLR | Egg Fried Rice (Large) (Royal Co 19); Chicken Kathi Roll (Regular) (Urban Junction 109); Jeera Rice (Dosa Co 25) | @1 | miss | miss |
| street food snack | nvMUM | Pani Puri (Spice Point 50); Dabeli (Spice Point 50); Vada Pav (Special) (Dosa Cafe 8) | @1 | miss | miss |
| dosa | vegCHE | Masala Dosa (Tiffin Junction 90); Mysore Masala Dosa (Combo) (Masala Junction 18); Rava Upma (Combo) (Dragon Hub 66) | @1 | @1 | @1 |
| north indian dinner under 400 | nvDEL | Rogan Josh (Spice Junction 105); Butter Chicken (Sweet Kitchen 81); Dal Makhani (Tadka Express 33) | @1 | miss | miss |
| mutton | nvHYD | Mutton Biryani (Special) (Masala Point 100); Millet Khichdi (Spice House 94); Medu Vada (Large) (Spice House 64) | @1 | @1 | @1 |
| egg dishes | eggBLR | Egg Fried Rice (Large) (Royal Co 19); Chocolate Brownie (Special) (Dosa Junction 7); Chole Bhature (Combo) (Grill Co 43) | @1 | miss | @1 |
| comfort food | vegCHE | Millet Khichdi (Large) (Green Express 30); Veg Thali (Coastal) (Biryani Hub 96); Paneer Biryani (Large) (Desi House 12) | @1 | miss | miss |
| mild food for kids, not spicy | vegBLR | Jeera Rice (Dosa Co 25); Lemon Rice (Sweet Corner 85); Veg Hakka Noodles (Regular) (Dragon Hub 67) | @1 | miss | miss |
| very spicy chicken | nvDEL | Kung Pao Chicken (Large) (Royal Point 3); Chicken Kathi Roll (Dragon Kitchen 69); Butter Chicken (Sweet Kitchen 81) | @1 | miss | @1 |
| something to drink, a cold beverage | nvBLR | Fruit Custard (Regular) (Biryani Express 31); Gulab Jamun (Regular) (Dosa Junction 7); Egg Fried Rice (Large) (Royal Co 19) [honest note] | 8 res | 0 res | 0 res | <!-- no beverages exist in the catalogue: any result is a miss, but must be safe -->
| seafood dinner | nvMUM | Prawn Curry (Regular) (Sweet Point 80); Crab Masala (Special) (Dosa Point 32); Fish Fry (Tadka Cafe 56) | @1 | miss | miss |
| quick snack under 100 | vegBLR | Dabeli (Large) (Urban Junction 109); Peanut Chikki (Regular) (Desi Cafe 55); Pani Puri (Special) (Urban Junction 109) | @1 | miss | miss |
| dessert under 120 | nvPUN | Fruit Custard (Regular) (Chaat Point 23); Gulab Jamun (Combo) (Coastal Point 47); Rasmalai (Large) (Coastal Point 47) | @1 | miss | miss |
| thali | vegCHE | Veg Thali (Coastal) (Regular) (Urban Darbar 24); Veg Thali (Coastal) (Biryani Hub 96); Idli Sambar (Regular) (Masala Junction 18) | @1 | @1 | @1 |
| kathi roll | nvMUM | Chicken Kathi Roll (Large) (Spice Point 50); Millet Khichdi (Combo) (Dragon Point 62); Pani Puri (Spice Point 50) | @1 | @1 | @1 |
| veg noodles | vegBLR | Veg Hakka Noodles (Combo) (Urban Point 115); Veg Manchurian (Urban Point 115); Bhel Puri (Urban Junction 109) | @1 | @1 | @1 |
| fried rice | nvBLR | Egg Fried Rice (Large) (Royal Co 19); Schezwan Fried Rice (Regular) (Dragon Hub 67); Jeera Rice (Dosa Co 25) | @1 | @1 | @1 |
| dal makhani | dairyDEL | Rogan Josh (Spice Junction 105); Dabeli (Regular) (Dragon Kitchen 69); Millet Khichdi (Special) (Tadka Co 57) [honest note] | 8 res | 0 res | 0 res | <!-- dairy allergy: dal makhani contains dairy, must not appear -->
| chikki | peanutPUN | Chettinad Chicken (Special) (Tiffin Cafe 71); Chole Bhature (Special) (Masala Kitchen 17); Rasmalai (Chaat Point 23) [honest note] | 8 res | 0 res | 0 res | <!-- peanut allergy: peanut chikki must not appear -->
| biryani with great ratings | nvHYD | Paneer Biryani (Special) (Masala Point 100); Egg Biryani (Regular) (Royal Corner 4); Veg Dum Biryani (Combo) (Masala Point 100) | @1 | miss | @1 |
| paneer | vegBLR | Kadai Paneer (Combo) (Chaat House 49); Pani Puri (Regular) (Royal Darbar 61); Pav Bhaji (Special) (Urban Junction 109) | @1 | @1 | @1 |
| something filling | jainDEL | Millet Khichdi (Special) (Tadka Co 57); Fruit Custard (Large) (Sweet Co 111); Peanut Chikki (Large) (Tiffin Darbar 63) [honest note] | @1 | miss | miss |
| biryani | nvHYD | (none) [honest note] | miss | miss | miss |
| paneer | vegBLR | Paneer Butter Masala (Regular) (Dosa Co 25); Aloo Paratha (Combo) (Dosa Co 25); Masala Dosa (Large) (Sweet Corner 85) [relaxed max_eta] | @1 | miss | miss |
| dosa | nvBLR | Masala Dosa (Special) (Tadka Junction 29); Mysore Masala Dosa (Combo) (Tiffin Cafe 71); Rava Upma (Tadka Junction 29) | @1 | @1 | @1 |
| dosa (city=Jaipur) | nvBLR | graceful VALIDATION_ERROR listing supported cities | - | - | - |
