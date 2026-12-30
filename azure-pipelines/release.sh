#!/usr/bin/env bash
# From .github/workflows/release.yml. SERVICE_IMAGES=true also publishes the bff and frontend images,
# which GitHub never published.
set -euo pipefail
# Azure passes booleans as True/False. Only an explicit false publishes anything.
DRY_RUN="$(echo "${DRY_RUN:-true}" | tr '[:upper:]' '[:lower:]')"
[ "$DRY_RUN" = "false" ] || DRY_RUN=true
export DRY_RUN
. "$(dirname "$0")/publish-image.sh"
version="$(bash "$(dirname "$0")/bump-version.sh")"
publish_image ado-hierarchy-viewer-vsix-builder "$version" frontend/src/deployment/dockerfile.vsix-builder . \
  --build-arg "VERSION=$version" --build-arg "APP_COMMIT=$(git rev-parse --short HEAD)"
if [ "$(echo "${SERVICE_IMAGES:-false}" | tr '[:upper:]' '[:lower:]')" = "true" ]; then
  publish_image ado-hierarchy-viewer-bff "$version" deploy/docker/bff.Dockerfile .
  publish_image ado-hierarchy-viewer-frontend "$version" deploy/docker/frontend.Dockerfile .
fi
