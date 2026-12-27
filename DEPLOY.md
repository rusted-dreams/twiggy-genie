# Deploying Twiggy

This guide takes Twiggy from a clean checkout to a public URL that the graders can call (`POST /api/eval/token`, then `/mcp`) and that people can use through the Genie web app.

**What was tested:** both Docker images build, run, seed, index and serve search, MCP and chat from a clean volume (tested locally on Docker Desktop, 27 Dec 2026). The platform-specific notes in section 4 describe the generic recipe, and nobody has run them on those hosts yet.

## Single-host Compose release

On a Docker host with a reverse proxy, put `OPENROUTER_API_KEY`, a random `ADMIN_SECRET`, `WEB_ORIGIN=https://your-web-domain` and `INSECURE_COOKIES=0` in the untracked `apps/.env`. Run `docker compose --env-file apps/.env up --build --wait` at the repo root. The default port bindings are loopback only. Point the web HTTPS domain at `127.0.0.1:3000` and the API HTTPS domain at `127.0.0.1:4000`. Preserve Authorization headers and disable proxy buffering for streams. Keep the named volumes on upgrades. Run section 4.5 against the public API before submitting.

## 1. What gets deployed

```
Browser ──► Genie web (Next.js, port 3000) ──► Twiggy API (Express, port 4000) ──► SQLite file on a disk
                    │                                   │      └──► Qdrant (search index)
                    └──► OpenRouter (chat model)        └──► OpenRouter (embeddings, tagging)
 Other MCP clients (graders, Claude Desktop) ───────────► Twiggy API  /mcp
```

| Piece | Runs as | Needs |
|---|---|---|
| API + MCP + order simulator | one Node process (`apps/api/Dockerfile`) | a **persistent disk** for SQLite, public HTTPS |
| Web app | one Node process (`apps/web/Dockerfile`) | the API URL and an OpenRouter key |
| Search index | Qdrant Cloud free cluster (or the Docker container locally) | URL and API key |
| Models | OpenRouter | one API key |

**Run exactly one API instance.** SQLite is a local file, and the order simulator and index scheduler run inside the process. Two instances would split the data and double the timers. Do not enable scale-to-zero or autoscaling for the API.

## 2. Accounts and secrets to prepare

1. **OpenRouter API key.** Used by the web app (chat) and the API (query embeddings, dish tagging).
2. **Qdrant Cloud cluster** (free tier, no card): create a cluster at qdrant.tech/cloud, then copy the cluster URL and an API key. A 1 GB cluster is far larger than this catalogue (3,000 dishes is about 10 MB).
3. **A long random `ADMIN_SECRET`**, for example `openssl rand -hex 32`. It signs the per-restaurant partner keys and protects the admin endpoints. Keep it in your host's secret store. Changing it later invalidates every partner key.

Never commit these. `.dockerignore` keeps every `.env*` file, local databases and build output out of the images.

## 3. Environment variables

### API (`apps/api`)

| Variable | Required | Default | Notes |
|---|---|---|---|
| `OPENROUTER_API_KEY` | yes | none | Without it, search falls back to plain substring matching. |
| `QDRANT_URL` | yes | `http://localhost:6333` | Qdrant Cloud cluster URL. |
| `QDRANT_API_KEY` | yes for Cloud | none | |
| `QDRANT_COLLECTION` | no | `dishes_bge_base_v1` | The name encodes the embedding model. Change both together. |
| `ADMIN_SECRET` | yes | random per start | If unset, partner keys change on every restart. |
| `DB_PATH` | yes | `./twiggy.db` | The Docker image sets `/data/twiggy.db`. Mount the disk at `/data`. |
| `PORT` | no | `4000` | Many hosts inject this. |
| `WEB_ORIGIN` | no | `http://localhost:3000` | Your web app's public URL (comma-separated for several). |
| `SIM_SPEED` | no | `10` | Order simulator speed. `60` makes an order finish in about a minute, which suits demos. |
| `INDEX_SYNC_INTERVAL_MS` | recommended | off | `300000` syncs changed restaurants every 5 min and, on a first start with an empty index, runs a full sync in the background. |
| `EMBEDDING_MODEL` | no | `baai/bge-base-en-v1.5` | |
| `ENRICH_MODEL` | no | `google/gemini-3.5-flash-lite` | Tags dishes at index time. |
| `PERSONALIZATION_STRETCH` | no | **off** | See section 8. Leave unset for the default. |
| `PERSONALIZATION` | no | on | `off` disables all personalization. |
| `CONFIRMATION_TTL_MS` | no | `300000` | How long a preview's confirmation id is valid. |
| `DATA_DIR` | no | `/app/data` in Docker | Where the seed files live. |

