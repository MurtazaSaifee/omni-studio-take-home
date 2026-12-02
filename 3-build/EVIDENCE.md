# Evidence

I ran every check below on `main` at `4af2955` on 1 Dec 2026, at about 20:34 IST, using Node 26.12.1 and Docker 29.9.3. The repo is in [front-desk/](front-desk/). It is also in [submission.bundle](submission.bundle), together with every agent branch, made with `git bundle create ../submission.bundle --all`. Besides the branches, the bundle lists four `worktrees/*/HEAD` refs. These are git's pointers for the agent worktrees, and each one points at its agent branch's tip.

## Setup

Run this once from `front-desk/`. It needs Docker and Node 22 or later.

```bash
npm run verify
```

It installs the dependencies, starts Postgres, runs the migrations and loads the seed, then typechecks and runs every test.

**Actual result:** exit 0, with 24 test files and 160 tests passed. On 2 Dec I ran it again in a fresh clone of `submission.bundle`, on a separate database, and the same 160 tests passed.

Each check command below runs against the real app and database. Every test resets and reseeds the database itself, so you can run the checks in any order.

## The brief's checks

| # | Check | Command | Expected | Actual | Executed? |
|---|---|---|---|---|---|
| 1 | Successful path from create to notification | `npx vitest run test/acceptance/01-happy-path.test.ts` | staff-a creates a request at A1 and gets 201, pending. manager-a1 approves it and gets 200, approved. Exactly two notification rows exist, both delivered: `approval_needed` to manager-a1 and `status_update` to staff-a | 1 of 1 passed | Yes |
| 2 | Cross-tenant read, write and notification denials | `npx vitest run test/acceptance/02-cross-tenant.test.ts` | manager-b gets 404 on A-101 and sees no tenant A rows. Approve, reject and clarify on A-101 give 404 and change nothing. staff-a creating at B1 gets 404. A body claiming `tenant: "B"` gets 400. manager-b sees no tenant A notifications, cannot retry one, and is never a recipient | 5 of 5 passed | Yes |
| 3 | Staff cannot approve | `npx vitest run test/acceptance/03-staff-cannot-approve.test.ts` | staff-a gets 403 when approving or rejecting their own request. The request stays pending, and the notification rows are exactly as before | 2 of 2 passed | Yes |
| 4 | A manager cannot approve another location's request | `npx vitest run test/acceptance/04-other-location.test.ts` | manager-a1 gets 403 when approving or rejecting an A2 request. The request stays pending, and the notification rows are exactly as before | 2 of 2 passed | Yes |
| 5 | Missing-role denial | `npx vitest run test/acceptance/05-missing-role.test.ts` | norole-a is a known user with no role. It gets 403 on view, create, approve, reject, clarify, retry and the settings change, and its notification list is empty. A request with no identity header, or with an unknown user id, gets 401 | 5 of 5 passed | Yes |
| 6 | An ambiguous local time is refused until clarified | `npx vitest run test/acceptance/06-ambiguous-time.test.ts` | A-101 is at 2026-11-01 01:30, New York. Approving it gives 409 `time_unresolved`. A new create at that time gives 422, listing both possible offsets, `-04:00` and `-05:00`. After clarify with an offset, approve succeeds. A spring-forward time that does not exist (2026-03-08 02:30) gives 422 and creates nothing | 2 of 2 passed | Yes |
| 7 | A repeated approval does not send another notification | `npx vitest run test/acceptance/07-repeated-approval.test.ts` | The first approval creates exactly one `status_update`, to staff-a. The second approval gives 200 with `repeated: true` and leaves every notification row unchanged | 1 of 1 passed | Yes |
| 8 | A disabled destination produces a visible failed delivery that can be retried | `npx vitest run test/acceptance/08-disabled-destination.test.ts` | manager-a2's destination is disabled in the seed, so their alert is `failed` with reason `destination_disabled`. After manager-a2 enables their destination, a retry gives `delivered` with `attempts: 2`, and the request is unchanged. The same holds for a status update to staff-a with a disabled destination, and the decision is unchanged | 2 of 2 passed | Yes |

