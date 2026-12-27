# Twiggy API (commerce backend + MCP server)

One Node/Express process serving REST (`/api/*`) and a remote MCP server (`/mcp`, Streamable HTTP, stateless). SQLite (`better-sqlite3`) file DB seeded from `../../data`. All business rules live in `src/services/`; REST routes and MCP tools are thin adapters, so no caller can bypass the guardrails.

## Run

```bash
cd apps/api
npm install
npm run seed      # idempotent: 120 restaurants, 3000 dishes (also runs automatically on first start if the DB is empty)
npm start         # http://localhost:4000   (npm run dev for watch mode)
npm test          # vitest (120+ tests)
npm run mcp:check # drives a running server with the official MCP client
```

| Env | Default | Meaning |
|---|---|---|
| `PORT` | `4000` | HTTP port |
| `DB_PATH` | `./twiggy.db` | SQLite file |
| `DATA_DIR` | `../../data` (repo `data/`) | seed files |
| `WEB_ORIGIN` | `http://localhost:3000` | CORS origin(s), comma separated |
| `SIM_SPEED` | `10` | order simulator speed multiplier (`1` = real time; the PLACED to DELIVERED timeline equals the order ETA / SIM_SPEED) |
| `CONFIRMATION_TTL_MS` | `300000` | preview confirmation lifetime |

## Get a test token (MCP bearer)

```bash
curl -s -X POST localhost:4000/api/eval/token -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"tw_...","user":{...}}   (a fresh user with that profile; diet: veg|jain|eggetarian|nonveg)
```

Use it as `Authorization: Bearer tw_...` against `http://localhost:4000/mcp`. Real users: `POST /api/auth/signup` / `login` return `{token,user}`; that session token works on `/mcp` too (`POST /api/me/mcp-token` mints a dedicated one).

