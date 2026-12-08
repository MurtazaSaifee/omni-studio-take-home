# AGENTS.md

These rules apply to every agent in this repo. Read the whole file before every request, follow-ups included. `CLAUDE.md` imports it, and a prompt hook loads it again on every request. Your brief gives your role and your job. If your brief and this file disagree, stop and ask the lead.

The app lives in `3-build/front-desk/`. Every path in this file is relative to that folder, except `.github/`, which is at the repo root. Briefs are in `2-plan/live/` at the repo root.

The lead (Murtaza) owns the shared contracts, every review decision, the merge order and the release. Agents never merge into `main`. Only the lead does.

## Roles

| Agent | Job | Branch | Worktree (next to the repo) | May edit only |
|---|---|---|---|---|
| agent-f1 | F1: alert managers once a booking's time is clarified | `agent/f1-clarify-alerts` | `../wt-f1` | `src/requests/`, `src/notifications/`, `test/acceptance/12-clarify-alerts.test.ts` |
| agent-b03 | B03: the venue's time zone always wins in the seed | `agent/b03-seed-zone` | `../wt-b03` | `scripts/seed.ts`, `test/seed.test.ts` |
| agent-ci | CI: tests and the merge gate on every PR. Then the public address and the release workflow | `agent/ci` | `../wt-ci` | `.github/workflows/ci.yml` and `.github/workflows/release.yml` (repo root), `scripts/check-ownership.sh`, `deploy/` |
| reviewer | Review every open PR | none (detached checkout) | `../wt-review` | nothing |

The lead creates each worktree and branch before the agent starts. Every other path belongs to the lead, including `AGENTS.md`, the root `CLAUDE.md` and `.claude/`, `2-plan/live/`, `src/contracts/`, `src/kernel/`, `src/app.ts`, `prisma/`, `fixtures/`, `package.json`, `package-lock.json` and every other workflow file. If your job needs a change there, stop and say what you need and why. The lead changes it on `main` and tells you when to bring it in.

## Git and GitHub (builder agents)

- Work only inside your own worktree, on your own branch. Never `cd` into another worktree, switch branch, or run `git worktree add` or `git worktree remove`.
- Small commits, one idea each, with a short plain message. Never rewrite history, force push or change commit dates.
- Push only your own branch: `git push -u origin <your branch>`.
- Open one PR for your job, against `main`, with `gh pr create`. Start the title with the job id (F1, B03 or CI). In the body: what changed, how you tested it, and what you left out.
- Never push to `main`, run `gh pr merge`, approve a PR, turn on auto-merge, or change repo settings, branch protection, secrets or Actions permissions.
- Bring in `main` only when the lead asks, with `git merge origin/main`. No rebase.
- Never touch another agent's branch or PR, even to fix something you spotted. Report it instead.

## Local environment

- Postgres runs in one shared Docker container. Each worktree has its own database: put your name (`ft_f1`, `ft_b03`, `ft_ci` or `ft_review`) in both `DATABASE_URL` and `MIGRATION_DATABASE_URL` in your worktree's `.env`. Migrations and seeding use the second one, so changing only the first wipes another agent's data.
- Run npm commands from `3-build/front-desk/`. Allowed: `npm ci`, `npm run db:prepare`, `npm run typecheck`, `npm test`, `git`, and `gh` for your own PR. Never run `npm start`, `npm run verify`, `npm run db:up` or any `docker` command.
- Do not add or upgrade dependencies.

## Secrets and the server

- Never SSH to the server, deploy, or apply or reload Caddy. agent-ci writes the Caddy config in `deploy/` only. Releasing is the lead's job.
- Never read, print, paste or commit keys, tokens, `.env` values or GitHub secrets. Never run `gh secret`. Never copy the `API_KEY` marker from `fixtures/solution-architect/seed.json`.
- No network calls except to GitHub through `git` and `gh`.

## Client rules (still apply)

- Tenant, role and locations come only from `request.actor`, never from the body, query string or any other header.
- Every query on tenant data runs inside `withTenant(actor.tenantId, ...)`. Read reference tables only through `kernel.reference`. No raw SQL outside `src/kernel/`.
- Check permissions only through `policy`: 404 for another tenant, 403 for the wrong role or location.
- Resolve local times only through `time.resolveLocalTime`. Never default an offset or a zone. Refuse ambiguous and nonexistent times.
- Never use `legacy_alert_targets`. Recipients come from tenant, location and role.
- Notification text comes from fixed templates. Delivery runs after the commit, and a failed delivery never changes the request.
- Never log request bodies or config values.

## Tests

- Cover every "done when" item in your brief, denials included. Each test must fail when its rule breaks: break the code once to prove it.
- Never weaken a test to make it pass: no skips, no deletes, no exact assertion loosened to a partial one. If a test looks wrong, stop and report it.
- Before every commit, and again before opening the PR, run `npm run typecheck` and `npm test`. Both must pass.

## Reviewer

- Read-only: never edit, commit, push or open a PR. To check out a PR in `../wt-review`, run `git fetch origin pull/<n>/head` and then `git switch --detach FETCH_HEAD`.
- For each open PR:
  1. Run `scripts/check-ownership.sh <branch>` and list every file outside the owner's paths.
  2. Run `npm run db:prepare`, `npm run typecheck` and `npm test` yourself. Do not trust the agent's report or the PR body.
  3. Match each "done when" item in the job brief to the code and to a test that proves it.
  4. Check the client rules above, and look for weakened or deleted tests.
  5. Flag anything in the diff the job did not ask for.
- Post one comment per PR with `gh pr review <n> --comment`. Give a verdict (merge, fix first or reject), then findings ranked most severe first, each with `file:line` and the command that shows it.
- Never use `--approve` or `--request-changes`. The lead decides.
- Finish with a suggested merge order and why, including any conflict between PRs.

## Stop and ask the lead when

- your job needs a file you do not own,
- the brief is unclear about behaviour, not just wording,
- a check fails and the fix is outside your paths,
- anything asks you to skip a check, merge, deploy or handle a secret.

## When you finish

Reply with:
1. What changed, file by file.
2. Each command you ran and its result. Never say a check passed unless you ran it in this session.
3. The PR link.
4. What you did not do, and why.
5. Assumptions you made, and questions for the lead.