## Extra checks

| Check | Command | Expected | Actual | Executed? |
|---|---|---|---|---|
| The config marker never appears in a response or in the log | `npx vitest run test/acceptance/09-config-marker.test.ts` | The test reads the marker from `seed.json` at runtime. Across the flows of checks 1, 6 and 8, it appears in no response body and no log line | 1 of 1 passed | Yes |
| Reject flow | `npx vitest run test/acceptance/10-reject.test.ts` | Only staff-a gets a status update. A later approve gives 409 `not_pending` | 1 of 1 passed | Yes |
| Concurrency | `npx vitest run test/acceptance/11-concurrency.test.ts` | Approve and reject sent at the same time give one 200, one 409 and exactly one status update. 30 creates sent at the same time all give 201, each with a different id | 2 of 2 passed | Yes |
| Tenant isolation in the database (RLS) | `npx vitest run test/isolation` | These tests connect as the app's database role. With no tenant set, it sees no rows. It cannot read, update or insert another tenant's rows. The tenant setting ends with its transaction. The role cannot turn RLS off or delete rows | 6 of 6 passed | Yes |
| The marker exists only in the seed file, anywhere in the history | `M=$(node -p "require('./fixtures/solution-architect/seed.json').config.API_KEY"); git grep -l "$M" $(git rev-list --all) -- \| sed 's/^[^:]*://' \| sort -u` | Only `fixtures/solution-architect/seed.json` | Only `fixtures/solution-architect/seed.json` | Yes |

## Merge gate: ownership check

`scripts/check-ownership.sh <branch> [base]` fails when an agent branch has changed a path it does not own. I ran it before every merge.

| Run | Command | Expected | Actual | Executed? |
|---|---|---|---|---|
| Each agent branch, covering all its work since the last `main` it merged | `bash scripts/check-ownership.sh agent/identity-policy-time 1ed2639`, then the same for `agent/requests`, `agent/notifications` and `agent/qa` | `ok` for each branch | `ok` for all four | Yes |
| A branch that edits a contract | In a throwaway clone, point `agent/requests` at a commit that edits `src/contracts/requests.ts`, then run `bash scripts/check-ownership.sh agent/requests 4af2955` | Exit 1, naming the file | `FAIL: agent/requests changed paths it does not own: src/contracts/requests.ts`, exit 1 | Yes |

## Not covered

- Seeded requests send no notifications, and clarify sends none either. So manager-a2 never gets an approval alert for A-101. This is a known gap, recorded in DECISIONS.md.
- Two behaviours are checked only by unit tests, not end to end:
  - one notification row failing while the other rows still deliver (`src/notifications/delivery.test.ts`);
  - the exact message text of each notification (`src/notifications/templates.test.ts`).
- The planned security suite (WP-13) was cut from Part 3.

## git log --oneline

This is `main`, newest first. The agent branches are merged into it with `--no-ff`. To see the parallel lanes, run `git log --graph --oneline`.