MCP Inspector CLI example:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:4000/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/call --tool-name get_menu --tool-arg restaurant_id=R001
```

## MCP tools (`POST /mcp`, Zod input and output schemas)

| Tool | Purpose |
|---|---|
| `search_restaurants` | filters `city, cuisine, veg, max_price, min_rating, max_eta, q, restaurant_name, spice_min, spice_max, include_closed, limit, dishes_per_restaurant`. Unsafe dishes hidden. |
| `get_menu` | `restaurant_id`; every dish has `safe_for_you` + `blocked_reason` |
| `add_to_cart` | `dish_id, qty?, replace_existing?`; `ALLERGEN_CONFLICT`, `DIET_CONFLICT`, `RESTAURANT_CLOSED`, `CART_CONFLICT` |
| `remove_from_cart` | extra tool for swaps: `dish_id, qty?` |
| `view_cart` | lines, total, ETA, budget flags, warnings |
| `preview_order` | validates guardrails, returns `confirmation_id` (5 min, single use, bound to user + cart + address hash), `requires_high_value_ack` when total > 2000 |
| `place_order` | `confirmation_id, acknowledge_high_value?`. No address or price arguments. |
| `track_order` | `order_id?` (latest if omitted) |
| `cancel_order` | `order_id`; only PLACED / ACCEPTED |

Errors: `isError: true` with JSON text content `{"error":{"code","message","details?"}}` (no `structuredContent`, because MCP clients validate it against the output schema). Codes: `ALLERGEN_CONFLICT, DIET_CONFLICT, RESTAURANT_CLOSED, CART_CONFLICT, CART_EMPTY, ADDRESS_MISSING, CONFIRMATION_NOT_FOUND` (missing or someone else's), `CONFIRMATION_EXPIRED, CONFIRMATION_USED, CART_CHANGED, HIGH_VALUE_ACK_REQUIRED, CANCEL_NOT_ALLOWED, ORDER_NOT_FOUND, DISH_NOT_FOUND, RESTAURANT_NOT_FOUND, VALIDATION_ERROR`. Missing/invalid bearer on `/mcp` gives HTTP 401.

## REST (bearer auth unless noted; errors are `{error:{code,message,details?}}`)

- `POST /api/auth/signup` `{email,password,name?,address_text?,lat?,lng?,city?,diet?,allergens?,budget?}`, `POST /api/auth/login` -> `{token,user}`, `POST /api/auth/logout` (revokes bearer token)
- `POST /api/eval/token` (no auth) `{diet,allergens,city,budget}` -> `{token,user}`
- `GET|PUT /api/me` (name, address_text, lat, lng, city, diet, allergens, budget), `GET /api/me/preferences`, `POST /api/me/mcp-token`
- `GET /api/cart`, `POST /api/cart/items` `{dish_id,qty?,replace_existing?}`, `PATCH /api/cart/items/:dishId` `{qty}` (absolute; 0 removes), `DELETE /api/cart/items/:dishId`, `DELETE /api/cart` (thin wrappers over the cart services: same guardrails as the MCP tools; none of them can place an order)
- `GET /api/discover` (read-only storefront payload: city restaurants with min ETA + every dish with `safe_for_you`/`blocked_reason`)
- `GET /api/suggestions` (`?weather=rainy|hot|cold|pleasant&hour=0..23&limit=6`; safe time-of-day/weather picks)
- `POST /api/group-orders`, `GET /api/group-orders/:code`, `POST /api/group-orders/:code/items`, `DELETE /api/group-orders/:code/items/:itemId`, `POST /api/group-orders/:code/import` (shared-link group ordering; host imports into cart and completes `preview_order` -> confirm -> `place_order`)
- `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`
- `GET /api/orders/:id/stream` SSE: `event: snapshot` then `event: status` `{order_id,status,at,order}`; closes on DELIVERED/CANCELLED. Also accepts `?token=` because `EventSource` cannot set headers.
- `GET /api/restaurants` (same filters as `search_restaurants`, as query params; auth optional), `GET /api/restaurants/:id/menu`

## Rules at a glance

- Diet: `veg` = veg only; `eggetarian` = veg + egg; `jain` = `jain_friendly` only; `nonveg` = all. Allergen: blocked if dish allergens intersect the user's.
- ETA = max prep of items + haversine(restaurant, user lat/lng) at 20 km/h + 3 min handoff, rounded up. Cross-city lookups use the restaurant city's centroid.
- Restaurant `is_open` flag decides closed (checked at add, preview and place). `open_hours` is informational.
- Restaurant descriptions are sanitized at ingest (`description_raw` kept in DB only, `description_safe` + `injection_flagged` exposed as `description`); heuristic sentence filter, not id based (flags exactly the 8 injected rows in the dataset).
- The confirmation hash covers restaurant, dish ids, quantities, prices and the delivery address; changing any of them invalidates the id.
- Simulator: 1 s tick; ACCEPTED at 8%, PREPARING 20%, OUT_FOR_DELIVERY 60%, DELIVERED 100% of ETA/SIM_SPEED. Every transition is an `order_events` row and an in-memory bus event.

## Catalogue indexing

SQLite is the source of truth. Qdrant holds one vector per dish (`dishes_bge_base_v1`, 768-d, `baai/bge-base-en-v1.5` via OpenRouter) purely as a **retrieval aid**: search returns dish ids, and prices, availability and ids used for ordering are always re-read from SQLite.

```
SQLite dishes/restaurants --(sync)--> text_hash / payload_hash per dish (dish_index_state)
   text_hash    = sha256(document text + embedding model + ENRICH_VERSION)   -> changed => re-embed + upsert
   payload_hash = sha256(canonical payload JSON)                             -> changed => payload-only update, no embedding
   neither changed => skipped;  dish gone from SQLite => deleted from Qdrant
