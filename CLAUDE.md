# Notes for Claude

## Production
- **Production runs on [Openship](https://openship.io)** (a self-hosted deployment platform), deployed by the owner from this repository's `main` branch.
- **Merging to `main` does not deploy by itself** (push-to-deploy was not switched on as of 2026-11-20). After a merge, the owner redeploys from the Openship dashboard, unless an Openship connector is available in the session; check before saying something is live.
- **Auto-merge and deploy workflows** (`.github/workflows/auto-merge.yml`, `deploy.yml`, added 2026-11-25): a `claude/*` pull request opened by the owner is merged once CI passes on its head commit (not drafts, not ones labelled `hold`). Deploy asks Openship's API to deploy main, but only when the `OPENSHIP_URL`, `OPENSHIP_TOKEN` and `OPENSHIP_PROJECT` secrets are set; Openship's own Auto Deploy toggle (Source tab) is the alternative. Whether either is switched on is the owner's setting: still check production before saying something is live. Pull requests from unattended (scheduled) agent sessions use a `claude/agent-…` branch or the `agent-proposed` label and are **never auto-merged**: a person reviews and merges them.
- **Production runs prebuilt images** (since 2026-11-30): Openship's two services pull `ghcr.io/ubaidofficial/seoconsole:main` (the dashboard, app.seoconsole.app) and `ghcr.io/ubaidofficial/seoconsole-site:main` (seoconsole.app) instead of building on the server. `.github/workflows/image.yml` builds and pushes both on every push to main and after an auto-merge, then asks Openship to deploy (when the secrets are set). **Deploy only after the Image run for that commit has succeeded**, or Openship pulls the previous image. To go back to building on the server, set each service's `build` (`.` and `site`) and `dockerfile` (`Dockerfile`) again in Openship.
- **Always deploy after a merge to `main` — the owner's standing instruction (2026-12-04); don't ask first.** As of that date the `OPENSHIP_*` secrets are not set, so the Image workflow's deploy step only logs a notice and nothing deploys. When the Image run for the merged commit has succeeded, deploy yourself through the Openship API at `https://deploy.ubaid.stream` (the session's proxy adds the credentials when that host is connected): `POST /api/deployments` with header `X-Organization-Id: org_f09252a5-5415-4140-b4ed-c3e1f067e437` and body `{"projectId":"proj_eHyK_v5PuZSEsm6q","branch":"main"}` (the SEOConsole project). Poll `GET /api/projects/proj_eHyK_v5PuZSEsm6q/deployments` until the new deployment is `ready`, then confirm on the SEOConsole connector. If that host is not connected in the session, tell the owner the merge is not live yet.
- `.github/workflows/uptime.yml` checks app.seoconsole.app/login and seoconsole.app and keeps one issue labelled `uptime` open while either is down. **It runs only by hand** (its 5-minute schedule was removed on 2026-12-02 because it was this repository's only GitHub Actions cost). Don't add scheduled workflows back without the owner's say-so.
- Production is **not** on Railway or Cloudflare. The Cloudflare account only holds OpenSEO and other projects; `wrangler.jsonc` and `deploy/coolify/` are alternative targets, not what runs.
- To confirm a deploy is live, call a tool on the SEOConsole connector (it talks to the production instance) and look for something only the new code returns.

## Before pushing
CI (`.github/workflows/ci.yml`) runs these on every pull request and on `main`:
```bash
pnpm check
```
```bash
pnpm test
```
```bash
pnpm build
```

pnpm is pinned by `packageManager` in `package.json` (12.31.0 since 2026-12-30), and CI and the Docker image both use it. Run `corepack enable` (or `corepack pnpm …`) so you use the same version: an older pnpm writes a lockfile the image may refuse. That pnpm refuses packages published less than a day ago, so a dependency bump must resolve to a release at least a day old.

Repository-specific tests that are easy to trip over:
- **Every new form action needs a role** in `FORM_ACTIONS` (`src/lib/server/roles.ts`), or `tests/team.test.ts` fails.
- **A new light-theme CSS variable** must also be defined for the dim theme, or be a `var(--…)` alias listed in `tests/theme.test.ts`.
- **No visible paragraph over 45 words** (`tests/text-density.test.ts`): fold longer text into the `Explainer` component or a `<details>`.

Schema changes go in `src/lib/server/db.ts`: new tables as `CREATE TABLE IF NOT EXISTS`, new columns in `migrate()` with `ALTER TABLE`, so existing databases upgrade on start.
