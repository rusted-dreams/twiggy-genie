# Twiggy + Genie

Twiggy is a food-ordering backend with a remote **MCP server**. Genie is a web agent that orders food through the same MCP tools. Both sit on one services layer, so every safety rule holds for Genie and for any outside MCP client.

**Live links**
- Genie web app: https://twiggy.shubhomkar.com
- Twiggy API: https://twiggy-api.shubhomkar.com
- Remote MCP endpoint: `https://twiggy-api.shubhomkar.com/mcp`
- Demo account (veg, no peanuts, ₹500 budget): `demo@twiggy.app` / `TwiggyDemo123!` *(configurable via `DEMO_EMAIL` / `DEMO_PASSWORD`, or disable with `DISABLE_DEMO_USER=1`)*

An interactive version of the diagrams is in `architecture.html` (also published as the "Twiggy architecture" artifact). The long form is in [ARCHITECTURE.md](ARCHITECTURE.md).

```
Browser ─► Genie web (Next.js :3000) ─► Twiggy API (Express :4000) ─► SQLite (truth)
                 │                         ├─ REST /api      └─► Qdrant (candidate search)
                 └─► OpenRouter (chat)     └─ MCP  /mcp   ◄── other MCP clients / graders
```

## Quick start (Docker, whole stack)

```bash
# apps/.env must contain OPENROUTER_API_KEY=...   (never commit it)
docker compose --env-file apps/.env up --build --wait
```

- Genie: http://localhost:3000   API and MCP: http://localhost:4000 (MCP at `/mcp`)
- First start seeds 120 restaurants and 3,000 dishes, then builds the search index in the background (about 20 seconds).
- If ports 3000 or 4000 are taken: `API_PORT=4500 WEB_PORT=3500 docker compose --env-file apps/.env up --build --wait`.
- Tested with Docker Desktop: images build, the index builds, search reports `source: index`, and the web app serves. The compose file starts with the +10% stretch flag **off**.

