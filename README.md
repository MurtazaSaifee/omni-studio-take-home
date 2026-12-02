# Omni Studio take-home: Ember Table front desk

**Name:** Murtaza Saifee

**Total time:** 4 hours 30 minutes: 17:03 to 20:42 IST on 1 Dec 2026, and 10:15 to 11:02 IST on 2 Dec, from my Claude session timestamps.

## How to run

It needs Docker and Node 22 or later. Run it straight from this repo:

```bash
cd 3-build/front-desk
npm run verify
```

`3-build/front-desk` is the build repo's `main` at `4af2955`, as plain files. For the full history (75 commits on `main`, plus the four agent branches), clone the bundle instead:

```bash
git clone 3-build/submission.bundle front-desk
cd front-desk
npm run verify
```

`verify` installs dependencies, starts Postgres in Docker on port 54329, applies the migrations, loads the seed, then typechecks and runs all 160 tests. Every check in [EVIDENCE.md](3-build/EVIDENCE.md) has its own command.

To use the API afterwards, run `npm start` and call `http://127.0.0.1:3000` with an `x-test-user` header.

## Demo identities

Send `x-test-user: <user id>` with each request. Tenant, role and locations come from the user's seed record, never from the request body.

| User | Tenant | Role | Locations | Notifications |
|---|---|---|---|---|
| `staff-a` | A (Ember Table) | staff | A1, A2 | on |
| `manager-a1` | A | manager | A1 | on |
| `manager-a2` | A | manager | A2 | off |
| `manager-a3` | A | manager | A3 | on |
| `manager-b` | B (Cedar Café) | manager | B1 | on |
| `norole-a` | A | none | A1 | on |

`norole-a` is not in the client's seed. It comes from `fixtures/demo-identities.json` and exists only for the missing-role check.

## What is where

| Part | Start with |
|---|---|
| 1. Architecture | [ARCHITECTURE.md](1-architecture/ARCHITECTURE.md), then [REPO-STRUCTURE.md](1-architecture/REPO-STRUCTURE.md) and [AGENT-RULES.md](1-architecture/AGENT-RULES.md) |
| 2. Plan | [WORKPLAN.md](2-plan/WORKPLAN.md), [DAG.md](2-plan/DAG.md), [SCALING.md](2-plan/SCALING.md) and [briefs/](2-plan/briefs/) |
| 3. Build | [EVIDENCE.md](3-build/EVIDENCE.md), the code in [3-build/front-desk](3-build/front-desk/), and the history in `3-build/submission.bundle` |
| 4. Review | [REVIEW.md](4-review/REVIEW.md) and [review-findings.test.js](4-review/review-findings.test.js) |
| 5. Decisions | [DECISIONS.md](5-decisions/DECISIONS.md) and [SCORECARD.md](SCORECARD.md) |
| Logs | [ORCHESTRATION.md](logs/ORCHESTRATION.md) and the raw session transcripts in [logs/](logs/) |
