# Brief: release workflow (agent-ci)

Release a reviewed commit to the server by hand, natively (no Docker on the server), keeping existing data.

## The server as it really is

- A Docker container: Debian 12, Node 22, user `murtaza`, no sudo, no systemd, no `ps`/`pkill`, only `/home/murtaza` writable. GitHub is reachable from it.
- The service is `~/murtaza-test/murtaza-test.sh` (`start|stop|restart|status`). The app runs from `~/murtaza-test/app/3-build/front-desk`, with env from `~/murtaza-test/app.env`.
- The host nginx forwards `http://54-146-122-43.sslip.io` to Caddy on 8080, and Caddy forwards to the app on `127.0.0.1:3000`.
- No Postgres is reachable from the container yet. The lead will put the database URLs into server-side files. They never go into GitHub.

## You own

`.github/workflows/release.yml` and `3-build/front-desk/deploy/` (add `deploy/release.sh`). Also `scripts/check-ownership.sh`, so `agent/ci` may change `release.yml`. Nothing else.

## Build

1. `.github/workflows/release.yml`:
   - `workflow_dispatch` with input `sha` (default: the head of `main`).
   - `permissions: contents: read, checks: read`.
   - `concurrency: { group: release, cancel-in-progress: false }`.
   - Job `gate`:
     - resolve the full sha;
     - refuse unless it is on `main` (`git merge-base --is-ancestor`);
     - refuse unless the `test` check run on that exact sha concluded `success` (`gh api repos/{repo}/commits/{sha}/check-runs`).
   - Job `deploy` (needs `gate`):
     - write `secrets.RELEASE_SSH_KEY` to a file with mode 600;
     - pin the host with `secrets.RELEASE_KNOWN_HOSTS` (`StrictHostKeyChecking=yes`);
     - stream `git archive <sha>` over SSH to the server, and run `deploy/release.sh <sha>` there;
     - never echo the secrets;
     - finish with a smoke test through `http://54-146-122-43.sslip.io` (request with `x-test-user: staff-a`, expect 200), and fail the job if it does not pass.
2. `deploy/release.sh <sha>`, run on the server, with `set -euo pipefail`. It stops at the first failure.
   - Unpack into `~/murtaza-test/releases/<sha>`.
   - Run `npm ci`, then `npx prisma generate`.
   - Run `npx prisma migrate deploy` with `MIGRATION_DATABASE_URL` from `~/murtaza-test/migrate.env`, loaded without printing it. If the file is missing or the migration fails, stop before switching, so the old release keeps running.
   - Point `~/murtaza-test/app` at the new release with a symlink, keeping the previous target in `~/murtaza-test/previous`. Write the sha to `~/murtaza-test/RELEASE`.
   - Restart with `murtaza-test.sh restart`, then smoke-test `http://127.0.0.1:8080/` locally. If that fails, point the symlink back, restart, and exit non-zero.
   - Never run `db:prepare` or the seed: they wipe data.
   - The app keeps `DATABASE_URL` (the restricted `app_user`) from `app.env`.
3. `deploy/README.md`: add at most 10 lines covering the two secrets the lead must add, the two server-side env files, how to roll back (`previous`), and that migrations are forward-only, so a bad migration needs a fix-forward.

## Done when

- `actionlint` (if available) and `bash -n` pass.
- `release.sh` is proven in a temporary HOME with a fake `npm`/`npx` and `murtaza-test.sh`, covering three runs:
  - a good run switches the symlink;
  - a failing migration does not switch;
  - a failing smoke test rolls back.
- The PR shows `test` and `merge-gate` green.
- The PR body lists what the lead must do: the secrets, the server key, and the env files.
