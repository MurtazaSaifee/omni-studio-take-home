# Public address: nginx → Caddy → app

`http(s)://54-146-122-43.sslip.io` → host nginx (not ours; it holds the HTTPS certificate) → port 8080 in the container → Caddy (`Caddyfile`, HTTP only) → app on `127.0.0.1:3000`. HTTPS from Caddy itself would need nginx to forward 443 to the container.

There is no systemd or sudo in the container, so `murtaza-test.sh` stands in for the `murtaza-test` service. Caddy is `~/.local/bin/caddy` (override with `CADDY_BIN`; npm with `NPM_BIN`).

1. One-time folders: `mkdir -p ~/murtaza-test/caddy ~/murtaza-test/run ~/murtaza-test/logs`.
2. Copy the files: `scp deploy/Caddyfile <server>:murtaza-test/caddy/Caddyfile` and `scp deploy/murtaza-test.sh <server>:murtaza-test/`, then `chmod +x ~/murtaza-test/murtaza-test.sh`.
3. App (optional): check out the repo at `~/murtaza-test/app`, so the app is at `~/murtaza-test/app/3-build/front-desk`. Put its env as `KEY=value` lines in `~/murtaza-test/app.env` (never printed or committed).
4. Validate: `~/.local/bin/caddy validate --config ~/murtaza-test/caddy/Caddyfile --adapter caddyfile`.
5. Run: `~/murtaza-test/murtaza-test.sh start|stop|restart|status`. `start` leaves running processes alone. Logs are in `~/murtaza-test/logs/`.
6. Check: `curl -I http://127.0.0.1:8080/` in the container, then the public address.

## Release (`.github/workflows/release.yml`, run by hand)

Run Actions > Release with a sha on `main` (empty means the head of `main`). It refuses commits whose `test` check did not pass, streams `git archive` over SSH, and runs `release.sh` there, then smoke-tests `GET /requests` as `staff-a` through the public address.
- GitHub secrets: `RELEASE_SSH_KEY` (private key for a deploy-only key pair; the public key goes in the server's `~/.ssh/authorized_keys`) and `RELEASE_KNOWN_HOSTS` (the server's host key line, from `ssh-keyscan` checked against the server).
- Server files, never in GitHub: `~/murtaza-test/migrate.env` (`MIGRATION_DATABASE_URL`, owner role, used only to migrate) and `~/murtaza-test/app.env` (`DATABASE_URL` for `app_user`, plus `NODE_ENV`).
- Releases unpack into `~/murtaza-test/releases/<sha>`. `app` points at the live one, `previous` at the one before, and `RELEASE` holds the live sha. A failed smoke test rolls back by itself.
- Manual rollback: `ln -sfn "$(readlink ~/murtaza-test/previous)" ~/murtaza-test/app && ~/murtaza-test/murtaza-test.sh restart`.
- Migrations are forward-only: rolling back the code does not undo a migration. A bad migration needs a fix-forward release.
- `release.sh` never runs `db:prepare` or the seed, so data is kept.
