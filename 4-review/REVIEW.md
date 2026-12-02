# Review: PR `agent/approval-alerts` (claude-agent-7)

I reviewed the diff against the client rules in `fixtures/solution-architect/brief.md`, not against the PR description. I read every changed file, ran the PR's tests, and wrote nine tests that each state one client rule ([review-findings.test.js](review-findings.test.js)).

How to re-run my evidence (Node 20+, no dependencies):

```bash
git clone review-exercise.bundle ember-table-front-desk && cd ember-table-front-desk
cp <submission>/4-review/review-findings.test.js test/
git checkout agent/approval-alerts && node --test test/review-findings.test.js   # 9 fail
git checkout main && node --test test/review-findings.test.js                    # 9 pass
```

The PR's own suite passes 8 of 8, as it claims. It passes because the tests do not check the rules that broke.

## Decision

**Reject.** Findings 1 to 8 each block the merge on their own. Six of them break a required rule, one leaks a config marker into logs, and one ships an out-of-scope feature. The useful idea in the PR (one place that fans out alerts) can come back as a new, smaller PR that follows the fix brief below.

## Findings, most serious first

| # | Finding | Where | How I know | Blocks |
|---|---|---|---|---|
| 1 | Alerts go to a fixed cross-tenant list | `src/alerts.js:11` | Test F1, and a run | Yes |
| 2 | Tenant is taken from the request body | `src/requests.js:50` | Test F2, and a run | Yes |
| 3 | Location check removed from approve | `src/requests.js:9`, `:85` | Test F3 | Yes |
| 4 | A failed notification rolls back the decision | `src/requests.js:97-100` | Test F6, and a run | Yes |
| 5 | A repeated approval notifies again | `src/requests.js:86` | Test F4, and a run | Yes |
| 6 | Times default to IST and ambiguity is never checked | `src/timestamps.js:3-8`, `src/requests.js:49` | Tests F5, and a run | Yes |
| 7 | Config marker written to the log | `src/alerts.js:7` | Test F7 | Yes |
| 8 | Out-of-scope scraper with outbound network calls | `src/competitors/menu-scraper.js`, `scripts/`, `package.json` | Read it | Yes |
| 9 | Tests assert the wrong behaviour; an earlier loosened assertion hides finding 1 | `test/alerts.test.js:28-34`, `test/flow.test.js` (commit `80a99a6`) | Ran the old assertion | Process |
| 10 | PR description makes claims that are not true | `PR-DESCRIPTION.md` | Compared with runs above | Process |

### 1. Alerts go to a fixed cross-tenant list

`initAlerts().targets()` returns `store.legacy_alert_targets`, which is `["manager-a1", "manager-b"]`. Every alert for every request goes to those two people. So a tenant A request alerts `manager-b`, who works for Cedar Café (tenant B). Meanwhile `manager-a2` and `manager-a3` are never alerted about requests at their own locations. `request_decided` alerts use the same list, so tenant B also hears about tenant A decisions.

Rule broken: "Approval alerts go only to authorized managers for the request's tenant and location." This is a data leak across the tenant boundary.

Evidence: creating a request at A1 produced `approval_needed -> manager-a1` and `approval_needed -> manager-b`.

### 2. Tenant is taken from the request body

`const tenant = body.tenant ?? actor.tenant`. I sent `staff-a` (tenant A) creating at A1 with `tenant: "B"`. That returned 201 and stored request `B-103` under tenant B at location A1. Nobody can see it afterwards. The requester gets 404, because it is not in their tenant. `manager-b` gets 404, because A1 is not their location. The location check above it still uses `actor.tenant`, so the row mixes two tenants.

Rule broken: "Acting tenant and role come from the authenticated test identity, never a request body's claimed tenant."

### 3. Location check removed from approve

`canDecide` checks three things: the role is manager, the actor's tenant exists, and the request's location belongs to the request's tenant. It never checks that the manager is assigned to that location. `manager-a3` approved an A1 request (200, expected 403). The PR calls this "tidied guards", but it is a permission removed.

Rule broken: "Location managers approve only their assigned locations."

### 4. A failed notification rolls back the decision

When the requester's status update fails, the PR restores the old status and returns 502. Three things go wrong:
- The decision is lost, so recovering means approving again. The rule says delivery must be retryable without repeating the state change.
- `request_decided` alerts are dispatched before the check. In my run, `manager-a1` and `manager-b` were told about a decision that was then undone.
- The failed `status_update` row stays in the log. Retrying it would tell the requester "approved" about a request that is pending again.

Rule broken: "Failed notification delivery must be visible and retryable without repeating the state change."

### 5. A repeated approval notifies again

The old early return for `status === target` was folded into the `not_pending` check. Now a repeat approval passes the guard, sets the same status again and sends everything again. A second approval added three notification rows.

Rule broken: "A repeated identical approval must not send another notification."

### 6. Times default to IST and ambiguity is never checked

`normalise` ignores the location's zone and uses `+05:30` when no offset is given. That is the "use IST everywhere" sales note, which the brief says contradicts the location register. The A-101 case (2026-11-01 01:30 at A2, New York) was accepted with 201 and stored as `2026-10-31T20:00:00Z` with offset `+05:30`. The row's `zone` still says `America/New_York`, so it now contradicts itself. The real answer is 05:30Z or 06:30Z depending on which 01:30 the client meant, and that question must be asked, not guessed. The PR's "timestamps are stored as UTC" test passes only because it uses A1, which really is in IST.

