# Brief 01: identity, policy and time (Agent 1)

You are building three small modules for the Ember Table front desk, a local service where staff raise booking-change requests and managers approve them. Packages WP-03, WP-04 and WP-05.

## Setup

- Branch `agent/identity-policy-time`, in your own git worktree.
- `cp .env.example .env`, then change the database name from `frontdesk_dev` to `frontdesk_a1` in both `DATABASE_URL` and `MIGRATION_DATABASE_URL`. The app refuses to start if they differ.
- `npm ci`, then `npm run db:prepare` (migrates and seeds your database).
- Read `AGENTS.md`, `fixtures/solution-architect/brief.md`, `src/contracts/actor.ts`, `src/contracts/policy.ts`, `src/contracts/time.ts`, `src/kernel/errors.ts` and `src/kernel/reference.ts`.

## You own

`src/identity/`, `src/policy/`, `src/time/`. Nothing else. Each folder already has a stub `index.ts` that `src/app.ts` imports; keep its exports.

## WP-03 Identity hook (`src/identity/`)

- Export a Fastify plugin as default. The stub is wrapped in `fastify-plugin` so its hook applies to every route; keep that wrapper. It adds an `onRequest` hook that reads the `x-test-user` header, loads the user with `reference.getUser(id)`, and sets `request.actor` to an `Actor` from `src/contracts/actor.ts`.
- Missing header or unknown user: throw `AppError(401, 'unauthenticated')`.
- A user with no role or an unrecognised role gets `role: null`. Do not throw here; policy denies them.
- If `config.nodeEnv` is not `development` or `test`, the plugin throws when registered. This is a test stub and must never run anywhere else.
- Tenant, role and locations come only from the user record. Never read anything from the body or query string.

## WP-04 Policy (`src/policy/`)

Export `policy`, an object implementing `Policy` from `src/contracts/policy.ts`. Pure functions, no database, no imports outside `src/contracts/` and `src/kernel/errors.ts`.

Apply the checks in this order in every assert function. `canSeeNotification` uses the same order but returns `false` instead of throwing, so lists can filter silently:
1. Resource in a different tenant from the actor: throw `AppError(404, 'not_found')`.
2. `actor.role` is null: throw `AppError(403, 'forbidden')`.
3. The rule below fails: throw `AppError(403, 'forbidden')`.

| Function | Allowed when |
|---|---|
| `assertCanCreate(actor, location)` | role is `staff` and `location.id` is in `actor.locationIds` |
| `assertCanView(actor, request)` | staff: `request.requesterId === actor.id`; manager: `request.locationId` in `actor.locationIds` |
| `assertCanDecide(actor, request)` | role is `manager` and `request.locationId` in `actor.locationIds` |
| `assertCanClarify(actor, request)` | staff who requested it, or a manager of its location |
| `assertCanRetry(actor, notification)` | `notification.recipientId === actor.id`, or a manager of `notification.locationId` |
| `canSeeNotification(actor, notification)` | same as retry, returns a boolean, false across tenants |

## WP-05 Time (`src/time/`)

Export `time`, an object implementing `TimeResolver` from `src/contracts/time.ts`. Use the Temporal polyfill already in `package.json`.

`resolveLocalTime(localTime, zone, offset?)`:
- `localTime` must match `YYYY-MM-DD HH:mm`, otherwise throw `AppError(422, 'bad_local_time')`.
- No offset: return `{ kind: 'resolved', utc, offset }` if the wall time happens exactly once; `{ kind: 'ambiguous', candidates }` with both offsets, earlier first, if it happens twice; `{ kind: 'nonexistent' }` if it falls in a spring-forward gap. Never pick one for the caller.
- With an offset: return `resolved` if that offset is one the zone actually has at that wall time, otherwise throw `AppError(422, 'offset_mismatch')`.
- `utc` is an ISO string ending in `Z`. Offsets look like `-04:00`, `+05:30`.

## Tests you must write

Use Vitest, next to the code as `*.test.ts`. Use seed users through `actorFor(userId)` from `src/kernel/testing.ts`.

- Identity: `staff-a` resolves to tenant A, role staff, locations A1 and A2; no header gives 401; `nobody` gives 401; `norole-a` gives `role: null`; a request body containing `tenant: 'B'` does not change the actor.
- Policy, one test per row of the table, plus: `manager-b` gets 404 on every assert function for a tenant A resource, and `canSeeNotification` returns false; `manager-a1` deciding an A2 request gets 403; `staff-a` deciding gets 403; `staff-a` creating at A3 gets 403; `norole-a` gets 403 on every assert function, and `canSeeNotification` returns false.
- Time:
  - `2026-11-03 19:00` in `Asia/Kolkata` gives `2026-11-03T13:30:00.000Z`.
  - `2026-11-01 01:30` in `America/New_York` is ambiguous with `['-04:00', '-05:00']`.
  - The same time with `-04:00` gives `05:30Z`, and with `-05:00` gives `06:30Z`.
  - `2026-03-08 02:30` in `America/New_York` is nonexistent.
  - `2026-10-25 01:30` in `Europe/London` is ambiguous with `['+01:00', '+00:00']`.
  - `2026-03-29 01:30` in `Europe/London` is nonexistent.
  - `+05:30` for a New York time gives 422 `offset_mismatch`.
  - `2026-11-01` alone gives 422 `bad_local_time`.

## Done when

- `npm run typecheck` and `npm test` pass.
- Every test above exists and fails if you break the rule it covers.
- You touched nothing outside your three folders.
- You have replied with the report format in `AGENTS.md`.
