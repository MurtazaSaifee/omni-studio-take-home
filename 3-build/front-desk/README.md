# Ember Table front desk (local stub)

Staff raise booking-change requests, a manager of that location approves or rejects them, and a notification stub records who was told what. Two tenants (Ember Table and Cedar Café), fictional data, everything local.

## Run

Needs Docker and Node 22 or later.

```bash
npm run verify
```

This installs dependencies, starts Postgres in Docker on port 54329, applies migrations, loads the seed, then runs typecheck and all tests.

To run the API afterwards: `npm start` (http://127.0.0.1:3000).

## Identity is a test stub

Send `x-test-user: <user id>` with each request. Tenant, role and locations come from that user's seed record, never from the request body. The stub only runs in development and test, and the server binds to 127.0.0.1.

| User | Tenant | Role | Locations | Notifications |
|---|---|---|---|---|
| `staff-a` | A | staff | A1, A2 | on |
| `manager-a1` | A | manager | A1 | on |
| `manager-a2` | A | manager | A2 | off |
| `manager-a3` | A | manager | A3 | on |
| `manager-b` | B | manager | B1 | on |
| `norole-a` | A | none (demo only) | A1 | on |

`norole-a` comes from `fixtures/demo-identities.json`, not from the client's seed. It exists for the missing-role check.

## Where things are

- Design: `../../1-architecture/`
- Rules every agent works under: `AGENTS.md`
- Tenant isolation: `prisma/migrations/0002_tenant_isolation/` and `test/isolation/`
