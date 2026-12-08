# Brief F1: tell the managers when a booking is ready for a decision (agent-f1)

A-101 is at 01:30 on 1 November 2026 in New York, the night the clocks go back, so its time is ambiguous until someone picks the offset. Today `POST /requests/:id/clarify` saves the offset and alerts nobody, so `manager-a2` never hears that A-101 can now be decided.

## Setup

- Worktree `../wt-f1`, branch `agent/f1-clarify-alerts`, database `ft_f1`. The lead has already set them up and prepared the database.
- Read `AGENTS.md`, `fixtures/solution-architect/brief.md`, `src/contracts/notifications.ts` (it now has a `clarified` event type), `src/contracts/requests.ts`, `src/requests/index.ts` and `src/notifications/enqueue.ts`.

## You own

`src/requests/`, `src/notifications/`, `test/acceptance/12-clarify-alerts.test.ts`. Nothing else.

## What to build

1. In the clarify route in `src/requests/index.ts`, after the guarded `updateMany` succeeds and inside the same `withTenant` transaction, enqueue a `clarified` event with `toEvent('clarified', row)`. After the transaction commits, deliver the returned ids with the existing `deliver` helper, the same way create and decide do. Update the comment that says clarify enqueues nothing.
2. In `src/notifications/enqueue.ts`, send a `clarified` event to `approvalRows` (one `approval_needed` row per manager of that tenant and location), with event key `clarified`. Today, anything that isn't `created` falls into `statusRows` and throws. Keep the `decided` path as it is.
3. Saving the time and creating the alerts happen in one transaction. If either fails, neither is saved.

## Done when

1. Clarifying A-101 with `-05:00` as an allowed actor (requester `staff-a` or location manager `manager-a2`) saves the instant and creates exactly one `approval_needed` row, for `manager-a2`. Assert the exact list of recipients.
2. A second clarify returns the same response as today (409 `not_clarifiable`) and creates no row.
3. Two clarifies at the same moment create one set of alerts, not two.
4. A rejected clarify creates no row. That covers a wrong tenant (404), the wrong role or location (403), a missing role (403) and a bad offset.
5. `manager-a2` has notifications switched off, so the alert is `failed` and visible in `GET /notifications`. The request stays `pending` with its resolved time. After `PATCH /me/notification-settings {"enabled": true}` as `manager-a2`, `POST /notifications/:id/retry` delivers the same row, without clarifying again.
6. If A-101 is approved or rejected before the alert is delivered, the alert becomes `superseded`, under the existing rule.
7. All existing tests still pass, unchanged.

Put the end-to-end checks in `test/acceptance/12-clarify-alerts.test.ts`, using `test/acceptance/helpers.ts` and `flows.ts` as they are. Add unit tests next to the code you change.
