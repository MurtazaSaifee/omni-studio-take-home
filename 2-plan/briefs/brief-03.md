# Brief 03: notifications (Agent 3)

You are building the notifications module for the Ember Table front desk, a local service where staff raise booking-change requests and managers approve them. A notification stub records who was told what. Packages WP-09, WP-10 and WP-11.

## Setup

- Branch `agent/notifications`, in your own git worktree.
- `cp .env.example .env`, then change the database name from `frontdesk_dev` to `frontdesk_a3` in both `DATABASE_URL` and `MIGRATION_DATABASE_URL`. The app refuses to start if they differ.
- `npm ci`, then `npm run db:prepare` (migrates and seeds your database).
- Read `AGENTS.md`, `fixtures/solution-architect/brief.md`, `src/contracts/notifications.ts`, `src/contracts/policy.ts`, everything in `src/kernel/`, and the `Notification` and `NotificationDestination` models in `prisma/schema.prisma`.

## You own

`src/notifications/`. Nothing else. Its stub `index.ts` exports `createNotifications(): NotificationsPort` and a default Fastify plugin that takes `NotificationsDeps` (`policy`) as options. Keep both exports.

Status codes and response shapes are fixed by the table at the top of `src/contracts/notifications.ts`. Every route returns rows mapped to `NotificationDto` (snake_case: `recipient`, `request_id`, `location`, ISO times). Never return raw Prisma rows.

You never import the requests or policy code. Policy reaches you through `NotificationsDeps`. In your tests, pass a fake.

## WP-09 `enqueueForEvent(tx, event)`

Runs inside the caller's transaction. Use `tx` for every write; do not open your own transaction.

1. Recipients:
   - `created` event: kind `approval_needed`, to every user returned by `reference.managersFor(event.tenantId, event.locationId)`.
   - `decided` event: kind `status_update`, to `event.requesterId` only.
   - Nobody else, ever. `legacy_alert_targets` is not in the database and must not be recreated.
2. Idempotency key per recipient: `<requestId>:<event>:<recipient>`, where event is `created`, `decided:approved` or `decided:rejected`. Insert with `tx.notification.createManyAndReturn({ data, skipDuplicates: true })`, which skips rows whose key already exists. Do not insert and catch a unique-key error: in Postgres that aborts the caller's whole transaction.
3. Message from a fixed template in `src/notifications/templates.ts`. No AI model calls, no free text. Only these fields:
   - `approval_needed`: "Booking change {requestId} at {locationId} for {localTime} ({zone}) needs your approval." All fields come from the `RequestEvent`; never read the requests table.
   - `status_update`: "Your booking change {requestId} was {status}."
4. New rows start as `pending` with `attempts: 0`.
5. On a `decided` event, mark every `approval_needed` row for that request that is `pending` or `failed` as `superseded`.
6. Return the ids of the rows inserted by this call.

## WP-10 Delivery and retry

**`deliverPending(tenantId, ids)`**
- Runs after the caller's transaction has committed. Open your own `withTenant(tenantId, ...)`.
- For each `pending` row with `attempts = 0`: claim it with a conditional update that sets `attempts` to 1 (`where id and attempts = 0`). Then run the delivery step: `delivered` if the recipient's `NotificationDestination` is enabled, otherwise `failed` with reason `destination_disabled`.
- Only claims change `attempts`. The delivery step sets status and reason only.
- Never touch the requests table. Never throw because a delivery failed.

**`POST /notifications/:id/retry`**
1. Load inside `withTenant(actor.tenantId, ...)`. Not found: 404.
2. `policy.assertCanRetry(actor, notification)`.
3. `superseded`: 409 `stale`. `delivered`: 409 `not_retryable`.
4. Claim the row: set `attempts` to the value you read plus 1, `where id and attempts = <value you read>`. If no row changed, another retry won: return the current row.
5. Run the same delivery step (status and reason only) and return the updated row as a `NotificationDto` with 200.

## WP-11 Log and settings

- **`GET /notifications`**: rows in the actor's tenant where `policy.canSeeNotification(actor, row)` is true. Filter silently.
- **`PATCH /me/notification-settings`** with strict body `{ enabled: boolean }`: sets the actor's own destination and returns 200 with `{ enabled }`. There is no route that changes another user's destination.

## Tests you must write

Use Vitest, next to the code. Use `resetDb()`, `testApp(...)` and `actorFor(userId)` from `src/kernel/testing.ts`, and a fake policy (permissive, and one that throws 403).

- A `created` event at A2 makes exactly one row, `approval_needed` for `manager-a2`. At A1 it makes one row for `manager-a1`. `manager-b` never gets a row for a tenant A event.
- The same event enqueued twice makes one row per recipient.
- A `decided:approved` event makes one `status_update` row for the requester, and marks the request's undelivered `approval_needed` rows `superseded`.
- Message text matches the template exactly and contains no other fields.
- `deliverPending` for `manager-a2` (destination disabled in the seed) gives `failed`, `destination_disabled`, `attempts: 1`.
- After `PATCH /me/notification-settings` as `manager-a2` with `enabled: true`, retry gives `delivered` and `attempts: 2`.
- Two retries of the same row started together with `Promise.all` give exactly one more attempt.
- Retrying a `superseded` row gives 409 `stale`; a `delivered` row gives 409 `not_retryable`.
- A policy denial on retry gives 403 and the row is unchanged.
- `GET /notifications` returns only rows the fake policy allows.
- The settings body `{ enabled: true, userId: 'manager-a1' }` gives 400.

## Done when

- `npm run typecheck` and `npm test` pass.
- Every test above exists and fails if you break the rule it covers.
- You touched nothing outside `src/notifications/`.
- You have replied with the report format in `AGENTS.md`.
