# Hierarchy Viewer: handoff

For whoever continues the work, including GitHub Copilot. As of 2026-12-30.

## What it is

A live view of Azure DevOps work item hierarchies with progress and effort rollups. It runs as an extension hub, a standalone web app, or containers with a small backend. See `README.md`.

## Layout

- `frontend/`: React, Vite, MUI. The extension manifest is in `frontend/ado-extension/`.
- `bff/`: Express backend.
- `packages/query-match-core/`: shared query matching.
- `deploy/`: Dockerfiles, compose and Helm chart.

## State

- Version 0.6.3. Work branch: `security/token-identity`.
- The release publishes only the VSIX builder image. Check which mode is actually deployed before changing the release.
- Azure DevOps Server 2022.1 limits query `$depth` to 2; deeper folders are expanded one by one. Do not raise `$depth`.

## Rules for working on this code

- The owner decides scope, product rules and releases. Build a stated rule exactly as stated; ask one clear question only when blocked.
- Before editing: read the code, name the smallest change that does the job, say how you will verify it, and wait for approval.
- Stay in scope: no unrelated cleanup, renames or refactors. Report other problems with a severity and an effort; don't fix them.
- Fix root causes. Write tests first for behaviour changes, and run every package's tests before asking to commit.
- After a bulk or scripted edit, compare the test names before and after.
- Every Git change (commit, push, branch, merge, tag) needs the owner's approval. Commit messages: `#<Workitem ID> - <Title>`; never invent an ID. No AI attribution.
- Branch names and commit words set the version bump: `feature/...` or "feat" is minor, "major" or "BREAKING CHANGE" is major, anything else is patch.
- Check layout changes in a browser at 1280 and 1440 px.
- Never put secrets or internal host names in code, logs or documents.
- Report only what you verified.

## First steps after the import

1. Merge the work branch named under State into `main`, if there is one.
2. Follow the pipeline section of `.github/copilot-instructions.md`. The pipeline files are drafts that have never run on a TFS server.
3. Release with a dry run before any real release. Deployment changes are planned and approved separately.

## Prompt for Copilot

Open this repository, then paste into Copilot Chat in Agent mode:

> Read `docs/COPILOT-HANDOFF.md`, `.github/copilot-instructions.md`, `README.md` and any `CLAUDE.md`. Do not edit anything yet.
> 1. Summarise what this repository does and how its parts fit together.
> 2. Run the build and every test suite and report the results.
> 3. Read our existing pipelines and deployment files, and list what is missing before the draft pipelines here can run.
> 4. Review the code against our deployment for security concerns before the first upgrade.
> Then propose the next step and wait for my approval.
