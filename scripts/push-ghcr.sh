#!/usr/bin/env bash
set -euo pipefail

# Build and push Twiggy Docker images to GitHub Container Registry (GHCR).
# Usage:
#   GH_USER=rusted-dreams ./scripts/push-ghcr.sh
#   GH_USER=rusted-dreams TAG=v1 ./scripts/push-ghcr.sh
#   GH_USER=rusted-dreams ONLY=api ./scripts/push-ghcr.sh
#   GH_USER=rusted-dreams GH_TOKEN=ghp_xxx ./scripts/push-ghcr.sh

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

GH_USER="${GH_USER:-${1:-}}"
if [[ -z "$GH_USER" ]]; then
  echo "Usage: GH_USER=<github-username> [TAG=latest] [ONLY=both|api|web] [GH_TOKEN=<pat>] $0" >&2
  exit 1
fi

# GHCR requires lowercase repository names
GH_USER="$(printf '%s' "$GH_USER" | tr '[:upper:]' '[:lower:]')"
TAG="${TAG:-latest}"
ONLY="${ONLY:-both}"
PLATFORM="${PLATFORM:-linux/amd64}"
SHA="$(git rev-parse --short HEAD 2>/dev/null || echo "")"

if [[ -n "${GH_TOKEN:-}" ]]; then
  echo "Logging into ghcr.io as ${GH_USER}..."
  printf '%s' "$GH_TOKEN" | docker login ghcr.io -u "$GH_USER" --password-stdin
fi

push_image() {
  local name="$1"
  local dockerfile="$2"
  local image="ghcr.io/${GH_USER}/${name}"

  echo ""
  echo "=== Building ${image}:${TAG} (${PLATFORM}) ==="
  local tag_args=(-t "${image}:${TAG}")
  if [[ -n "$SHA" && "$TAG" != "$SHA" ]]; then
    tag_args+=(-t "${image}:${SHA}")
  fi

  docker build --platform "$PLATFORM" -f "$dockerfile" "${tag_args[@]}" .

  echo "=== Pushing ${image}:${TAG} ==="
  docker push "${image}:${TAG}"
  if [[ -n "$SHA" && "$TAG" != "$SHA" ]]; then
    echo "=== Pushing ${image}:${SHA} ==="
    docker push "${image}:${SHA}"
  fi
}

case "$ONLY" in
  both)
    push_image "twiggy-api" "apps/api/Dockerfile"
    push_image "twiggy-web" "apps/web/Dockerfile"
    ;;
  api)
    push_image "twiggy-api" "apps/api/Dockerfile"
    ;;
  web)
    push_image "twiggy-web" "apps/web/Dockerfile"
    ;;
  *)
    echo "Invalid ONLY='${ONLY}'. Use: both, api, or web." >&2
    exit 1
    ;;
esac

echo ""
echo "Done! Published images:"
if [[ "$ONLY" == "both" || "$ONLY" == "api" ]]; then
  echo "  ghcr.io/${GH_USER}/twiggy-api:${TAG}"
fi
if [[ "$ONLY" == "both" || "$ONLY" == "web" ]]; then
  echo "  ghcr.io/${GH_USER}/twiggy-web:${TAG}"
fi
