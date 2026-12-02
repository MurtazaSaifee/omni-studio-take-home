# Decision log

## Questions for the client, and what I assumed

| Question | What I assumed until answered |
|---|---|
| A-101 is 01:30 on 1 Nov in New York, which happens twice. Did you mean EDT (`-04:00`) or EST (`-05:00`)? | Neither. It stays unresolved: approve gives 409 until someone clarifies, and reject still works. |
| Who is "everyone" in the shared overview, and is it read-only? | Not built. Managers see only their own locations. |
| The sales note says "use IST everywhere", but the register puts A2 in New York and A3 in London. Which is right? | The location register in the seed wins. |
| What is `legacy_alert_targets` for? It lists one manager from each tenant. | Not loaded. Alerts go only to the request's own managers. |
| May managers raise requests too? | No. The rules give that right only to staff. |
| Should a clarified time alert the managers again? | Not built yet. See open risks. |

## Options I considered and rejected

- **Tenant filter in app code only.** One missed `where` leaks data. I kept the `withTenant` wrapper and added Postgres RLS with `FORCE`, through a role that cannot bypass it.
- **404 for a wrong location inside the tenant** (Claude's first proposal). I used 404 only across tenants and 403 inside, so the evidence keeps the tenant boundary apart from role and location.
- **A fourth request state for A-101.** `time_status` sits beside `pending`, `approved` and `rejected`, so reject still works on an unresolved time.
- **Sending the notification inside the decision and rolling back if it fails.** A failed delivery would undo a manager's decision, which is what the Part 4 PR does. Rows are written in the decision's transaction and delivered after commit.
- **Splitting agents by layer** (routes, database). I split by module, with contracts locked on `main` first, so no two agents edit the same file.
- **Prisma 7.** Its setup changed and agents know 6 well, so I pinned 6.19.3.
- **Squashing the fix and merge commits.** The brief asks for genuine history. The two commits that do not pass on their own stay, and [ORCHESTRATION.md](../logs/ORCHESTRATION.md#notes-on-the-commit-history) explains them.
- **A late fix for the A-101 alert.** I did not consider this in Part 1. I missed that clarify should alert the managers until the reviewer caught it after round 1. I chose not to squeeze a late fix into Part 3, and recorded it as an open risk.

## My choices, with evidence

| Choice | Evidence |
|---|---|
| Two layers for tenant isolation | [6 raw-query RLS tests](../3-build/front-desk/test/isolation/rls.test.ts), check 2 in [EVIDENCE.md](../3-build/EVIDENCE.md#the-briefs-checks) |
| Notification rows in the decision's transaction, each delivered in its own transaction after commit | Checks 1 and 8, [delivery.ts](../3-build/front-desk/src/notifications/delivery.ts) |
| Unique idempotency key plus conditional updates | Checks 7 and 11 |
| Never guess a local time, and refuse dates that do not exist | Check 6, [`overflow: 'reject'`](../3-build/front-desk/src/time/index.ts#L17) refuses 30 Feb ([test](../3-build/front-desk/src/time/time.test.ts#L106)) |
| Each agent owns its folders, and a script enforces it before every merge | [check-ownership.sh](../3-build/front-desk/scripts/check-ownership.sh), [gate runs](../3-build/EVIDENCE.md#merge-gate-ownership-check) |
| The app never reads the config marker | Check 9, and the history scan in [EVIDENCE.md](../3-build/EVIDENCE.md#extra-checks) |

## AI mistakes I caught

The main one: the settings route `PATCH /me/notification-settings` had no role check, so `norole-a`, a known user with no role, could write to the database. Agent 3 had asked whether to block it, and Claude told it to allow it, because people can always manage their own settings. I questioned that: every other route denies a missing role, and this was the one place it could write. The reviewer then confirmed a 200 and a saved row. The fix went through the policy contract (`1ed2639`, `02c3dd6`, `23e84c9`), and check 5 covers it.

Others:
- **Database URLs.** The rules told agents to change only `DATABASE_URL`, but `db:prepare` uses `MIGRATION_DATABASE_URL`, so all four agents would have reset the shared dev database. Fixed in `59df20f`, with a startup guard in `54c8955`.
- **Errors swallowed twice.** Agent 2 wrapped `deliverPending` in a try/catch to log errors, while Agent 3 already swallowed them with an empty catch, so failures vanished. Claude had told Agent 3 to leave logging for later. Now each row fails on its own as `delivery_error` and is logged (`2f83d57`, `4af2955`).
- **Agent ownership clash.** In Part 1, Claude's split had the requests agent writing notification rows inside its own transaction, while neither agent was allowed to touch the other's folder. Fixed with a transaction-handle port in the contracts.
- **Part 4.** Claude ranked the out-of-scope scraper above the logged config marker. I moved the secret leak up. I also caught that the PR's `new Date` turns 30 Feb into 2 March instead of giving 422. Claude then found the review repo's `main` does the same, so the review says so and does not blame the PR for it.
- **Not my catch:** Claude pasted the config marker into a draft of EVIDENCE.md. The tool's own guard blocked the write. The checks now read the marker from `seed.json` when they run.

## Open risks

- **A-101 never alerts `manager-a2`.** Seeded requests send nothing, and clarify sends nothing. The fix is to queue `approval_needed` when clarify resolves the time.
- **Reference tables have no RLS.** Any tenant's connection can read `users` and `locations`. In production, scope them or move the identity lookup into a security-definer function.
- **Delivery is a stub, and retry is manual.** A crash between commit and delivery leaves rows `pending` until someone retries. Production needs a worker with backoff and a dead-letter queue.
- **Identity is a header stub.** JWT verification replaces it at the same hook (WP-15).
- **The security suite (WP-13) was cut.** Two behaviours are covered only by unit tests ([EVIDENCE.md](../3-build/EVIDENCE.md#not-covered)).
- **The seed classifies A-101 with its own time check,** not the time module, so the rule exists in two places.

## How much AI, how much me

| Part | AI | Me | Rough split, AI/me |
|---|---|---|---|
| 1 Architecture | Wrote the documents and reviewed my decisions | Set the stack, drafted the eight design decisions, caught the ownership clash and the 404/403 rule | 60/40 |
| 2 Plan | Drafted the work plan, DAG, scaling notes and briefs | Set the framing for the human team and for scaling; caught that the event contract lacked local time and zone | 70/30 |
| 3 Build | Lead Claude wrote the scaffold; four agents wrote the modules and tests; an Opus subagent reviewed before and after the agents ran | Reviewed every scaffold commit, chose fixes and merge order, caught the database-URL, swallowed-error and `norole-a` problems | 90/10 of the code; the merge decisions were mine |
| 4 Review | Wrote the first draft and the nine proof tests while I read the diff | Moved the secret leak above the scraper, caught the 30 Feb overflow, had the junior note cut down, chose Reject | 75/25 |
| 5 Decisions | Drafted this log, the scorecard and the README from my notes | Reviewed and corrected them | 70/30 |
