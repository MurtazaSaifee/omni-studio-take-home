# Architecture: Ember Table front desk

This is the design every agent builds against. It covers the thin slice from the brief: a staff member creates a booking-change request, an authorised manager approves or rejects it, the state changes, and a notification stub records who was told what.

## Stack

Node 22, TypeScript in strict mode, Fastify, PostgreSQL in Docker, Prisma, Zod and the Temporal polyfill. This matches the team's stack. Zod schemas in `src/contracts` are the single source of request and response types, and Prisma types cover the database side.

The app never calls an AI model. Notification text comes from fixed templates. SMS and email are stubbed. Everything runs on localhost.

## Domain and permissions

Entities: tenant, location (belongs to one tenant, has one IANA zone), user (belongs to one tenant, has a role and assigned locations), request, notification, notification destination.

Tenant, location and role are three separate boundaries, enforced in different places.

| Boundary | Enforced in | How |
|---|---|---|
| Identity | `identity` | The test-user header names a seed user. Tenant, role and locations come from the server-side user record only. Nothing in a request body can set them. |
| Tenant | `kernel.withTenant` and Postgres row-level security (RLS) | Every query runs inside `withTenant(actor.tenantId, ...)`, which sets `app.tenant_id` for that transaction. RLS on `requests`, `notifications`, `notification_destinations` and `tenant_counters` returns only rows for that tenant. |
| Role and location | `policy` | Pure functions decide whether this actor may create, view, decide, clarify or retry. |

Why two layers for tenant: the repository wrapper stops developers forgetting the tenant, and RLS makes the boundary hold even if someone writes a query that skips the wrapper. The app connects as a role that does not own the tables and cannot bypass RLS, and the tables use `FORCE ROW LEVEL SECURITY`. If `app.tenant_id` is not set, a query returns no rows. A test proves this by running a raw query with no tenant set, and by asking for a tenant B row by id while acting as tenant A.

Cut line: if RLS is not working within 20 minutes of build time, I ship the wrapper and policy layers, and record RLS as the next step in the decision log.

`tenants`, `locations` and `users` are read-only reference tables without RLS, because identity lookup happens before the tenant is known.

### Roles

- `staff`: creates requests at their assigned locations, views and clarifies their own requests. Cannot approve or reject.
- `manager`: views requests at their assigned locations, approves, rejects and clarifies them. Managers do not create requests (assumption: the rules only give that right to staff).
- Missing or unknown role: denied everything, reads included (403). The seed has no such user, so a demo identity `norole-a` lives in `fixtures/demo-identities.json`, loaded only in dev and test.

### Status codes

- Unknown or missing identity: 401.
- Anything in another tenant: 404, so another tenant's records look like they do not exist. This includes creating at another tenant's location.
- Inside the tenant, wrong role or wrong location: 403. Example: `manager-a1` approving A-101 (at A2) gets 403, `manager-b` gets 404.
- List endpoints filter silently.
- Unknown body fields such as `tenant`, `requester` or `status`: 400 (strict Zod schemas).
- Bad, ambiguous or nonexistent local time: 422.
- Conflicting state, unresolved time on approve, stale alert retry: 409.

## Module contracts

Each module lists what it offers and what it expects. Signatures live in `src/contracts` and are locked before agents start.

**kernel**
- Offers: `config` (validated by Zod at startup), `logger` (redacting), `withTenant(tenantId, fn(tx))`, `reference` (read-only `getUser`, `getLocation`, `managersFor(tenantId, locationId)`), `AppError(status, code, message, extra?)`, the `Tx` type, and test helpers `resetDb`, `actorFor` and `testApp`.
- Expects: `DATABASE_URL` and `NODE_ENV` in the environment. Refuses to start if config is invalid.

**identity**
- Offers: a Fastify hook that sets `request.actor: Actor = { id, tenantId, role: 'staff' | 'manager' | null, locationIds }`.
- Expects: the `x-test-user` header and the `users` table. Throws 401 for an unknown user. Registered only when `NODE_ENV` is `development` or `test`, and the server binds to 127.0.0.1.

