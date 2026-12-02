# Work plan

How the front desk gets built by up to 100 Claude Code agents and three human engineers. The design it builds against is in [ARCHITECTURE.md](../1-architecture/ARCHITECTURE.md). The order and parallel lanes are in [DAG.md](DAG.md).

## Work packages

Each package has one owner, one folder, an interface it offers, and acceptance tests that decide when it is done. "Lead" means me. Part 3 builds WP-00 to WP-12 and WP-14. WP-13 (the second QA agent) is planned but cut from Part 3 to fit the timebox. WP-15 to WP-18 are the next wave.

### Foundation (lead, on `main`, before any agent starts)

**WP-00 Scaffold and contracts**
- Folder: root config, `src/contracts/`, `src/kernel/`, `src/app.ts`, stub `index.ts` in each module folder.
- Offers: the TS types and Zod schemas in `src/contracts/`; `withTenant`, `reference`, `AppError`, `config`, `logger` and test helpers in `src/kernel/`.
- Acceptance: `npm run typecheck` passes; the app boots; every module route is registered, answering 501 from its stub until its package merges.

**WP-01 Tenant isolation in Postgres**
- Folder: `prisma/migrations/`, `test/isolation/`.
- Offers: row-level security on `requests`, `notifications`, `notification_destinations` and `tenant_counters`; an app role that cannot bypass it.
- Acceptance: a raw query with no tenant set returns 0 rows; acting as tenant A, a raw query for a B row by id returns 0 rows; the app role cannot disable RLS.

**WP-02 Seed loader and merge gate**
- Folder: `scripts/`, `fixtures/demo-identities.json`.
- Offers: `npm run seed`, `npm run verify`, and `scripts/check-ownership.sh`, which fails a branch that edits files outside its owned paths.
- Acceptance: the seed loads; A-101 is `ambiguous`; tenant A's request counter continues from 101, so the next id is `A-102`; no notifications exist after seeding; a seed with a cross-tenant location is refused; the ownership check fails a branch that touches `src/contracts/` (run by hand; recorded in `3-build/EVIDENCE.md`).

### Lane A: identity, policy, time (Agent 1, [brief-01](briefs/brief-01.md))

**WP-03 Identity hook**
- Offers: Fastify plugin that sets `request.actor` from `x-test-user`.
- Acceptance: unknown or missing user gets 401; `norole-a` gets an actor with `role: null`; a body `tenant` never changes the actor.

**WP-04 Policy**
- Offers: `assertCanCreate`, `assertCanView`, `assertCanDecide`, `assertCanClarify`, `assertCanRetry`, `canSeeNotification`.
- Acceptance: cross-tenant gets 404 for every check; staff deciding gets 403; `manager-a1` deciding at A2 gets 403; `staff-a` creating at A3 gets 403; `norole-a` gets 403 for everything.

**WP-05 Time resolution**
- Offers: `resolveLocalTime(localTime, zone, offset?)`.
- Acceptance: A-101 returns ambiguous with `-04:00` and `-05:00`; each offset resolves to the right instant; 2026-03-08 02:30 New York is nonexistent; `+05:30` for a New York time is refused.

### Lane B: requests (Agent 2, [brief-02](briefs/brief-02.md))

**WP-06 Create, list, get**
- Offers: `POST /requests`, `GET /requests`, `GET /requests/:id`.
- Acceptance: create returns 201 with a `pending` request and calls `enqueueForEvent` once inside the transaction, then `deliverPending` after commit; unknown body fields get 400; an ambiguous time gets 422 with both offsets.

**WP-07 Decide**
- Offers: `POST /requests/:id/approve` and `/reject`.
- Acceptance: approve moves `pending` to `approved` and enqueues one event; a repeat returns `repeated: true` and enqueues nothing; two approvals at once give one transition; approve on unresolved time gets 409; reject on unresolved time works.

**WP-08 Clarify**
- Offers: `POST /requests/:id/clarify`.
- Acceptance: a valid offset resolves A-101; a wrong offset gets 422; clarifying a resolved or decided request gets 409; no event is enqueued.

### Lane C: notifications (Agent 3, [brief-03](briefs/brief-03.md))

**WP-09 Enqueue**
- Offers: `enqueueForEvent(tx, event)`.
- Acceptance: a `created` event at A2 makes one row for `manager-a2` and none for anyone else; the same event twice makes one row; a `decided` event marks undelivered approval alerts `superseded`.

**WP-10 Delivery and retry**
- Offers: `deliverPending(tenantId, ids)`, `POST /notifications/:id/retry`.
- Acceptance: a disabled destination gives `failed` with `destination_disabled`; after enabling, retry gives `delivered` with `attempts: 2`; two retries at once make one attempt; retrying a superseded row gets 409.

