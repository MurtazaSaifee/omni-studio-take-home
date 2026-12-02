# Orchestration log

All times are IST (+05:30) on 1 Dec 2026. Start times are when I spawned the sessions. End times are each agent's last commit, from `git log`.

All four agents started at the same time, from `main` at `aff6e90`, each on its own branch and git worktree with its own database.

| Agent | Package | Branch | Start | End | Commits | Outcome |
|---|---|---|---|---|---|---|
| Agent 1 | WP-03 identity, WP-04 policy, WP-05 time | `agent/identity-policy-time` | 19:41:10 | 19:43:27 | 3 (`c798b87`..`b75b20a`) | 63 tests pass. Ownership check passes. Merged after round 2 |
| Agent 2 | WP-06 to WP-08 requests | `agent/requests` | 19:41:10 | 19:44:36 | 5 (`9253c4a`..`5b39784`) | 47 tests pass. Ownership check passes. Merged after round 2 |
| Agent 3 | WP-09 to WP-11 notifications | `agent/notifications` | 19:41:10 | 19:44:58 | 5 (`dd03d20`..`1d72575`) | 45 tests pass. Ownership check passes. Merged after round 2 |
| QA agent | WP-12 acceptance suite | `agent/qa` | 19:41:10 | 19:44:09 | 11 (`d6c7e61`..`ba58283`) | 15 tests, all failing with 501 before the merge, as expected. Ownership check passes. Merged after round 2 |

## Round 2: review fixes

An independent reviewer (a fresh Opus subagent) merged all four branches into a throwaway clone and found a connection-pool deadlock, a silent all-or-nothing delivery batch, and a settings route with no role check. I made two commits on `main` (`4e31ee4`, `1ed2639`), then sent each agent its fixes in its existing session at about 20:24. Each agent first ran `git merge --no-ff main`.

| Agent | Fix | Start | End | Commits | Outcome |
|---|---|---|---|---|---|
| Agent 1 | `assertCanEditOwnSettings` | 20:24 | 20:25:14 | `993a4cb` (merge), `02c3dd6` | 65 tests pass |
| Agent 2 | fake policies get the new method | 20:24 | 20:24:59 | `19c02c7` (merge), `c9a2371` | 47 tests pass |
| Agent 3 | managers looked up in the caller's tx; one transaction per delivery row; settings role check; `no_destination` reason | 20:24 | 20:28:06 | `33043a3` (merge) .. `d274089`, 7 commits | 52 tests pass |
| QA agent | exact row sets in checks 3, 4, 7, 8; 9 new tests | 20:24 | 20:26:33 | `bce393e` (merge) .. `537ddc1`, 13 commits | 24 tests, all failing with 501 before the merge |

Then I merged into `main` with `--no-ff` in the order Agent 1, Agent 3, Agent 2, QA. Typecheck and the full suite passed after each merge: 65, 103, 136, then 160 tests. The 24 acceptance tests passed without edits.

## Notes on the commit history

- **Author email on Agents 1 and 2.** Their commits use a full-width `＠` in the author email (for example `agent-1＠front-desk.local`), not a normal `@`. The agents copied the character from how the email rendered in their prompt. Agent 3 and the QA agent typed a normal `@`, and all four used a normal `@` in round 2. I left these commits as they are, because fixing the email means rewriting them, and I don't rebase or rewrite agent history. The addresses are placeholders either way.
- **QA commit timing.** The QA agent wrote its two helper commits at 19:43:10, then made its nine check commits in the same second, 19:44:09. It committed the checks one per commit at the end, rather than as it wrote each one. The times are real; the burst shows when it committed, not how long each check took.
- **Two commits that do not pass on their own.** Agent 1's merge commit `993a4cb` does not typecheck: git kept main's stub but dropped its import, and the next commit `02c3dd6` fixes it. Agent 3's `c73490b` fails one concurrent-retry test whose timing only worked while an extra pool connection was open; `aa520ff` fixes the test. Both agents reported this themselves. I left the history as it is rather than rewrite it.
