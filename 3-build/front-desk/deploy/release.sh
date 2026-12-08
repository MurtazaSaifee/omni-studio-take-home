#!/usr/bin/env bash
# Runs on the server. Releases one commit, keeping the data: never runs db:prepare or the seed.
# Usage: git archive <sha> | release.sh <sha>    (the tar archive comes on stdin)
# Stops at the first failure. Before the switch, the old release keeps running; after it,
# a failed smoke test points ~/murtaza-test/app back at the previous release.
set -euo pipefail

sha="${1:?usage: git archive <sha> | release.sh <sha>}"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "release: sha must be the full 40-character commit id" >&2; exit 2; }

base="$HOME/murtaza-test"
releases="$base/releases"
dir="$releases/$sha"
app_link="$base/app"
prev_link="$base/previous"
service="$base/murtaza-test.sh"
migrate_env="$base/migrate.env"
smoke_url="http://127.0.0.1:8080/requests"

log() { echo "release: $*"; }
fail() { echo "release: FAIL: $*" >&2; exit 1; }

# The smoke test uses node (always on the server) rather than curl (may be missing).
smoke() {
  local _
  for _ in $(seq 1 30); do
    if node -e '
      fetch(process.argv[1], { headers: { "x-test-user": "staff-a" } })
        .then((r) => process.exit(r.status === 200 ? 0 : 1), () => process.exit(1));
    ' "$smoke_url"; then return 0; fi
    sleep 1
  done
  return 1
}

[ -x "$service" ] || fail "missing $service"
current=$(readlink "$app_link" 2>/dev/null || true)
[ "$current" != "$dir" ] || fail "$sha is already the live release"

# 1. Unpack the archive from stdin. A leftover folder from a failed attempt is replaced.
log "unpacking $sha"
mkdir -p "$releases"
rm -rf "$dir" "$dir.tmp"
mkdir "$dir.tmp"
tar -x -C "$dir.tmp"
exec </dev/null
mv "$dir.tmp" "$dir"
app_dir="$dir/3-build/front-desk"
[ -d "$app_dir" ] || fail "archive has no 3-build/front-desk"

# 2. Install and generate the client.
log "npm ci"
(cd "$app_dir" && npm ci)
log "prisma generate"
(cd "$app_dir" && npx prisma generate)

# 3. Migrate with the owner URL from migrate.env, read without printing it.
[ -f "$migrate_env" ] || fail "missing $migrate_env; not switching, the old release keeps running"
migration_url=$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}MIGRATION_DATABASE_URL=//p' "$migrate_env" | tail -n 1)
migration_url="${migration_url%\"}"; migration_url="${migration_url#\"}"
migration_url="${migration_url%\'}"; migration_url="${migration_url#\'}"
[ -n "$migration_url" ] || fail "MIGRATION_DATABASE_URL is not set in $migrate_env; not switching"
log "prisma migrate deploy"
(cd "$app_dir" && MIGRATION_DATABASE_URL="$migration_url" npx prisma migrate deploy) \
  || fail "migration failed; not switching, the old release keeps running"
unset migration_url

# 4. Switch. A plain folder at ~/murtaza-test/app (from a manual setup) is kept as a release.
if [ -d "$app_link" ] && [ ! -L "$app_link" ]; then
  current="$releases/manual-$(date +%Y%m%d%H%M%S)"
  mv "$app_link" "$current"
  log "moved the manual app folder to $current"
fi
old_release=$(cat "$base/RELEASE" 2>/dev/null || true)
old_previous=$(readlink "$prev_link" 2>/dev/null || true)
if [ -n "$current" ]; then ln -sfn "$current" "$prev_link"; fi
ln -sfn "$dir" "$app_link"
echo "$sha" > "$base/RELEASE"
log "switched app to $sha (previous: ${current:-none})"

# 5. Restart and smoke-test locally. Roll back on failure.
"$service" restart
if smoke; then
  log "smoke test passed; $sha is live"
  exit 0
fi
echo "release: FAIL: smoke test on $smoke_url did not return 200" >&2
if [ -z "$current" ]; then
  fail "no previous release to roll back to"
fi
ln -sfn "$current" "$app_link"
if [ -n "$old_previous" ]; then ln -sfn "$old_previous" "$prev_link"; else rm -f "$prev_link"; fi
if [ -n "$old_release" ]; then echo "$old_release" > "$base/RELEASE"; else rm -f "$base/RELEASE"; fi
"$service" restart
if smoke; then log "rolled back to $current"; else echo "release: rolled back to $current, but it fails the smoke test too" >&2; fi
exit 1