```

Hash rules: the embedded text is `base name, cuisine, diet, spice wording, Jain flag, enrichment tags/description`. Price, rating, open status, prep time and allergens are **not** in the text, so a price change or opening/closing a restaurant never costs an embedding. Renaming a dish (or changing its diet, spice, Jain flag or cuisine) re-embeds exactly that dish. Identical texts share one embedding (content-addressed `embedding_cache`). State is saved only after Qdrant acknowledges a batch, and syncs are single-flight per scope.

Commands (run from `apps/api`):

| Command | What it does |
|---|---|
| `npm run index:sync [-- --restaurant R001 --force --dry-run]` | reconcile SQLite -> Qdrant (all restaurants by default) |
| `npm run index:status` | catalogue/state/Qdrant counts and the last sync run |
| `npm run restaurant:key -- R001` | print the partner key for a restaurant (needs `ADMIN_SECRET`) |

Env vars: `OPENROUTER_API_KEY`, `QDRANT_URL`, `QDRANT_API_KEY`, `QDRANT_COLLECTION`, `EMBEDDING_MODEL`, `ENRICH_MODEL`, `ADMIN_SECRET`, `INDEX_SYNC_INTERVAL_MS` (see `.env.example`).

### Scheduler

`INDEX_SYNC_INTERVAL_MS` > 0 (dev default 300000) starts an incremental loop: each tick syncs only restaurants whose `updated_at` is newer than their `restaurant_index_state.synced_at`. Ticks never overlap, errors are logged and never thrown, and it stops on SIGINT/SIGTERM. On first start with an empty index (and Qdrant reachable) it runs a background full sync without delaying startup. It is off under test.

### Partner API

Auth: `ADMIN_SECRET` (if unset a random one is generated per process, so keys change on restart; the value is never logged). A restaurant key is `HMAC-SHA256(ADMIN_SECRET, restaurant_id)` in hex, sent as `X-Restaurant-Key`; it only works for its own restaurant. `Authorization: Bearer <ADMIN_SECRET>` works for every restaurant and the `/api/admin` routes. Session, MCP and eval user tokens are rejected (403). Errors use `{error:{code,message}}`: 401 missing/invalid credentials, 403 other restaurant's key or user token, 404 unknown restaurant, 400 validation, 503 `INDEX_UNAVAILABLE`.

```bash
KEY=$(npm run -s restaurant:key -- R001); H="X-Restaurant-Key: $KEY"; B=http://localhost:4000/api/partner/restaurants/R001

# reindex one restaurant (add ?force=true to re-embed everything)
curl -X POST -H "$H" "$B/reindex"

# upsert / create / remove dishes (and optionally open/close) in one transaction, then reindex (?async=true = fire and forget)
curl -X PUT -H "$H" -H 'Content-Type: application/json' "$B/menu" -d '{
  "dishes": [
    {"id":"D0001","name":"Masala Dosa","price":130,"veg_type":"veg","jain_friendly":false,"spice_level":2,"allergens":["gluten"],"prep_minutes":12},
    {"name":"Filter Coffee","price":60,"veg_type":"veg","jain_friendly":true,"spice_level":1,"allergens":["dairy"],"prep_minutes":4}
  ],
  "remove": ["D0003"], "is_open": true }'
# -> {"applied":{"created":1,"updated":1,"removed":1},"created_ids":["D3001"],"reindex":{"scanned":..,"embedded":1,"payload_updated":1,"deleted":1,...}}

# single-dish edit (price only => payload update, 0 embeds)
curl -X PATCH -H "$H" -H 'Content-Type: application/json' "$B/dishes/D0001" -d '{"price":140}'

# open / close (closing blocks add_to_cart and place_order immediately)
curl -X POST -H "$H" -H 'Content-Type: application/json' "$B/open" -d '{"is_open":false}'

# SQLite vs index counts, last sync run, last indexed_at
curl -H "$H" "$B/index-status"

