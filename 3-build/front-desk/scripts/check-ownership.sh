#!/usr/bin/env bash
# Merge gate: fails if an agent branch changed any path outside the paths it owns.
# Usage: 3-build/front-desk/scripts/check-ownership.sh <branch> [base]
# Rules are copied from the roles table in 3-build/front-desk/AGENTS.md. git prints diff
# paths relative to the repo root, so every app path carries the 3-build/front-desk/ prefix.
set -euo pipefail
branch="${1:?usage: check-ownership.sh <branch> [base]}"
base="${2:-main}"

app='3-build/front-desk'
case "$branch" in
  agent/f1-clarify-alerts)
    owned="^${app}/(src/requests/|src/notifications/|test/acceptance/12-clarify-alerts\.test\.ts$)" ;;
  agent/b03-seed-zone)
    owned="^${app}/(scripts/seed\.ts|test/seed\.test\.ts)$" ;;
  agent/ci)
    owned="^(\.github/workflows/(ci|release)\.yml$|${app}/scripts/check-ownership\.sh$|${app}/deploy/)" ;;
  *)
    echo "FAIL: no ownership rule for branch '$branch'." >&2
    echo "Only agent/f1-clarify-alerts, agent/b03-seed-zone and agent/ci may open PRs (see AGENTS.md)." >&2
    exit 2 ;;
esac

# Use the local branch if there is one, else the remote-tracking one (CI has only origin/*).
resolve() {
  if git rev-parse --verify --quiet "$1^{commit}" >/dev/null; then echo "$1"
  elif git rev-parse --verify --quiet "origin/$1^{commit}" >/dev/null; then echo "origin/$1"
  else echo "FAIL: cannot find '$1' or 'origin/$1'" >&2; return 1
  fi
}
head_ref=$(resolve "$branch")
base_ref=$(resolve "$base")

# --no-renames lists both sides of a rename, so moving a file you do not own is caught.
changed=$(git diff --no-renames --name-only "$base_ref...$head_ref")
outside=$(printf '%s\n' "$changed" | grep -Ev "$owned" | grep -v '^$' || true)
if [ -n "$outside" ]; then
  echo "FAIL: $branch changed paths it does not own:" >&2
  echo "$outside" >&2
  exit 1
fi
echo "ok: $branch only changed its own paths"
