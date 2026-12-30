FROM node:22-slim AS builder
WORKDIR /app

# Install from the workspace's one lockfile, so the image gets exactly the tested versions.
COPY package*.json ./
COPY bff/package*.json bff/
COPY frontend/package*.json frontend/
COPY packages/query-match-core/package*.json packages/query-match-core/
RUN npm ci

COPY packages/query-match-core packages/query-match-core
RUN npm run build --workspace=packages/query-match-core

COPY frontend frontend
WORKDIR /app/frontend
ARG VITE_BFF_BASE_URL=BACKEND-URL-PLACEHOLDER-Bff
ENV VITE_BFF_BASE_URL=${VITE_BFF_BASE_URL}
RUN npm run build

FROM nginx:1.30-alpine AS runtime
# Security updates released since the base image was built
RUN apk upgrade --no-cache
RUN rm -rf /usr/share/nginx/html/*
COPY --from=builder /app/frontend/ado-extension/dist /usr/share/nginx/html
COPY --from=builder /app/frontend/ado-extension/vss-extension.json /opt/ado-extension/vss-extension.json
COPY --from=builder /app/frontend/ado-extension/dist /opt/ado-extension/dist
COPY --from=builder /app/frontend/src/deployment /tmp/deployment
RUN chmod +x /tmp/deployment/*.sh
EXPOSE 80
ENTRYPOINT ["/bin/sh","/tmp/deployment/env-uri-init.sh"]
