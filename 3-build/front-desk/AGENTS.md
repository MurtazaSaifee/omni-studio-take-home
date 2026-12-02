# Agent rules

Every agent working in this repo follows these rules. This file is committed at the repo root as `AGENTS.md`. Your brief tells you which module you own. When your brief and this file disagree, stop and ask.

## Before you start

- Read `fixtures/solution-architect/brief.md`, `src/contracts/`, and your own brief in full.
- Work only in your own git worktree and branch. In your worktree's `.env`, set your own database name in both `DATABASE_URL` and `MIGRATION_DATABASE_URL`. Migrations, seeding and test resets use the second one, so changing only the first would wipe another agent's database.
- The Postgres container is shared by every worktree and is already running. Do not run `npm start`, `npm run db:up`, `npm run verify` or any `docker compose` command. Use `npm run db:prepare`, `npm run typecheck` and `npm test` only.

## Scope

- Edit only the folder your brief names, and your own tests in it. QA edits only `test/acceptance/`.
- Never edit `src/contracts/`, `src/kernel/`, `prisma/`, `fixtures/`, `scripts/`, `src/app.ts` or `package.json`. If you need a change there, stop and report what you need and why.
- Do not import from another module's folder. Import only from `src/contracts/` and `src/kernel/`. Other modules reach you as dependencies that `src/app.ts` passes in. In your tests, use fakes that implement the contract.
- Do not add dependencies or change versions.

## Security rules

- Take tenant, role and locations only from `request.actor`. Never read them from the request body, query string or any header other than the identity hook's.
- Run every query on tenant data (requests, notifications, destinations) inside `withTenant(actor.tenantId, ...)`. Read the reference tables (tenants, locations, users) only through `kernel.reference`. No raw SQL outside `src/kernel/`.
- Check permissions only through `policy`. Return 404 for anything in another tenant and 403 for a wrong role or location inside the tenant.
- Approve and reject are POST only. No flag, header or field may skip a permission check, including "for the demo".
- Never use `legacy_alert_targets`. Recipients come from tenant, location and role.
- Never log, return or display config values, and never copy the `API_KEY` marker from `seed.json` anywhere. Do not log request bodies.

## Behaviour rules

- Resolve local times only through `time.resolveLocalTime`. Never default an offset or a zone. Ambiguous or nonexistent times are refused.
- Notification text comes from fixed templates. No AI model calls, no network calls, no real SMS or email.
- A repeated identical decision returns `repeated: true` and sends nothing.
- A failed delivery never changes or rolls back a request.

## Tests

- Write tests for the behaviour your brief lists, including the denials. A test must fail if the rule it covers is broken.
- Never weaken an existing test to make it pass: no loosening an exact assertion to a partial one, no skipping, no deleting. If you think a test is wrong, stop and report it.
- Before every commit, run `npm run typecheck` and `npm test`. Both must pass.
- Exception for the QA branch (`agent/qa`): before merge, only `npm run typecheck` must pass. Acceptance tests are expected to fail until the modules are merged. Before each commit, run them and confirm every failure is an HTTP status or body mismatch from an endpoint that is not wired yet (for example a 501 from a stub), never an import error, type error or crash in the test file itself. After the merge they must all pass without being edited to fit.

## Commits

- Small commits, one idea each, with a short plain message.
- Do not rewrite history, force push or change commit dates.
- Do not merge into `main`. The human lead merges.

## When you finish

Reply with:
1. What you built, file by file.
2. The test command you ran and its result.
3. Anything in your brief you did not do, and why.
4. Assumptions you made.
5. Questions for the lead.

Do not say a check passes unless you ran it in this session.
