# Genie (Twiggy web agent)

Next.js (App Router) chat UI + `/api/chat` agent route. Vercel AI SDK (`streamText`, OpenRouter provider, `@ai-sdk/mcp` client over Streamable HTTP) using the same MCP tools as any third-party client.

## Run

```bash
cd apps/web
npm install
cp .env.example .env.local      # set OPENROUTER_API_KEY
npm run mock                    # optional: fake backend on :4000 (skip if the real apps/api is running)
npm run dev                     # http://localhost:3000
npm test                        # Vitest: confirm gate unit tests + MCP/gate integration vs the mock
npm run build && npm start
```

Env vars (see `.env.example`):

| Var | Default | Purpose |
|---|---|---|
| `TWIGGY_API_URL` | `http://localhost:4000` | Backend; MCP at `${TWIGGY_API_URL}/mcp`. The only real-vs-mock switch. |
| `OPENROUTER_API_KEY` | none | Required for chat |
| `OPENROUTER_MODEL` | `google/gemini-3.5-flash-lite` | Any OpenRouter model with tool calling |
| `OPENROUTER_BASE_URL` | OpenRouter | Optional override (e.g. a local fake for testing) |
| `INSECURE_COOKIES` | unset | Set to `1` to allow the session cookie over http in `next start` |

## How it works
- Login/signup via Next route handlers; the Twiggy token lives in an httpOnly cookie (`twiggy_token`). The browser never sees it. `/api/me`, `/api/cart`, `/api/orders/:id[/stream]` are thin authenticated proxies.
- `/api/chat` opens an MCP client with the user's bearer token, loads tools, and runs `streamText` (up to 12 steps).
- **Confirm gate (`lib/gate.ts`)**: `place_order` is wrapped. It executes only if (1) the last assistant turn before the latest user message holds a successful `preview_order` with the same `confirmation_id`, and (2) the latest user message is an explicit affirmative (strict whitelist: "yes", "yeah go ahead"; rejects "yes but make it spicy", "not yet") or the UI Confirm button sent `{confirm:{confirmation_id}}`. `acknowledge_high_value` is set by the route only (preview flagged high value or total > Rs 2000, plus an explicit acknowledgement: the "I understand" button or a reply like "yes, I understand the total is above Rs 2000"); any model-supplied value is discarded. Otherwise the tool returns an error (`PREVIEW_NOT_SHOWN`, `USER_CONFIRMATION_REQUIRED`, `STALE_CONFIRMATION`, `HIGH_VALUE_ACK_REQUIRED`). One order per run.
- UI: streamed messages, collapsible tool trace, cart panel refetched after cart-affecting tools, preview card with Confirm/Cancel, order tracker via SSE, profile page (`/profile`).
- Memory: `GET /api/orders` (if present) is summarised into the system prompt.

## Backend contract (real apps/api is the source of truth)
- Tools: `search_restaurants` -> `{restaurants,total_matches,hidden_unsafe_dishes,applied_filters,did_you_mean}`; `get_menu` (every dish has `safe_for_you`/`blocked_reason`, `safe_only` param); `add_to_cart {dish_id, qty?, replace_existing?}` ADDS qty to the line (the prompt spells out how to reach a target quantity and how to swap a dish); `remove_from_cart {dish_id, qty?}` (no qty = remove line); cart tools return the CartOut shape. `preview_order` is FLAT (`confirmation_id, total, items, restaurant, eta_minutes, delivery_address, over_budget, requires_high_value_ack, ...`). `place_order`/`track_order`/`cancel_order` return `{order:{id,status,...}}`.
- Errors: `isError:true` + JSON text `{"error":{"code","message","details?"}}`; `parseToolError` (lib/gate.ts) reads nested first, flat `{code,message}` as fallback. `did_you_mean` suggestions are shown in the tool trace and the prompt tells Genie to ask the user, never auto-pick. Gate denials use the same error shape.
- REST: `GET /api/me` -> `{user}`, `GET /api/cart` -> CartOut (no delivery fee), `GET /api/orders` -> `{orders:[OrderOut]}` (feeds memory), `GET /api/orders/:id/stream` SSE: `snapshot` then `status` `{order_id,status,at,order}`, server closes on DELIVERED/CANCELLED; OrderTracker closes its EventSource on a terminal status so it never reconnect-loops.
- `npm run mock` mirrors all of these shapes (and `npm test` runs the MCP/gate integration against it).

## Verified against the real API
Signup via the real `/api/auth/signup`, search/add_to_cart/"make it two" (add qty 1 -> line qty 2), preview card (flat), gate blocks "not yet" and a same-turn place, allows "yes"/Confirm, order placed, tracker follows real SSE through the Next proxy to DELIVERED, cart panel shows the real cart. The LLM was a scripted fake OpenRouter server (set `OPENROUTER_BASE_URL`); a real model was not exercised.

Notes: the API only recomputes lat/lng when the city changes, so editing the address text alone keeps the old coordinates; the profile city must be one of the seeded cities (the API's validation message is shown).

## Storefront + orb (UI restructure)
- `/` is a Zomato-style storefront (`components/store/*`): header (city chip, search with `/` or Cmd+K, theme, cart badge, user menu), filter pills, sections Top rated / Under Rs 200 / Festive picks / Top rated dishes, built from `GET /api/discover`. `/restaurant/[id]` shows the full menu (grouped: top picks, veg, egg, non-veg, "not available for you"). Pills and search filter client-side over the discover payload (`lib/storefront.ts`, tested).
- Festive rule (`isFestive`): base dish name (variant suffix stripped) contains biryani or a sweet keyword (gulab jamun, rasmalai, chikki, brownie, custard, halwa, kheer, jalebi, ladoo, barfi, payasam, cake), or the restaurant cuisine is Desserts.
- The agent is a floating orb (`GenieDock`) opening a chat window (bottom sheet on mobile). `GenieProvider` (root layout) owns useChat, cart, orders and window state, so conversation survives navigation and a closed window; the orb keeps its state plus an attention dot (amber = awaiting confirmation, accent = unread reply).
- Chat empty state priority (`pickEmptyState`): last non-cancelled order ("Order again") > non-empty cart (Preview and checkout) > discovery seeds (Under Rs 200/300, Festive favourites, Top rated). Skeleton while orders/cart load.
- Card add/stepper use `app/api/cart/*` proxies to the API's `POST /api/cart/items`, `PATCH|DELETE /api/cart/items/:dishId`, `DELETE /api/cart` (same services as MCP, all guardrails apply; errors surface as toasts, `CART_CONFLICT` opens a replace-cart confirm). Ordering still only happens via preview card + Confirm (`lib/gate.ts`); "Review order" just asks the agent to preview.