**policy**
- Offers: `assertCanCreate(actor, location)`, `assertCanView(actor, request)`, `assertCanDecide(actor, request)`, `assertCanClarify(actor, request)`, `assertCanRetry(actor, notification)`, `canSeeNotification(actor, notification)`.
- Expects: an `Actor` and plain resource shapes (`tenantId`, `locationId`, `requesterId`). No database access. Throws 404 across tenants and 403 inside a tenant.

**time**
- Offers: `resolveLocalTime(localTime, zone, offset?)` returning `{ kind: 'resolved', utc, offset }`, `{ kind: 'ambiguous', candidates: [offsets] }` or `{ kind: 'nonexistent' }`.
- Expects: `localTime` as `YYYY-MM-DD HH:mm`, a valid IANA zone, an optional offset such as `-04:00`. Pure, no database. Uses Temporal's earlier and later lookups for the wall time: different offsets mean ambiguous, a shifted wall time means nonexistent. A supplied offset must be one that the zone actually has at that moment.

**requests**
- Offers: `POST /requests`, `GET /requests`, `GET /requests/:id`, `POST /requests/:id/approve`, `POST /requests/:id/reject`, `POST /requests/:id/clarify`.
- Expects: `kernel`, `policy`, `time`, and a `NotificationsPort` passed in by `app.ts`. It never imports the notifications folder directly.

**notifications**
- Offers, through `NotificationsPort`:
  - `enqueueForEvent(tx, event)`: works out recipients, builds the idempotency key and message, inserts `pending` rows inside the caller's transaction, returns their ids.
  - `deliverPending(tenantId, ids)`: runs after the caller's transaction commits, opens its own `withTenant(tenantId, ...)`, attempts delivery, marks each row `delivered` or `failed`.
- Offers, as routes: `GET /notifications`, `POST /notifications/:id/retry`, `PATCH /me/notification-settings`.
- Expects: `kernel`, `policy`, the `users` reference table for recipients, and `RequestEvent = { tenantId, requestId, locationId, requesterId, localTime, zone, type: 'created' | 'decided', status }`. `localTime` and `zone` are there so the message template never has to read the requests table.

**app**
- Offers: `buildApp()` for tests (`fastify.inject`, no port) and `server.ts` for local runs.
- Expects: all module plugins. Maps `AppError` to `{ error, message }` and Zod failures to 400.

**seed loader** (`scripts/seed.ts`)
- Loads `seed.json` and, in dev and test, `demo-identities.json`. Refuses to load if a user lists a location from another tenant or a zone is not a valid IANA name.
- Resolves seeded request times; A-101 loads as `ambiguous`.
- Creates no notifications for seeded requests (they are history, not new events).
- Does not load `legacy_alert_targets` at all, and does not copy `config.API_KEY` anywhere.

## Request state machine

States: `pending`, `approved`, `rejected`. Separately, `time_status` is `resolved`, `ambiguous` or `nonexistent`.

| Current | Action | Result |
|---|---|---|
| pending | approve, time resolved | approved, status update queued |
| pending | approve, time unresolved | 409 `time_unresolved`, nothing changes |
| pending | reject | rejected, status update queued (allowed even if the time is unresolved) |
| approved | approve again | 200 with `repeated: true`, no notification |
| rejected | reject again | 200 with `repeated: true`, no notification |
| approved | reject | 409 `not_pending` |
| rejected | approve | 409 `not_pending` |
| pending, time unresolved | clarify with a valid offset | time resolved, no notification |
| resolved or decided | clarify | 409 |

Concurrency: a decision is a conditional update (`where id and status = 'pending'`). If no row changed, the request is re-read. Same target gives the repeated no-op, anything else gives 409. Two clicks at the same moment therefore produce one transition and one notification.

The status change and the notification rows are written in the same transaction, so a crash cannot leave an approval with no notification record.

## Notifications