# admin
A="Authorization: Bearer $ADMIN_SECRET"
curl -H "$A" http://localhost:4000/api/admin/index/status
curl -X POST -H "$A" "http://localhost:4000/api/admin/index/sync?force=false"
```

Validation: `price` positive integer, `spice_level` 1..5, `allergens` a subset of `dairy, gluten, soy, peanut, tree_nut, egg, shellfish`, names 1..80 chars, run through the free-text sanitiser (text that looks like instructions to an assistant is rejected). New dishes get the next free id (`D3001`...); ids that belong to another restaurant are rejected (403). Removing a dish that sits in someone's cart is allowed: that cart shows a warning, and `preview_order`/`place_order` fail with `DISH_NOT_FOUND` until the line is removed. If the index is down the edit is still saved and the response carries `reindex: {status:"failed"}`; the scheduler or the next reindex catches up.

## Personalization

Per-user, per-food-category price habits in plain SQLite (no LLM, no extra calls). Code: `src/personalization/` (`category.ts`, `record.ts`, `profile.ts`, `apply.ts`, `stats.ts`).

- **Learning** happens server-side in the service layer, so MCP clients, REST and the agent are all covered. Observations per category (e.g. `dosa`, `biryani`): a price limit stated in a search (`stated_limit`, weight 1.0), a dish ordered (`ordered`, 1.0), a dish added to the cart (`added`, 0.4). Logging is wrapped in try/catch and can never fail a request. Users who switched personalization off are not logged.
- **Band**: `preferred_max` = weighted 75th percentile of a category's prices, weights decayed with a 30-day half-life, computed on read, needs >= 3 observations.
- **Rule** (`search_dishes` only): with NO `max_price` in the request (argument or a limit written in `query`) and a learned band, dishes in the usual range get a soft boost and up to 2 `stretch` picks are appended (only when the `stretch_picks` flag is on, see below): price in `(preferred_max, preferred_max * 1.10]`, rating >= 4.2 and at least the median of the candidates, and a lexical match when a query is given. Never padded. Candidates in the stretch band that are not strong are left out rather than shown unlabelled.
- **A stated limit is a hard limit**: no boost, no stretch, no relaxation changes, byte-for-byte today's behaviour. Diet, allergens, open status, city and the confirmation code are untouched; stretch picks come out of the same hydrate/guardrail pass.
- **Fresh users, opted-out users and `PERSONALIZATION=off`** get exactly the plain result.
- **Output (additive)**: each dish has `stretch: boolean` and optional `stretch_note` ("a little above your usual (about Rs 120)"); the result has `personalized: { applied, category?, preferred_max?, observations? }`.

REST (bearer = user token): `GET /api/me/personalization` (bands, counts, last searches, enabled flag), `PATCH /api/me/personalization {"enabled": bool}`, `DELETE /api/me/personalization` (forget everything learned for this user). Admin (bearer `ADMIN_SECRET`): `GET /api/admin/personalization/stats` (users with history, stretch shown / added / ordered and rates). Tables: `user_prefs`, `price_observations`, `search_events`, `stretch_impressions` (see `src/db/schema.sql`).

**Feature flag `stretch_picks`** (default OFF). Resolution order: runtime row in SQLite table `feature_flags(key PK, enabled, updated_at)`, else env `PERSONALIZATION_STRETCH=on|off`, else OFF (so unset = off; set `on` to enable). ON = the stretch behaviour described in the Rule above. OFF = range only: the soft in-range boost from learned preferences stays, but NO stretch picks are added and nothing is flagged `stretch`; dishes above the usual range are not labelled or promoted and simply rank normally (the learned range is only a soft signal, so they are not filtered out; an explicit stated limit is still a hard limit, unchanged). Fresh and opted-out users are unaffected either way. State is exposed as `personalized.stretch_enabled` (search_dishes output) and `stretch_enabled` (`GET /api/me/personalization`). Change it live (admin bearer `ADMIN_SECRET`, same helper as the partner API): `GET /api/admin/flags`, `PUT /api/admin/flags/stretch_picks {"enabled": false}`.

Eval (no LLM, live servers): `cd evals && npm run eval:personalization`. The stretch ON vs OFF checks flip the flag through the admin API, so pass the API's admin secret as `EVAL_ADMIN_SECRET` (they are skipped with a message when unset; the original flag value is restored at the end).
