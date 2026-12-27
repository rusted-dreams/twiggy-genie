# Build from the REPO ROOT:  docker build -f apps/web/Dockerfile -t twiggy-web .
FROM node:22-bookworm-slim
WORKDIR /app/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web ./
RUN npm run build
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
# TWIGGY_API_URL and OPENROUTER_API_KEY are read at runtime. Many hosts set PORT for you.
CMD ["sh", "-c", "npx next start -p ${PORT:-3000}"]