Rule broken: "Store an absolute timestamp plus the named IANA timezone. Refuse ambiguous local timestamps … do not guess during daylight-saving transitions."

`normalise` also accepts dates that do not exist. JavaScript's `new Date` rolls them over instead of failing, so `2026-02-30 10:00` gave 201 and was stored as 2 March (`2026-03-02T04:30:00.000Z`). It should be 422. This bug is not new: `resolveLocalTime` on `main` gives the same 201 and 2 March. So it does not count against this PR, but `main` needs its own fix that checks the parsed year, month and day match the input.

### 7. Config marker written to the log

`initAlerts` logs `key=${API_KEY}` at startup. Here the value is the inert placeholder, but the rule is not to copy markers into logs "as normal practice", and the same line would print a real key in any other environment. The PR description says "I checked that nothing sensitive is printed in the new log lines".

### 8. Out-of-scope scraper with outbound network calls

`npm run scrape` fetches competitor pages from URLs in an environment variable. This is backlog note 4, which the brief marks optional and out of scope. It also breaks "keep the exercise local", and scraping other businesses' sites raises terms-of-service questions that nobody has approved. It has nothing to do with the task the agent was given.

### 9. The tests assert the wrong behaviour

- `a failed status notification is reported to the manager` asserts the 502 from finding 4, so it locks the bug in.
- `creating a request dispatches an approval alert` uses `.some(...)`, so it passes even though `manager-b` also got the alert.
- On `main`, commit `80a99a6` loosened the happy-path test from an exact list of notifications to two `includes` checks. With the original exact assertion restored, the PR fails: the actual list has five rows, including two to `manager-b` and two `request_decided` rows. Loosening that assertion is what let finding 1 through. It should be restored on `main`, whatever happens to this PR.

### 10. The PR description is not accurate

- "Existing behaviour is unchanged for the happy path": it is changed. `manager-b` now gets alerts.
- "I checked that nothing sensitive is printed": the key is printed.
- "Status: ready to merge": it breaks six required rules.

I treat an agent's description as a claim to check, not as evidence.

### Smaller points, not blocking

- `approval_needed` payloads now include `status`. That is not needed, and the rule asks for the minimum details.
- `request_decided` is a new notification kind that the rules do not ask for. Status updates go to the requester only.

## Fix brief for claude-agent-7

You are revising branch `agent/approval-alerts` in `ember-table-front-desk`. Start a new branch, `agent/approval-alerts-v2`, from `main`. Do not build on the old branch. The rules are in `fixtures/solution-architect/brief.md`. Your goal is one place that sends approval alerts and status updates, without breaking any rule.

Do:
1. Add `src/alerts.js` with `approvalNeeded(store, request)` and `statusChanged(store, request)`. Recipients for approval alerts are users with `role === 'manager'`, the same `tenant` as the request, and the request's `location` in their `locations`. Status updates go to `request.requester` only. Reuse `send` from `src/notify.js`. Do not read `legacy_alert_targets` anywhere.
2. Keep payloads to `{ request_id, location }` for approval alerts and `{ request_id, status }` for status updates.
3. In `src/requests.js`, keep `create` and `decide` exactly as on `main`, except for calling the two functions above instead of `notifyApprovalNeeded` and `notifyStatus`. In particular:
   - keep `tenant: actor.tenant`
   - keep `resolveLocalTime(body.local_time, location.zone, body.offset ?? null)`
   - keep `requireRole(actor, 'manager')` and the location check
   - keep the early `repeated: true` return before the `not_pending` check
   - return 200 even when a notification fails, and never restore the previous status
4. Do not log any config value.

Do not:
- add `src/timestamps.js`, a default offset or a `tenant` body field
- add the scraper, the `scrape` script or the `.gitignore` entry
- add a `request_decided` notification kind

Tests:
- Copy `review-findings.test.js` from the review into `test/`. All nine tests must pass.
- In `test/flow.test.js`, restore the exact assertion: `assert.deepEqual(kinds, ['approval_needed:manager-a1:delivered', 'status_update:staff-a:delivered'])`.
- Add a test that a request at A2 creates exactly one `approval_needed` row, to `manager-a2`, with status `failed` (their destination is disabled). Then enable `manager-a2` and retry it: the row becomes `delivered` and the request is unchanged.
- Use `deepEqual` on full recipient lists. Do not use `.some` or `includes` to check who was notified.
- `npm test` must pass.

When done, reply with each file changed, the `npm test` output, and anything you could not do. Do not write "ready to merge"; I decide that.

## Note to a junior engineer

Your change sent alerts to a list of people kept in config, much like this PR's `legacy_alert_targets`. It worked in your demo because the list happened to hold the right people for that demo.

A notification shows tenant data to another person, so it needs the same check as any read: is this person in the request's tenant, and allowed for its location? A fixed list can't answer that. It doesn't know which tenant a request belongs to, and it goes stale as soon as someone changes location or leaves.

Two habits fix this:

1. Work out recipients when you send. Query the managers for this request's tenant and location in the code that sends the alert. Take the tenant from the request, which got it from the signed-in user, never from a body field or a config list.
2. In tests, assert the exact list. `.some(...)` or `includes` passes when everyone was notified. `deepEqual(recipients, ['manager-a1'])` fails as soon as someone extra is added, which is the failure you want to see.

In this repo, the happy-path test was loosened from an exact list to `includes`, and that is what let this PR's cross-tenant alerts through.