**WP-11 Notification log and settings**
- Offers: `GET /notifications`, `PATCH /me/notification-settings`.
- Acceptance: managers see their locations' rows, staff see their own; users can change only their own destination.

### Lane D: QA

**WP-12 Acceptance suite (QA agent A)**
- Folder: `test/acceptance/`.
- Offers: the eight checks from the brief, plus a check that the config marker never appears in logs or responses, as end-to-end API tests, written from the brief and contracts only, never from the implementation.
- Acceptance: before merge, every test fails with a status mismatch from a 501 stub, never an import or type error; after merge, all pass unedited.

**WP-13 Security suite (QA agent B)**
- Folder: `test/security/`.
- Offers: attacks on the boundaries: body tampering (`tenant`, `requester`, `status`, `zone`), cross-tenant ids on every route, header spoofing, searching logs and responses for the config marker, and a check that flags any test diff that removes or loosens an assertion.
- Acceptance: every attack is denied; the marker never appears.

### Integration (lead)

**WP-14 Evidence and release gate**
- Offers: `3-build/EVIDENCE.md`, one row per check with the exact command that re-runs it (`npx vitest run test/acceptance -t "<check>"`), expected, actual and whether it was executed, plus `git log --oneline`.
- Acceptance: every command in the table passes on a fresh clone.

### Next wave (after the slice ships)

- **WP-15 JWT identity:** replaces the test-user hook at the same seam. Acceptance: same policy tests pass with signed tokens; unsigned or expired tokens get 401.
- **WP-16 Delivery worker:** background retries with backoff and a dead-letter queue. Acceptance: a failing destination is retried on schedule and lands in the dead-letter queue after N attempts, with no request change.
- **WP-17 Provider adapters:** SMS and WhatsApp behind `NotificationsPort`, each in its own folder. Acceptance: contract tests shared by all adapters.
- **WP-18 Manager approval page:** a page that opens from a link and sends the POST. Acceptance: a GET never changes state; previewing the link does nothing.

The client's answer on the shared overview would add a package for a read-only group role. Until then it is blocked, not planned.

## Merges and conflicts

- **Ownership by folder.** Each package owns one folder. `check-ownership.sh` fails any branch that edits outside its paths. Two agents never edit the same file.
- **Hot files belong to the lead.** `package.json`, the Prisma schema, migrations, `src/contracts/` and `src/app.ts` are where parallel work would collide, so only I change them, on `main`.
- **Contract changes are requests.** An agent that needs a contract change stops and reports. I change it on `main` as its own commit, so every consumer can see what changed, and the affected agents merge `main` into their branch.
- **One merge at a time.** Each branch passes the full gate and is merged with `git merge --no-ff`. Nobody rebases, so commit times stay true to when the work happened. A conflict is fixed by the branch's own agent, never by editing another owner's files.
- **Short branches.** A package is small enough to finish in one session, so branches do not drift far from `main`.

## QA layers

1. **Agent self-tests.** Each agent writes unit tests for its own package and must pass typecheck and tests before every commit.
2. **QA agent A (spec).** Writes the acceptance suite from the brief and contracts, in parallel with the builders. Because it never sees the implementation, it tests what the client asked for, not what the code happens to do.
3. **QA agent B (security and review).** Attacks the boundaries and pre-reviews every diff for tenant-scoping smells, missing tests, weakened assertions and convention breaks. It labels each diff "clear" or "needs a human".
4. **Human gate.** I review every merge. Diffs touching contracts, kernel, migrations, identity or policy get a line-by-line review from me, whatever the QA agents said. A failing acceptance, isolation or security test blocks the merge.

## The three human engineers

The team is three full-stack developers. I own the security boundaries and the final review on every PR. Agents pre-review diffs and do scoped boilerplate. Each developer owns a lane, which is how they grow towards owning features in 4 to 6 months.

| Engineer | Owns | Agents do | I do |
|---|---|---|---|
| Developer 1: integration | Merge queue, keeping `main` green, first-pass review of Lane B diffs | CRUD routes, test scaffolding | Final review, contract changes |
| Developer 2: QA | Acceptance and security suites; decides whether an agent-written test is real or merely present | Draft tests, run QA agents A and B | Review every test that touches a boundary |
| Developer 3: agent operations | Agent inventory (owner, purpose, brief version, eval set), watching running agents, stopping loops, drafting briefs from the template | Pre-review, log triage | Approve every brief before it runs |

Developers never merge changes to contracts, kernel, migrations, identity or policy. Those always come to me.