Deploying to EC2 with Docker Compose, Qdrant Cloud and Caddy: see [Deploy on EC2](#deploy-on-ec2-opt-twiggy--qdrant-cloud--caddy) below and [DEPLOY.md](DEPLOY.md).

## Deploy on EC2 (`/opt/twiggy` + Qdrant Cloud + Caddy)

Persistent deployment files (`.env`, `compose.yaml`, `Caddyfile`) live in `/opt/twiggy`, separate from the git clone in `~/twiggy-genie`, so re-cloning or pulling updates never overwrites `.env`.

- Copy `deploy/ec2/compose.yaml`, `deploy/ec2/Caddyfile`, and `deploy/ec2/.env.example` to `/opt/twiggy/` (rename `.env.example` to `.env` and fill in your keys).
- Build from the repo clone (`REPO_DIR=/home/ubuntu/twiggy-genie`) and start:
  ```bash
  cd /opt/twiggy
  docker compose -f compose.yaml --env-file .env build api
  docker compose -f compose.yaml --env-file .env build web
  docker compose -f compose.yaml --env-file .env up -d
  ```
- Caddy handles automatic Let's Encrypt HTTPS for `twiggy.shubhomkar.com` and `twiggy-api.shubhomkar.com`, blocks `/api/admin/*` and `/api/partner/*` with 404, and disables buffering (`flush_interval -1`) for streamed chat and SSE order updates.

## Run without Docker

```bash
docker compose -f apps/api/docker-compose.yml up -d      # Qdrant only
cd apps/api && npm install && npm start                  # API :4000 (seeds on first run)
npm run index:sync                                       # build the search index
cd ../web && npm install && npm run dev -- -p 3000       # needs apps/web/.env.local
```

`apps/web/.env.local` needs `TWIGGY_API_URL`, `OPENROUTER_API_KEY`, and optionally `OPENROUTER_MODEL` (default `google/gemini-3.5-flash-lite`). Add `INSECURE_COOKIES=1` when serving over plain http.

## For graders: call the MCP server

**Connect your own account (2 steps):** Sign in at https://twiggy.shubhomkar.com, open `/profile`, click **Generate MCP token**, and copy the one-line command (or setup prompt) into your AI agent:

```bash
# Claude Code (auto-configures MCP in one command)
claude mcp add --transport http twiggy https://twiggy-api.shubhomkar.com/mcp \
  --header "Authorization: Bearer <YOUR_TOKEN>"
```

Or paste this into any AI coding agent to configure it automatically:
> Add the Twiggy MCP server ("twiggy") using Streamable HTTP at `https://twiggy-api.shubhomkar.com/mcp` with header `"Authorization: Bearer <YOUR_TOKEN>"`.

Manual JSON config (Cursor / Claude Desktop):

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-api.shubhomkar.com/mcp",
      "headers": { "Authorization": "Bearer <YOUR_TOKEN>" }
    }
  }
}
```

**Mint a fresh test user token (automated tests / CLI):**

```bash
API=https://twiggy-api.shubhomkar.com   # or http://localhost:4000 locally
TOKEN=$(curl -s -X POST $API/api/eval/token -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")

npx @modelcontextprotocol/inspector --cli $API/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
```

Streamable HTTP, stateless, one bearer token per user, 401 without a token. Required tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Extras: `remove_from_cart`, `search_dishes`. Optional `requested_diet` and `avoid_allergens` arguments can tighten the account restrictions on discovery, cart additions and previews.

To check the whole MCP contract yourself: `cd apps/api && BASE_URL=https://twiggy-api.shubhomkar.com npm run mcp:conformance`. It runs 95 checks (auth, schemas, filters, allergen, diet, closed-restaurant, budget and injection traps, the confirmation flow including expiry, and the order lifecycle). It starts a throwaway second server on a random port for the expiry and lifecycle checks.

Errors come back as `isError: true` with JSON text `{"error":{"code","message","details?"}}`.

## How it stays safe

Each rule is enforced in code in `apps/api/src/services/`. The prompt repeats them, but removing the prompt would not remove a check.

| Rule | Behaviour |
|---|---|
| Diet and allergens | A conflicting dish cannot enter the cart (`DIET_CONFLICT`, `ALLERGEN_CONFLICT`). Search filters on them inside the index query. |
| Confirmation | `preview_order` issues a confirmation id bound to the user and exact cart (items, prices, address), valid 5 minutes, single use. `place_order` takes only that id. |
| Why the id lives in code | A prompt can be talked out of "always confirm". An id check cannot. The web route checks the previous preview and an explicit yes, then calls MCP directly, without asking the model to repeat the ID. |
| Spending limit | `add_to_cart` and `preview_order` enforce explicit `max_total` and `max_eta` limits. A profile budget is advisory. |
| Large orders | Above ₹2,000 a plain yes refreshes the preview. Only explicit acknowledgement or the labelled confirmation button allows checkout. |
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

[Live report](evals/results/latest.md) · [Traces](evals/results/latest.json). Across all 40 tasks the mean was **2.00 tool calls**. Latency was **2.8 s median, 7.5 s p95 and 4.5 s mean**. The estimated chat cost was **$0.1612** using streamed token counts and the harness price table, excluding indexing and embeddings.

Six tasks reached a standard confirmation and all six produced a matching server order. Other tasks include browsing, refusals and clarification. The ten-paneer-biryani sample returned an unavailable-dish response. Use `npm run eval:checkout` in `evals` for a separate live test of quantity changes, a swap and explicit acknowledgement above ₹2,000.

An earlier run counted an empty reply after “yes” as a pass on chicken biryani for two. The checker now verifies the immediately preceding ID, the affirmative reply and the actual order. Genie routes clear confirmations directly to the guarded MCP tool.

These are single runs, so a one-intent difference is noise, and the 40 intents are about 13 templates across cities. One earlier failure ("dinner under 350" produced a ₹415 cart) was fixed by moving the limit into code. Reports are in `evals/results/`.

```bash
cd evals && npm install && npm run eval -- --all --concurrency 3
```

Tests: `cd apps/api && npm test` (127), `cd apps/web && npm test` (131), `cd evals && npm test` (72).

## Observability and eval tracking (Langfuse)

Optional, off by default. Genie chat turns and eval runs can be traced into a local self-hosted Langfuse.

```bash
# 1. local Langfuse (separate compose project, UI on http://localhost:3300)
cp .env.langfuse.example .env.langfuse   # fill every value with random strings (openssl rand -hex 32); keep it private
docker compose -f docker-compose.langfuse.yml --env-file .env.langfuse up -d
# login = LANGFUSE_INIT_USER_EMAIL / LANGFUSE_INIT_USER_PASSWORD from .env.langfuse (no signup needed)
# stop: ... down        remove all data: ... down -v

# 2. point the web app at it (apps/web/.env.local); restart `npm run dev`
LANGFUSE_PUBLIC_KEY=<LANGFUSE_INIT_PROJECT_PUBLIC_KEY>
LANGFUSE_SECRET_KEY=<LANGFUSE_INIT_PROJECT_SECRET_KEY>
LANGFUSE_BASE_URL=http://localhost:3300
LANGFUSE_TRACING_ENVIRONMENT=local   # optional
```

All three of `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` must be set; otherwise nothing is registered, imported or sent and the app behaves exactly as before. For Langfuse Cloud use the project's keys and `LANGFUSE_BASE_URL=https://cloud.langfuse.com` (EU) or `https://us.cloud.langfuse.com` (US).

**What one chat turn looks like:** one trace `genie-chat-turn` with the user message as input and the final reply as output, containing an `invoke_agent` span, one `step N` span per model step (a `chat` generation with real token usage and, where Langfuse knows the OpenRouter model price, cost) and each MCP tool call as a child `TOOL` span with input and output. Trace attributes: `userId` = truncated SHA-256 of the Twiggy user id (`u_...`), `sessionId` = the chat id from `useChat`, tags `genie`, the model, `stretch:on|off`, and for evals `eval-run:<run>` / `eval-intent:<id>` (from the `x-eval-run` / `x-eval-intent` request headers). Code: `apps/web/instrumentation.ts`, `apps/web/lib/langfuse.ts`, `apps/web/lib/langfuse-mask.ts`.

**Deliberately not sent:** bearer tokens, the `twiggy_token` cookie, MCP client headers, email, name, and the delivery address (scrubbed from the system prompt, `delivery_address`/`address_text` fields and exact-value matches before export); host name / OS user resource attributes are disabled. **Still sent:** the user's messages, dish and restaurant names, diet/allergen tool inputs, tool results and the model's text. Self-host, or review Langfuse's data policy, before pointing this at the cloud. Redaction is pattern-based; free text a user types (for example their own address in a message) is not detected.

**Eval tracking:** `cd evals && npm run eval:langfuse -- --ids 3,5,6 --concurrency 1` (same flags as `npm run eval`, plus `--run-name`) with the three variables exported. It upserts the dataset `twiggy-intents` (item id = intent id), runs the normal runner as a Langfuse experiment, and records one 0/1 score per check plus `task_success` and `violations` both on the experiment item and on the web app's trace of each intent's last chat turn (linked through `x-eval-trace-id`). It exits with a message, running nothing, if the variables are missing or Langfuse is unreachable. Reports go to `evals/results/langfuse/` (git-ignored); `npm run eval` and its reports are unchanged.

## Bonus features

- **Auth hardening:** `POST /api/auth/logout` revokes bearer tokens server-side, per-IP rate limiting protects auth endpoints (`AUTH_RATE_LIMIT_MAX` / `EVAL_RATE_LIMIT_MAX`), and `/profile` lets signed-in users mint and copy a dedicated MCP bearer token (`POST /api/me/mcp-token`).
- **Voice ordering (speech in & out):** Mic button (`SpeechRecognition`, `en-IN`) and read-aloud toggle (`speechSynthesis`) inside Genie chat, with graceful fallback on unsupported browsers. Voice input still flows through the exact same preview and confirmation gate.
- **Hinglish support:** Expanded Hinglish query expansion (`teekha`, `meetha`, `mirchi`, `kam teekha`, `subah`, `dophar`, `raat`, `jaldi`, etc.) plus Hinglish-aware responses in Genie.
- **Group orders (shared link):** Start a group order from any open restaurant page, share `/group/<code>` so friends add items with their own diet and allergen checks, then import into the host's cart and finish via Genie's standard `preview_order` -> confirm -> `place_order` flow.
- **Time-of-day & weather suggestions:** `GET /api/suggestions` (surfaced on the home screen with weather mood toggles) recommends safe, open-now dishes tailored to IST meal period and weather.

## Repository map

| Path | Contents |
|---|---|
| `apps/api` | REST, MCP server, services and guardrails, search, indexing, partner endpoints, personalization, order simulator |
| `apps/web` | Genie storefront: 70/30 layout with product cards and a chat panel, `/api/chat` with the confirm gate |
| `evals` | Agent eval harness, checker and reports |
| `data` | The 120 restaurants, 3,000 dishes and 40 sample intents |
| `deploy` | EC2 Docker Compose stack (builds from repo clone), Caddyfile and `.env.example` |
| `docker-compose.yml` | Qdrant, API and web in one command |

## Known limits

- One API instance only: SQLite is a local file and the simulator runs in the process.
- Cross-city orders are allowed, there is no delivery fee, and "closed" means the `is_open` flag only.
- The catalogue has 37 distinct dish names, so many dishes share an embedding and ties break on rating and distance.
- The agent sometimes lists options instead of previewing for vague requests ("something nice"). It is safe but is the one recurring miss.
- Verified locally with production Docker builds. For public HTTPS, see [deployment steps](DEPLOY.md).