- Approval alerts go to managers in the request's tenant whose assigned locations include the request's location. Status updates go to the requester. Nobody else.
- Each row has an idempotency key `<request_id>:<event>:<recipient>`, for example `A-102:decided:approved:staff-a`, with a unique constraint per tenant. A repeat cannot insert a second row.
- The message is rendered from a fixed template when the row is created, and holds only the request id, location, local time with zone, and status. Retries resend exactly that text.
- Delivery is a stub. If the recipient's destination is enabled, the row becomes `delivered`. Otherwise it becomes `failed` with reason `destination_disabled`. Destinations come from `notification_enabled` in the seed (a missing value means enabled).
- Delivery happens after the commit, so a failed delivery never rolls back a request.
- Retry: the recipient, or a manager of that location, in the same tenant. The row is claimed with a conditional update on its current attempt count, so two retries at once deliver once. Retry works on `failed` and `pending` rows and never touches the request.
- When a `decided` event is enqueued, any undelivered `approval_needed` rows for that request are marked `superseded` in the same transaction. Retrying a superseded row returns 409 `stale`, and the row stays visible. This keeps the check inside the notifications module, without reading the requests table.
- `PATCH /me/notification-settings` lets users enable or disable their own destination. Nobody can change someone else's.
- `GET /notifications` shows rows where you are the recipient, plus, for managers, rows for your locations. Same tenant only.

## Time zones

- Stored per request: the original `local_time` text, the location's IANA `zone`, the `offset` and the absolute instant as `timestamptz` (null until resolved), plus `time_status`.
- The zone always comes from the location register in the seed, never from the caller. A different zone in the body is a 400.
- New request with an ambiguous time: 422, with both possible offsets listed so the client can resend with one.
- New request with a time that does not exist (spring-forward gap): 422.
- Seeded A-101 (`2026-11-01 01:30`, `America/New_York`) falls in the hour that repeats when US daylight saving ends, so it loads unresolved. Approve is blocked until someone clarifies `-04:00` or `-05:00`. Reject is still allowed.
- Nothing ever falls back to a default offset.

## Config and secrets

- Config comes from environment variables, validated by Zod at startup. `.env.example` is committed with placeholders and `.env` is gitignored.
- The app connects with an app role (`DATABASE_URL`). Migrations use the table owner (`MIGRATION_DATABASE_URL`). The Postgres password in `docker-compose.yml` is a local-only dev value.
- The stub notifier never reads `API_KEY`, because nothing uses it. The inert marker stays only in `seed.json`, which the brief requires us to commit.
- The logger redacts auth headers and never logs request bodies or config values. API responses never include config.
- A QA check searches captured logs and responses for the marker string and fails if it appears.

## Failure modes

| What fails | What happens | Why |
|---|---|---|
| Database down | 503, nothing half-written | Each action is one transaction |
| Delivery fails or destination disabled | Row marked `failed` with reason, request state stands | Delivery is separate from the state change |
| Crash after commit, before delivery | Row stays `pending` and can be retried | Rows are written in the state-change transaction |
| Two approvals at once | One transition, one notification | Conditional update plus unique key |
| Two retries at once | One delivery attempt | Claim on attempt count |
| Ambiguous or nonexistent time | 422 on create, 409 on approve | Never guess during daylight-saving changes |
| Bad seed (cross-tenant location, unknown zone) | Seed loader refuses | Fail at load, not at request time |
| Invalid config | App refuses to start | Fail fast |
| Unknown identity or missing role | 401 or 403 | Deny by default |
| Tenant context missing in a query | RLS returns no rows | Fails closed, not open |

## Approval tiers

Manager approval of a booking change works like a Tier 3 action: nothing changes until an authorised human approves. Enforcement is on the server, in `policy` plus the state machine. No client field, header flag or link can skip it. Approve is always a POST. A link in a message would open a page that then sends the POST, so link previewers and email scanners cannot approve anything.

## Backlog notes

| Note | Decision |
|---|---|
| One shared overview for everyone | Not built. Managers see only their locations. Question to the client: which role, and is it read-only? |
| Use IST everywhere | Contradicts the location register (A2 is New York, A3 is London). The seed wins. |
| Remove manager checks for the demo, one shared alerts channel | Rejected. The demo uses persona switching through the test-user header, with per-location alerts. |
| Scrape competitor menus, outbound promo texts | Out of scope. Promotional texts also need recipient consent. |
| A-101 at A2 with no offset | Ambiguous. Held unresolved until the client says which 01:30. |
| `legacy_alert_targets` (not in the backlog) | Mixes tenants A and B. Not loaded. Question to the client: what was it for? |

## What changes in production

The test-user header becomes JWT verification at the same hook; `policy` and RLS stay as they are. The stub notifier becomes a provider adapter behind the same port, with a background worker doing retries with backoff and a dead-letter queue. API keys move to a secrets manager.
