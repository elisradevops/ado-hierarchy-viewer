FROM node:22-slim AS build
WORKDIR /app

# Install from the workspace's one lockfile, so the image gets exactly the tested versions.
COPY package*.json ./
COPY bff/package*.json bff/
COPY frontend/package*.json frontend/
COPY packages/query-match-core/package*.json packages/query-match-core/
RUN npm ci

COPY packages/query-match-core packages/query-match-core
RUN npm run build --workspace=packages/query-match-core

COPY bff bff
WORKDIR /app/bff
RUN npm run build

FROM node:22-slim AS runtime
# Security updates released since the base image was built
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
COPY bff/package*.json bff/
COPY frontend/package*.json frontend/
COPY packages/query-match-core/package*.json packages/query-match-core/
RUN npm ci --omit=dev --workspace=bff
# npm is only needed while building, and the copy in the base image carries known vulnerabilities
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=build /app/packages/query-match-core/dist packages/query-match-core/dist
WORKDIR /app/bff
COPY --from=build /app/bff/dist ./dist
EXPOSE 8080
USER node
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:8080/api/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node","dist/server.js"]
