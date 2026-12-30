# ADO Hierarchy Viewer

Live, interactive replacement for the PowerShell ADO backlog hierarchy report. Connects to Azure DevOps Server in real time to visualize work item link hierarchies with progress tracking and effort rollups.

## Architecture

Three deployment modes from one codebase:

| Mode | Description |
|---|---|
| ADO Extension | Embedded hub in Azure DevOps (SDK auth) |
| Standalone Web | Hosted separately, PAT login |
| Containerized | Docker/Kubernetes with nginx + Express BFF |

### Stack

- **Frontend:** React 19, Vite 7, MUI v7, Zustand, react-virtuoso, TypeScript strict
- **BFF:** Express 4, TypeScript, Zod, pino, lru-cache
- **Extension SDK:** azure-devops-extension-sdk v4 (RequireJS)

## Prerequisites

- Node.js 22+
- Docker (for containers)
- tfx-cli (for extension packaging): `npm install -g tfx-cli`

## Layout

| Path | Contents |
|---|---|
| `frontend/` | the UI and the extension manifest (`ado-extension/`), VSIX scripts (`src/deployment/`) |
| `bff/` | backend-for-frontend used by the containerized mode |
| `packages/query-match-core/` | shared query matching logic |
| `deploy/` | Dockerfiles, Compose file, Helm chart |

## Local Development

Docker is only needed for the container modes; both dev servers run natively.

### Setup
```bash
cd ado-hierarchy-viewer
npm install        # installs all workspace deps
```

### Run frontend dev server (port 5174)
```bash
cd frontend
npm run dev
```

### Run BFF dev server (port 8080)
```bash
cd bff
npm run dev
```

### Run with Docker Compose (recommended)
```bash
cd deploy/compose
docker-compose up -d
# Frontend: http://localhost:4080
# BFF API:  http://localhost:8080
```

## Build

```bash
# Frontend (produces ado-extension/dist/)
cd frontend && npm run build

# BFF (produces bff/dist/)
cd bff && npm run build
```

## Tests

```bash
cd frontend && npm test      # Vitest
cd bff && npm test           # Jest, with coverage thresholds
```

## Create the VSIX

Both routes run the same script and give the same package.

**Without Docker** (Node 22; Windows included):

```bash
npm ci
BFF_URL=https://<bff> npm run vsix -- --version 1.2.3
```

**With Docker:**

```bash
docker build -f frontend/src/deployment/dockerfile.vsix-builder -t ado-hierarchy-viewer-vsix-builder .
docker run --rm -e BFF_URL=https://<bff> -e VERSION=1.2.3 -v "$PWD/out:/out" ado-hierarchy-viewer-vsix-builder
```

**From Azure DevOps Server:** run `azure-pipelines-vsix.yml` by hand and download the `vsix` artifact.

Set `BFF_URL` to the backend the extension calls. Run these from the repo root; the package is in `frontend/ado-extension/out/` or `out/`. Without a version, a date based one is used (`YYYY.MMDD.HHMM`, UTC). An update must have a **higher** version than the installed extension, so if the installed one is date based, stay with dates. In PowerShell, set the setting first with `$env:NAME = "value"`. `vsix-build-info.txt`, next to the package, records what went into it.


## Kubernetes Deployment

```bash
# Dev
helm upgrade --install ado-hierarchy-viewer \
  deploy/helm/ado-hierarchy-viewer \
  -n ado-hierarchy-viewer --create-namespace \
  -f deploy/helm/ado-hierarchy-viewer/values-dev.yaml \
  --set bff.image.tag=<build-id> \
  --set frontend.image.tag=<build-id>

# Prod
helm upgrade --install ado-hierarchy-viewer \
  deploy/helm/ado-hierarchy-viewer \
  -n ado-hierarchy-viewer \
  -f deploy/helm/ado-hierarchy-viewer/values-prod.yaml \
  --set bff.image.tag=<build-id> \
  --set frontend.image.tag=<build-id> \
  --set bff.secret.bffApiKey=<key>
```

## Configuration

### BFF environment variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | 8080 | Listen port |
| `CORS_ALLOWED_ORIGINS` | (all) | Comma-separated origins |
| `ADO_ALLOWED_ORG_URLS` | (none: every request is refused) | **Required.** Azure DevOps collections the backend may call, comma-separated. A company certificate authority is added with `NODE_EXTRA_CA_CERTS`. |
| `ADO_API_VERSION` | 7.1 | ADO REST API version (fallback: 5.1, none) |
| `ADO_REQUEST_TIMEOUT_MS` | 30000 | ADO call timeout |
| `CACHE_TTL_MS` | 30000 | Short-TTL in-memory cache, kept separately for each caller |
| `BFF_API_KEY` | (none) | Optional >=16-char API key for `X-Api-Key` header |
| `LOG_LEVEL` | info | pino log level |

### Frontend (nginx runtime)

`BFF_URL` environment variable is injected as `window.APP_CONFIG.BFF_URL` at container start by `env-uri-init.sh`.

## Security Notes

- PAT/bearer tokens are forwarded per-request via `X-Ado-PAT` header; never stored server-side
- On-prem ADO Server with a company certificate authority: mount its PEM file in the BFF and set `NODE_EXTRA_CA_CERTS` to it. Certificates are always verified.
- Cached data is kept per caller (the key includes a hash of the token); cached values contain no credentials
- Optional `BFF_API_KEY` (>=16 chars) with constant-time comparison protects the BFF in containerized mode

## CI/CD

GitHub Actions (`.github/workflows/`):

- `ci.yml`: on pull requests, builds, lints and tests the frontend and BFF, and packages the VSIX as a dry run.
- `release.yml`: on merge to `main`, bumps the version from the commit messages and pushes `elisradevops/ado-hierarchy-viewer-vsix-builder` to Docker Hub. That image packages the VSIX on demand; CI does not produce the production VSIX. The BFF and frontend images are not published by this workflow.

After the move to Azure DevOps Server, the pipeline there must do the same and push to the JFrog Docker repository with an exact version tag. `azure-pipelines.yml` at the root is an early scaffold (registry placeholder, build-id tags) that was never the real release path: replace it rather than run it.

## Known constraints

- ADO Server 2022.1 caps the query folder `$depth` at 2. Deeper folders are fetched recursively; raising `$depth` breaks every query fetch.
- Work item type colours are taken from the type icon.