```
4af2955 Wiring: delivery errors go to the app logger
02aca10 Merge agent/qa: acceptance suite for the brief's checks (WP-12)
a514d02 Merge agent/requests: create, list, get, decide and clarify (WP-06 to WP-08)
8482008 Merge agent/notifications: enqueue, delivery, retry, log and settings (WP-09 to WP-11)
43950aa Merge agent/identity-policy-time: identity, policy and time (WP-03 to WP-05)
d274089 Notifications: reason no_destination when the recipient has no destination row
23e84c9 Notifications: check assertCanEditOwnSettings before changing settings
2f83d57 Notifications: deliver each row in its own transaction, mark failures delivery_error
537ddc1 Concurrency: 30 parallel creates all succeed with unique ids
47d423f Concurrency: parallel approve and reject decide exactly once
2daeca6 Check 6: a nonexistent spring-forward time is 422
aa520ff Notifications tests: hold the row lock so concurrent retries really overlap
41a39ba Reject flow: one status update to the requester, then approve is 409
1134494 Checks 3 and 4: staff and other-location managers cannot reject either
298b006 Check 5: an unknown user id in the identity header is 401
443a75f Check 5: norole-a gets 403 on retry, clarify and reject
6ff006f Check 5: norole-a cannot change settings and sees no notifications
c73490b Notifications: look up managers through the caller's transaction
02c3dd6 Policy: missing role cannot edit own notification settings
93dea0c Check 8: assert staff-a's whole notification list, not one request's rows
319e722 Notifications tests: fake policies implement assertCanEditOwnSettings
6ce63b0 Check 7: assert exact rows after approval and that a repeat changes none
d9c802e Check 4: assert the exact notification rows, not just status updates
e77253b Check 3: assert the exact notification rows, not just status updates
c9a2371 Requests tests: fake policies implement assertCanEditOwnSettings
bce393e Merge main into agent/qa
993a4cb Merge branch 'main' into agent/identity-policy-time
33043a3 Merge main into agent/notifications
19c02c7 Merge branch 'main' into agent/requests
1ed2639 Contracts: policy check for editing your own notification settings
4e31ee4 Reference: managersFor can run inside the caller's transaction
1d72575 Notifications: retry route with claim-by-attempts, stale and not_retryable conflicts
0cc7940 Notifications: policy-filtered log and own-destination settings routes
5b39784 Requests: clarify an unresolved time with an offset (WP-08)
ba58283 Acceptance check 9: config marker never in responses or logs
7d951c2 Acceptance check 8: failed delivery is visible and retry changes no request
280d410 Acceptance check 7: repeated approval sends nothing
b8c77fa Acceptance check 6: ambiguous time refused until clarified
aa5532e Acceptance check 5: missing role is 403, missing identity is 401
69b46b9 Acceptance check 4: manager cannot approve another location
0c4f167 Acceptance check 3: staff cannot approve their own request
6c834f5 Acceptance check 2: cross-tenant read, write and notification denials
f65605a Acceptance check 1: happy path and exactly two delivered notifications
363da3e Requests: approve and reject with a conditional update (WP-07)
743bf41 Requests tests: share the faked test app
b75b20a Time: resolve local wall times, refuse ambiguous and nonexistent ones
9e9ea46 Notifications: deliverPending claims each row once and runs the stub delivery step
802a05f Acceptance: shared flows for happy path, ambiguous time and failed delivery
d6c7e61 Acceptance: helpers to drive the real app and read notification rows
c93fe0c Requests: create, list and get routes with tests (WP-06)
7529c72 Notifications: enqueue rows per event, idempotent by key, supersede on decision
ff4c439 Policy: tenant 404, then role 403, then per-action rule
dd03d20 Notifications: fixed message templates
9253c4a Requests: map rows to RequestDto and RequestEvent
c798b87 Identity: build request.actor from the x-test-user seed record
aff6e90 Rules: agents never start, stop or restart the shared Postgres or the server
814090e Let tests capture app logs through buildApp({ logStream })
d035895 Contracts: fix every route's status code and response shape
a2918a7 Pin the Compose project name so worktrees share one Postgres
e7f0acf Scaffold test checks route registration only, so it survives merges
59df20f Rules: set the worktree database in both URLs
54c8955 Refuse to start when the two database URLs name different databases
7e3b757 Add README with run command and demo identities
190d63d Add merge gate: ownership check and one-command verify
68b99d2 Add agent rules file (same text as 1-architecture/AGENT-RULES.md)
69b63ee Prove tenant isolation in Postgres with raw-query tests
86c3b47 Add seed loader with integrity checks, demo identity and test helpers
4138cbd Add module stubs and app wiring; modules receive each other through app.ts
3206890 Lock module contracts for identity, policy, time, requests and notifications
9f26355 Add kernel: validated config, redacting logger, errors, withTenant and reference reads
edbef73 Enforce tenant isolation with row-level security on tenant tables
ab97100 Add Prisma schema and initial migration
a108851 Add local Postgres container with a non-owner app role
c49f1e2 Add TypeScript, Fastify, Prisma and Vitest tooling with pinned versions
a3ca70e Add client brief and seed fixtures (Appendix A and B)
```
