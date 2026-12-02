#!/usr/bin/env bash
# One command for a reviewer: install, start Postgres, migrate, seed, typecheck, test.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || cp .env.example .env
npm ci
docker compose up -d --wait
npm run db:prepare
npm run typecheck
npm test
