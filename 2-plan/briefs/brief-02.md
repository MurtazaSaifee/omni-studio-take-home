# Brief 02: requests (Agent 2)

You are building the requests module for the Ember Table front desk, a local service where staff raise booking-change requests and managers approve or reject them. Packages WP-06, WP-07 and WP-08.

## Setup

- Branch `agent/requests`, in your own git worktree.
- `cp .env.example .env`, then change the database name from `frontdesk_dev` to `frontdesk_a2` in both `DATABASE_URL` and `MIGRATION_DATABASE_URL`. The app refuses to start if they differ.
- `npm ci`, then `npm run db:prepare` (migrates and seeds your database).
- Read `AGENTS.md`, `fixtures/solution-architect/brief.md`, `src/contracts/requests.ts`, `src/contracts/policy.ts`, `src/contracts/time.ts`, `src/contracts/notifications.ts`, everything in `src/kernel/`, and the `Request` and `TenantCounter` models in `prisma/schema.prisma`.

## You own

`src/requests/`. Nothing else. Its stub `index.ts` exports a default Fastify plugin that takes `RequestsDeps` (`policy`, `time`, `notifications`) as options. Keep that signature; `src/app.ts` passes the real modules in.

You never import policy, time or notifications code. You only call them through `RequestsDeps`. In your tests, pass fakes.

## Routes

All routes use `request.actor`. All bodies are parsed with the strict Zod schemas in `src/contracts/requests.ts`, so unknown fields such as `tenant`, `requester`, `status` or `zone` give 400. Status codes and response shapes are fixed by the table at the top of `src/contracts/requests.ts`: a bare `RequestDto`, a bare array for the list, and `DecideResult` for approve and reject. Map database rows to `RequestDto` (snake_case fields, ISO strings for times). Order in every route: parse the body (400), then load (404), then policy (403 or 404), then state checks.

**`POST /requests`** (WP-06)
1. Load the location with `reference.getLocation(body.location)`. Unknown location: 404.
2. `policy.assertCanCreate(actor, location)`.
3. `time.resolveLocalTime(body.local_time, location.zone, body.offset)`.
   - `ambiguous`: throw `AppError(422, 'ambiguous_local_time', ..., { candidates })`.
   - `nonexistent`: throw `AppError(422, 'nonexistent_local_time')`.
4. In one `withTenant(actor.tenantId, tx => ...)`:
   - take the next id from `TenantCounter` (format `A-102`),
   - insert the request as `pending` with the zone from the location, `time_status: 'resolved'`, and the resolved `utc` and `offset`,
   - call `notifications.enqueueForEvent(tx, event)` with a `RequestEvent` of `type: 'created'`, filled in full: `tenantId`, `requestId`, `locationId`, `requesterId`, `localTime`, `zone`, `status`.
5. After the transaction commits, `await notifications.deliverPending(actor.tenantId, ids)` inside try/catch. On error, log it with `request.log.error` and carry on. Reply only after it settles, so the notification log is final when the client gets the response.
6. Return 201 with the `RequestDto`.

**`GET /requests`**: requests in the actor's tenant that `policy.assertCanView` allows. Filter silently, never 403.

**`GET /requests/:id`**: 404 if not found in the tenant, otherwise `assertCanView`.

**`POST /requests/:id/approve` and `/reject`** (WP-07)
1. Load inside `withTenant`. 404 if not found.
2. `policy.assertCanDecide(actor, request)`.
3. Status before time: if the request is not `pending`, return 200 with `{ request, repeated: true }` when it is already at the target status (enqueue nothing), otherwise throw `AppError(409, 'not_pending')`. So an already rejected request always gives `not_pending`, even if its time is unresolved.
4. Approve only: if `time_status` is not `resolved`, throw `AppError(409, 'time_unresolved')`. Reject is allowed on an unresolved time.
5. Conditional update: set the new status, `decided_by` and `decided_at` only where `status = 'pending'`. In the same transaction, call `enqueueForEvent(tx, event)` with a full `RequestEvent` of `type: 'decided'` and the new `status`.
6. If no row changed (another decision won the race), re-read and apply step 3.
7. After commit, `await deliverPending(tenantId, ids)` inside try/catch, as for create. Delivery results never change the request.
8. Return 200 with `{ request, repeated: false }`.

**`POST /requests/:id/clarify`** (WP-08)
1. Parse the body with `ClarifyBody` (400 if invalid). Then load (404 if not found in the tenant), then `policy.assertCanClarify(actor, request)`.
2. Not `pending`, or `time_status` already `resolved`: 409 `not_clarifiable`.
3. `time.resolveLocalTime(request.local_time, request.zone, body.offset)`. Store `utc`, `offset`, and `time_status: 'resolved'`.
4. Enqueue nothing. Return 200 with the `RequestDto`.

## Tests you must write

Use Vitest, next to the code. Use `resetDb()` and `testApp(...)` from `src/kernel/testing.ts`; `testApp` sets `request.actor` from the `x-test-user` header. Fakes:
- A recording `NotificationsPort` that stores every call and returns fake ids.
- A permissive fake policy, and one that throws 403, so you can prove denials are passed through and nothing is written.
- A fake time resolver that returns whatever result the test sets.

Required tests:
- Create returns 201, `pending`, id `A-102`; `enqueueForEvent` is called once with the transaction; `deliverPending` is called after it with tenant `A`.
- A body with `tenant: 'B'` gives 400 and no row is written.
- Ambiguous time gives 422 with `candidates` in the body and no row written. Nonexistent time gives 422.
- A policy denial on create gives 403 and no row and no enqueue.
- Approve moves `pending` to `approved` and enqueues one `decided` event.
- Approving again gives 200 `repeated: true` and no second enqueue.
- Two approvals started together with `Promise.all` give exactly one transition and one enqueue.
- Approve on seeded A-101 (unresolved) gives 409 `time_unresolved`. Reject on A-101 gives 200 `rejected`.
- On a resolved request (create one at A1), approve after reject gives 409 `not_pending`. On A-101, approve after reject also gives 409 `not_pending`, not `time_unresolved`.
- Clarify A-101 with `-04:00` stores `2026-11-01T05:30:00.000Z`, and a following approve succeeds. Clarify again gives 409.
- If `deliverPending` throws, the approval still stands and the response is still 200.
- `GET /requests` as a denied actor returns an empty list, not an error.

## Done when

- `npm run typecheck` and `npm test` pass.
- Every test above exists and fails if you break the rule it covers.
- You touched nothing outside `src/requests/`.
- You have replied with the report format in `AGENTS.md`.
