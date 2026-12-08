# Brief CI: run the checks on every pull request, and prepare the public address (agent-ci)

## Setup

- Worktree `../wt-ci`, branch `agent/ci`, database `ft_ci`. The lead has already set them up.
- The app is in `3-build/front-desk/` inside the repo, not at the repo root.
- Read `AGENTS.md`, `scripts/check-ownership.sh`, `scripts/verify.sh`, `scripts/db-prepare.ts`, `docker-compose.yml`, `docker/initdb/01-app-role.sql` and `.env.example`.

## You own

`.github/workflows/ci.yml` (at the repo root), `3-build/front-desk/scripts/check-ownership.sh`, `3-build/front-desk/deploy/`. Nothing else.

## Part 1: tests on every PR

Write `.github/workflows/ci.yml`. It runs on `pull_request` to `main` and on `push` to `main`, so the merged commit gets its own green check. Give it `permissions: contents: read` and nothing more. Job `test`, on `ubuntu-latest`, with `working-directory: 3-build/front-desk`:

1. A `postgres:17` service container on its own port, with a health check.
2. Run `docker/initdb/01-app-role.sql` against it with `psql`, so the restricted `app_user` role exists.
3. Point `DATABASE_URL` and `MIGRATION_DATABASE_URL` at a CI-only database (for example `frontdesk_ci`), set in the workflow, not in a file. These are throwaway local values, not secrets.
4. Node 22, `npm ci` with the npm cache keyed on `3-build/front-desk/package-lock.json`, then `npx prisma generate`, `npm run db:prepare`, `npm run typecheck` and `npm test`.

## Part 2: the merge gate as a blocking check

- `scripts/check-ownership.sh` today knows the four take-home branch names and assumes the app is at the repo root. Update it:
  - The diff paths are relative to the repo root, so each pattern needs the `3-build/front-desk/` prefix (and `.github/` stays at the root).
  - Rules for today's branches, copied exactly from the roles table in `AGENTS.md`: `agent/f1-clarify-alerts`, `agent/b03-seed-zone` and `agent/ci`.
  - Any other branch name fails, with a clear message.
- Add a job `merge-gate` to `ci.yml`. It checks out with `fetch-depth: 0` and runs `3-build/front-desk/scripts/check-ownership.sh "$GITHUB_HEAD_REF" origin/main`. On a push to `main` it skips.
- The lead marks `test` and `merge-gate` as required checks after this PR merges. Keep those two job names.

## Part 3: the public address (prepare only)

- Write `deploy/Caddyfile`. The site address is `{$PUBLIC_HOST}` (for example `203-0-113-10.sslip.io`), reverse-proxied to `127.0.0.1:3000`. Use Caddy's automatic HTTPS, so plain HTTP redirects to HTTPS. Use no other outside service.
- Write `deploy/README.md` in at most 10 lines: how the lead sets `PUBLIC_HOST` once the server IP is posted, and how to validate and reload the config.
- Do not SSH anywhere and do not apply the config. The lead does that at release time.

## Done when

1. A PR shows the `test` and `merge-gate` checks, and both are green on this branch.
2. `check-ownership.sh` passes for each of the three agent branches when it changes only its own paths, and fails when it changes anything else. Show it locally against a scratch branch you delete afterwards.
3. `caddy validate` passes if Caddy is installed. If not, say so in the PR.
4. The PR body lists exactly what the lead must do after merging: the required checks, and setting `PUBLIC_HOST`.