### Web (`apps/web`)

| Variable | Required | Default | Notes |
|---|---|---|---|
| `TWIGGY_API_URL` | yes | `http://localhost:4000` | Public or private URL of the API. Read at runtime. |
| `OPENROUTER_API_KEY` | yes | none | |
| `OPENROUTER_MODEL` | no | `google/gemini-3.5-flash-lite` | Any OpenRouter model with tool calling. |
| `INSECURE_COOKIES` | no | unset | Set `1` only when serving over plain `http`. Over HTTPS leave it unset. |

## 4. Step by step

### 4.1 Create the Qdrant cluster
Create the free cluster and keep the URL and API key. Nothing else to do: the collection and its payload indexes are created by the first sync.

### 4.2 Deploy the API

Build the image **from the repository root** (the image includes `./data`):

```bash
docker build -f apps/api/Dockerfile -t twiggy-api .
```

Run it anywhere Docker runs. This exact flow was tested locally:

```bash
docker run -d --name twiggy-api -p 4000:4000 \
  -v twiggy_data:/data \
  -e OPENROUTER_API_KEY=... \
  -e QDRANT_URL=https://<cluster-url>:6333 -e QDRANT_API_KEY=... \
  -e ADMIN_SECRET=... \
  -e WEB_ORIGIN=https://<your-web-url> \
  -e SIM_SPEED=60 -e INDEX_SYNC_INTERVAL_MS=300000 \
  twiggy-api
```

On first start the API seeds 120 restaurants and 3,000 dishes into `/data/twiggy.db`. Restarts reuse that file.

Platform notes (the generic recipe; not run on these hosts):
- **Any host:** use `apps/api/Dockerfile`, set the env vars above, mount a persistent volume at `/data`, expose port 4000 over HTTPS, health check `GET /api/health`, and keep a single instance running at all times.
- **Fly.io:** create a volume and mount it at `/data`; one machine, no auto-stop.
- **Railway:** add a Volume mounted at `/data`.
- **Render:** a web service from the Dockerfile with a Disk mounted at `/data`. Disks need a paid instance, so the free tier will not keep your data.
- A plain VPS with Docker also works, with a reverse proxy providing HTTPS.

### 4.3 Build the search index (once)
If you set `INDEX_SYNC_INTERVAL_MS`, the API does this by itself on the first start when the index is empty. Otherwise run it by hand in the container:

```bash
docker exec -it twiggy-api npm run index:sync
docker exec -it twiggy-api npm run index:status
```

The first full run embeds about 140 distinct dish texts and tags 47 dish names. In the local test it took about 20 seconds and cost a fraction of a cent. `index:status` should show 3,000 catalogue dishes, 3,000 index points and "in sync". Later runs skip unchanged dishes.

### 4.4 Deploy the web app

```bash
docker build -f apps/web/Dockerfile -t twiggy-web .
docker run -d --name twiggy-web -p 3000:3000 \
  -e TWIGGY_API_URL=https://<your-api-url> \
  -e OPENROUTER_API_KEY=... \
  twiggy-web
```

Hosts that inject `PORT` work as is: the container starts `next start -p ${PORT:-3000}`. Add `-e INSECURE_COOKIES=1` only when testing over plain `http`.

You can also deploy `apps/web` to Vercel (root directory `apps/web`, same env vars). Two cautions: the chat route asks for up to 120 seconds (`maxDuration = 120`) and the order tracker holds an SSE stream open, so check your plan's function time limits. Running the web app as a normal Node process on the same host as the API avoids this.

### 4.5 Smoke test the public deployment

```bash
API=https://<your-api-url>
curl -s $API/api/health                                    # {"ok":true}

# Test token, as the graders will get one
TOKEN=$(curl -s -X POST $API/api/eval/token -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")

# MCP over HTTP with a real client
npx @modelcontextprotocol/inspector --cli $API/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list

# Search should say source "index", not "fallback"
curl -s -H "Authorization: Bearer $TOKEN" "$API/api/search/dishes?query=something%20sweet" | python3 -c "import sys,json;print(json.load(sys.stdin)['source'])"

curl -s -o /dev/null -w "%{http_code}\n" -X POST $API/mcp -H 'Content-Type: application/json' -d '{}'   # 401 without a token
```

