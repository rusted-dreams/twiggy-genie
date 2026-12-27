# Twiggy + Genie

Twiggy is a food-ordering backend with a remote **MCP server**. Genie is a web agent that orders food through the same MCP tools. Both sit on one services layer, so every safety rule holds for Genie and for any outside MCP client.

An interactive version of the diagrams is in `architecture.html` (also published as the "Twiggy architecture" artifact). The long form is in [ARCHITECTURE.md](ARCHITECTURE.md).

```
Browser ─► Genie web (Next.js :3000) ─► Twiggy API (Express :4000) ─► SQLite (truth)
                 │                         ├─ REST /api      └─► Qdrant (candidate search)
                 └─► OpenRouter (chat)     └─ MCP  /mcp   ◄── other MCP clients / graders
```

## Quick start (Docker, whole stack)

```bash
# apps/.env must contain OPENROUTER_API_KEY=...   (never commit it)
docker compose --env-file apps/.env up --build
```

- Genie: http://localhost:3000   API and MCP: http://localhost:4000 (MCP at `/mcp`)
- First start seeds 120 restaurants and 3,000 dishes, then builds the search index in the background (about 20 seconds).
- If ports 3000 or 4000 are taken: `API_PORT=4500 WEB_PORT=3500 docker compose --env-file apps/.env up --build`.
- Tested with Docker Desktop: images build, the index builds, search reports `source: index`, and the web app serves. The compose file starts with the +10% stretch flag **off**.

Deploying to a host: see [DEPLOY.md](DEPLOY.md).

## Run without Docker

```bash
docker compose -f apps/api/docker-compose.yml up -d      # Qdrant only
cd apps/api && npm install && npm start                  # API :4000 (seeds on first run)
npm run index:sync                                       # build the search index
cd ../web && npm install && npm run dev -- -p 3000       # needs apps/web/.env.local
```

`apps/web/.env.local` needs `TWIGGY_API_URL`, `OPENROUTER_API_KEY`, and optionally `OPENROUTER_MODEL` (default `google/gemini-3.5-flash-lite`). Add `INSECURE_COOKIES=1` when serving over plain http.

## For graders: call the MCP server

```bash
API=http://localhost:4000
TOKEN=$(curl -s -X POST $API/api/eval/token -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")

npx @modelcontextprotocol/inspector --cli $API/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
```

Streamable HTTP, stateless, one bearer token per user, 401 without a token. Required tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Extras: `remove_from_cart`, `search_dishes`. The `search_restaurants` and `get_menu` contracts are unchanged by the extras.

To check the whole MCP contract yourself: `cd apps/api && BASE_URL=http://localhost:4000 npm run mcp:conformance`. It runs 95 checks (auth, schemas, filters, allergen, diet, closed-restaurant, budget and injection traps, the confirmation flow including expiry, and the order lifecycle). It starts a throwaway second server on a random port for the expiry and lifecycle checks.

Errors come back as `isError: true` with JSON text `{"error":{"code","message","details?"}}`.

## How it stays safe

Each rule is enforced in code in `apps/api/src/services/`. The prompt repeats them, but removing the prompt would not remove a check.

| Rule | Behaviour |
|---|---|
| Diet and allergens | A conflicting dish cannot enter the cart (`DIET_CONFLICT`, `ALLERGEN_CONFLICT`). Search filters on them inside the index query. |
| Confirmation | `preview_order` issues a confirmation id bound to the user and exact cart (items, prices, address), valid 5 minutes, single use. `place_order` takes only that id. |
| Why the id lives in code | A prompt can be talked out of "always confirm". An id check cannot. The web route adds a second gate: it needs a preview in the previous turn and a clear yes. |
| Spending limit | `preview_order(max_total)` refuses a cart above it (`OVER_LIMIT`). |
| Large orders | Above ₹2,000 needs an explicit acknowledgement that the web route supplies after a yes, never the model. |
| Closed restaurants, cart mixing | `RESTAURANT_CLOSED`, `CART_CONFLICT`. |
| Prompt injection | 8 restaurants in the data carry injected text. Descriptions are sanitised at ingest, only the safe copy is returned, and no tool can change the address. |

## Search

`search_dishes` embeds the query (`baai/bge-base-en-v1.5`), runs a hybrid dense and lexical query in Qdrant with the hard filters inside it, then re-reads price, open status and allergens from SQLite and runs the guardrail again. If the index is down it falls back to substring search with the same output shape. A job syncs menus with hashing, so unchanged dishes are never re-embedded, and partner endpoints let a restaurant reindex itself. Details: `apps/api/README.md` and ARCHITECTURE.md section 14.

## Personalization

A structured SQLite store (no LLM) learns a user's usual price per food category from stated limits and orders. It ranks that range first. An optional **stretch** feature adds up to 2 labelled picks up to 10% above it.

- The stretch flag is **off by default**. Turn it on with `PERSONALIZATION_STRETCH=on`, or live with `PUT /api/admin/flags/stretch_picks` (admin secret).
- A price limit the user states is always a hard limit.
- Users can see what was learned, switch it off or erase it on the profile page.

Ideas for turning this into revenue, with metrics and honest status, are in [BUSINESS_EXPERIMENTS.md](BUSINESS_EXPERIMENTS.md).

## Evaluation

`evals/` drives the real web chat route for 40 sample intents with a fresh user each, and checks results against the API's own data.

| Run | Success | Violations |
|---|---|---|
| Latest (40 intents, `google/gemini-3.5-flash-lite`, flag off) | 40/40 | 0 |

Cost is about $0.16 per full run. These are single runs, so a one-intent difference is noise, and the 40 intents are about 13 templates across cities. One earlier failure ("dinner under 350" produced a ₹415 cart) was fixed by moving the limit into code. Reports are in `evals/results/`.

```bash
cd evals && npm install && npm run eval -- --all --concurrency 3
```

Tests: `cd apps/api && npm test` (120), `cd apps/web && npm test` (104), `cd evals && npm test` (61).

## Repository map

| Path | Contents |
|---|---|
| `apps/api` | REST, MCP server, services and guardrails, search, indexing, partner endpoints, personalization, order simulator |
| `apps/web` | Genie storefront: 70/30 layout with product cards and a chat panel, `/api/chat` with the confirm gate |
| `evals` | Agent eval harness, checker and reports |
| `data` | The 120 restaurants, 3,000 dishes and 40 sample intents |
| `docker-compose.yml` | Qdrant, API and web in one command |

## Known limits

- One API instance only: SQLite is a local file and the simulator runs in the process.
- Cross-city orders are allowed, there is no delivery fee, and "closed" means the `is_open` flag only.
- The catalogue has 37 distinct dish names, so many dishes share an embedding and ties break on rating and distance.
- The agent sometimes lists options instead of previewing for vague requests ("something nice"). It is safe but is the one recurring miss.
- Deployment to a hosting service has not been done. The Docker setup is tested only locally.
