# Repo structure

The repo is split by module, not by layer. Each module keeps its own routes, data access and tests in one folder, so parallel agents edit different folders and rarely meet in a merge.

## Layout

```
front-desk/
  AGENTS.md                       the agent rules file (same text as AGENT-RULES.md)
  README.md
  package.json                    exact versions pinned
  tsconfig.json                   strict
  docker-compose.yml              one Postgres container, port 54329, project name front-desk
  docker/initdb/                  creates app_user, the role the app connects as
  .env.example                    placeholders only; .env is gitignored
  fixtures/
    solution-architect/brief.md   Appendix A, committed before any code
    solution-architect/seed.json  Appendix B, committed before any code
    demo-identities.json          norole-a, loaded in dev and test only
  prisma/
    schema.prisma
    migrations/                   includes the RLS policies and app_user's grants
  scripts/
    seed.ts                       loads and validates the seed
    db-prepare.ts                 creates this worktree's database if missing, migrates, reseeds
    verify.sh                     one command: start db, migrate, seed, test
    check-ownership.sh            fails a branch that edits paths it does not own
  src/
    contracts/                    Zod schemas and TS types for every module
    kernel/                       config, logger, errors, withTenant
    identity/                     test-user hook
    policy/                       pure permission checks
    time/                         local time resolution
    requests/                     routes, service, repo, state machine
    notifications/                routes, service, repo, templates, stub delivery
    app.ts                        builds the Fastify app and wires the modules
    server.ts                     binds to 127.0.0.1
  test/
    isolation/                    RLS proofs (raw queries with and without tenant)
    acceptance/                   the brief's checks, end to end through the API
    security/                     boundary attacks (second QA agent, planned)
```

Each module's unit tests sit next to its code as `*.test.ts`.

## Who owns what

| Path | Owner | When |
|---|---|---|
| root config, `prisma/`, `src/contracts/`, `src/kernel/`, `src/app.ts`, `src/server.ts`, `scripts/`, `fixtures/`, `test/isolation/`, `AGENTS.md` | Me (human lead) | Before the agents start, on `main` |
| `src/identity/`, `src/policy/`, `src/time/` | Agent 1 | Parallel |
| `src/requests/` | Agent 2 | Parallel |
| `src/notifications/` | Agent 3 | Parallel |
| `test/acceptance/` | QA agent | Parallel, then runs after merge |
| `test/security/` | Second QA agent (planned, not in Part 3) | Parallel |

Agent 1 has three small folders because all three are pure functions with no database. Agents 2 and 3 each own one module with routes and data access.

## Contracts first

1. Commit `brief.md` and `seed.json`.
2. Commit the scaffold: package and TS config, Docker, Prisma schema and migrations, `kernel`, `contracts`, `app.ts` wiring with stub plugins, the seed loader and `AGENTS.md`.
3. Start all four agents at the same time, each on its own branch and git worktree. Nobody can change a contract after this point without asking me.

Agent 2 codes against `NotificationsPort` from `contracts` and tests with a small fake of it, so it never waits for Agent 3.

## Branches, worktrees and databases

| Agent | Branch | Database |
|---|---|---|
| Agent 1 | `agent/identity-policy-time` | `frontdesk_a1` |
| Agent 2 | `agent/requests` | `frontdesk_a2` |
| Agent 3 | `agent/notifications` | `frontdesk_a3` |
| QA agent | `agent/qa` | `frontdesk_qa` |
| `main` | | `frontdesk_dev` |

All databases live in the one Docker Postgres container. Each worktree's `.env` sets its own database name, so tests running at the same time never touch each other's data.

## Merge order

I review and merge each branch into `main` myself with `git merge --no-ff` (no rebase, so commit times stay as they happened), in this order: Agent 1, Agent 3, Agent 2, then the QA agent. Each merge must pass typecheck and the full test suite on `main` before the next one starts. The QA agent's acceptance tests fail until the modules are merged, then must pass without being edited to fit.

## Running it

`npm run verify` starts the database, applies migrations, loads the seed and runs all tests. It needs Docker and Node 22.