Then open the web URL, sign up, ask for "a dessert under 150", add a dish, confirm the preview and watch the tracker.

Put the API URL, the `/mcp` path and the `POST /api/eval/token` example in the README so the graders have everything in one place.

## 5. Optional: run the agent eval against the deployment

From `evals/`: `EVAL_API_URL=https://<api> EVAL_WEB_URL=https://<web> EVAL_COOKIE_NAME=twiggy_token npm run eval -- --all --concurrency 3`. It spends real OpenRouter credit (about $0.15 for all 40 intents).

## 6. Restaurant partner keys

```bash
docker exec -it twiggy-api npm run restaurant:key -- R001
```

Use the printed key as the `X-Restaurant-Key` header on `/api/partner/restaurants/R001/...`. It only works for that restaurant. The admin endpoints take `Authorization: Bearer <ADMIN_SECRET>`.

## 7. Operations

- **Backups:** the database is `/data/twiggy.db` plus its `-wal` and `-shm` files. Copy all three, or snapshot the volume.
- **Resetting data:** stop the API, delete the three files, start again. It re-seeds, and users, carts and orders are gone. The index is not touched: run `index:sync` if the catalogue changed.
- **Changing the embedding model:** use a new `QDRANT_COLLECTION` name, then run a full sync. Never mix models in one collection.
- **Restarts:** the simulator resumes from the database. Open SSE connections reconnect.
- **Image sizes:** the API image is about 550 MB and the web image about 1.6 GB (it keeps build dependencies). Fine for a hackathon.

## 8. Feature flag: the +10% stretch picks

Labelled "a little above your usual" picks are **off by default**. With the flag off, personalization only ranks dishes inside the user's usual price range. Nothing above it is promoted or labelled.

| Action | How |
|---|---|
| Default | Leave `PERSONALIZATION_STRETCH` unset (or `off`). |
| Turn on for everyone at startup | `PERSONALIZATION_STRETCH=on` |
| Flip live, no restart | `curl -X PUT $API/api/admin/flags/stretch_picks -H "Authorization: Bearer $ADMIN_SECRET" -H 'Content-Type: application/json' -d '{"enabled":true}'` |
| Read the current value | `curl -H "Authorization: Bearer $ADMIN_SECRET" $API/api/admin/flags` |

A runtime value set through the admin endpoint overrides the environment variable and survives restarts, because it is stored in the database. A fresh deployment has no such row, so it starts off. A stated price limit is a hard limit whatever the flag says.

## 9. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Search results say `source: fallback` | The API cannot reach Qdrant or has no `OPENROUTER_API_KEY`. Check both, then `npm run index:status`. |
| Index is empty after deploy | `INDEX_SYNC_INTERVAL_MS` was unset. Run `npm run index:sync` in the container. |
| Web login seems to work but you are logged out on the next page | Serving over `http` without `INSECURE_COOKIES=1`, or the API URL points somewhere else. |
| Chat shows an error right away | `OPENROUTER_API_KEY` missing in the **web** container, or the model name is not available on OpenRouter. |
| Data disappears after each deploy | No persistent volume at `/data`. |
| `/mcp` returns 401 | Missing or wrong bearer token. Get one from `POST /api/eval/token`. |
| Partner keys stopped working | `ADMIN_SECRET` changed or was unset (it then regenerates on every start). |
| Qdrant calls fail after a quiet period | One third-party source says free clusters may pause after inactivity. That is not confirmed. Check the cluster in the Qdrant dashboard before a demo. |

## 10. Langfuse (optional tracing)

Tracing of `/api/chat` is controlled only by `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` and `LANGFUSE_BASE_URL` on the **web** service (all three or nothing; optional `LANGFUSE_TRACING_ENVIRONMENT`). Locally: `docker compose -f docker-compose.langfuse.yml --env-file .env.langfuse up -d` and `LANGFUSE_BASE_URL=http://localhost:3300`. On Langfuse Cloud use the project keys with `LANGFUSE_BASE_URL=https://cloud.langfuse.com` (EU) or `https://us.cloud.langfuse.com` (US). Traces include user messages, dish names, diet/allergen tool inputs and model text (tokens, cookies, email, name and delivery address are scrubbed); self-host or review the data policy first. The root `docker-compose.yml` does not pass these variables to the web container, add them to its `environment:` to trace the Docker deployment (the self-hosted URL must then be reachable from the container, not `localhost`). Not verified: Langfuse Cloud and the Docker/Vercel-style serverless path (flush uses Next.js `after()`; only `next dev` was exercised end to end).
