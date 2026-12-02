#!/usr/bin/env bash
# Merge gate: fails if an agent branch changed any path outside the folders it owns.
# Usage: scripts/check-ownership.sh <branch> [base]
set -euo pipefail
branch="${1:?usage: check-ownership.sh <branch> [base]}"
base="${2:-main}"

case "$branch" in
  agent/identity-policy-time) owned='^src/(identity|policy|time)/' ;;
  agent/requests)             owned='^src/requests/' ;;
  agent/notifications)        owned='^src/notifications/' ;;
  agent/qa)                   owned='^test/acceptance/' ;;
  *) echo "no ownership rule for $branch" >&2; exit 2 ;;
esac

outside=$(git diff --name-only "$base...$branch" | grep -Ev "$owned" || true)
if [ -n "$outside" ]; then
  echo "FAIL: $branch changed paths it does not own:" >&2
  echo "$outside" >&2
  exit 1
fi
echo "ok: $branch only changed its own paths"
