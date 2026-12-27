#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tag=$(git rev-parse --short HEAD)
for service in api web; do
  docker buildx build --platform linux/amd64 --push \
    --label org.opencontainers.image.source=https://github.com/rusted-dreams/twiggy-genie \
    -t "ghcr.io/rusted-dreams/twiggy-$service:$tag" -f "apps/$service/Dockerfile" .
done
echo "TAG=$tag"
