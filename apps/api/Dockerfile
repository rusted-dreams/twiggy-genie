# Build from the REPO ROOT so the dataset in ./data is included:
#   docker build -f apps/api/Dockerfile -t twiggy-api .

# Stage 1: install dependencies. better-sqlite3 may compile from source, which needs a C++ toolchain.
FROM node:22-bookworm-slim AS deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/apps/api
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci

# Stage 2: runtime image without the toolchain.
FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=deps /app/apps/api/node_modules ./apps/api/node_modules
COPY apps/api ./apps/api
COPY data ./data
ENV NODE_ENV=production \
    PORT=4000 \
    DATA_DIR=/app/data \
    DB_PATH=/data/twiggy.db
WORKDIR /app/apps/api
EXPOSE 4000
# SQLite lives on the mounted volume at /data. The API seeds an empty database on first start.
CMD ["node_modules/.bin/tsx", "src/index.ts"]
