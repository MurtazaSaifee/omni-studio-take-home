# Scaling from 3 agents to 100

Three things keep the plan working as the agent count grows. Each agent sees a small context. Contracts are locked before agents start. Merges are gated by automated test suites, not by trust in the agent's report.

## Small context per agent

An agent that reads the whole repo is slower, costs more and drifts. Each agent gets only:
- its brief,
- `AGENTS.md`,
- the contract files it implements or consumes,
- its own folder.

It never needs another module's code, because other modules reach it through contracts and fakes. As the repo grows, an agent's context stays the same size, since its package stays the same size. A package that cannot be briefed in about one page is too big and gets split.

Long sessions fail on context, not on model ability, so a package is sized to finish in one session. If an agent runs past its time or token budget, or repeats the same failing step, it is stopped and the package is re-briefed, not left to loop.

## Contracts locked first

Parallel work only holds if nobody changes the ground under the other lanes. So every wave starts with a contract step on `main`, owned by me: types, Zod schemas, ports, migrations and shared wiring. Then the agents fan out.

A contract change during a wave is a request to me, not an edit. In this slice each contract change is its own commit on `main`. At larger scale, contracts also need an explicit version and contract tests per consumer, so a change shows exactly which packages it breaks. At 100 agents this is the main thing that stops agents silently disagreeing about a shape.

## Gated merges

An agent saying "all tests pass" is not evidence. The merge gate runs on every branch:
- typecheck,
- the package's own tests,
- contract tests,
- the acceptance suite,
- the RLS isolation tests,
- the security suite,
- the ownership check (only owned paths edited),
- a secret scan,
- a check that no test was weakened or deleted.

A branch merges only when the whole gate is green on top of the current `main`.

## What changes at each size

| | 3 to 4 agents (this slice) | About 20 agents | About 100 agents |
|---|---|---|---|
| Package size | One module per agent | One package per agent, roughly a few hundred lines | Same, more packages per module |
| Contracts | Locked once, by me | Locked per wave, versioned | Versioned with contract tests per consumer; changes batched between waves |
| Briefs | Written by me | Drafted from a template by Developer 3, approved by me | Template plus a planner agent that splits packages under locked contracts; I approve the split, developers approve the briefs |
| Merging | I merge one at a time | Merge queue, one at a time, Developer 1 runs it | Batched merge queue that tests several branches together and splits the batch on failure |
| QA | Self-tests plus one QA agent | Two QA agents (spec and security) per wave | Two QA agents per lane; flaky tests quarantined automatically |
| Human review | I review every diff | Developers do first pass, I review every boundary diff and every final merge | Review by risk tier (below) |
| Environments | One Docker Postgres, one database per worktree | Same | Short-lived sandbox per agent with its own database |
| Tracking | ORCHESTRATION table by hand | Agent inventory: owner, purpose, brief version, eval set | Same, plus token cost and time per package, and rework rate per brief |

## Review by risk tier at 100 agents

I cannot read 100 diffs a day line by line, and pretending to would make review weaker, not stronger. So review follows risk:
- **Boundary diffs** (contracts, kernel, migrations, identity, policy): always me, line by line.
- **Module logic:** QA agent pre-review, then a developer's first pass, then my final approval from the summary and the gate results.
- **Test scaffolding and docs:** QA agent pre-review and the gate, with a developer spot-checking a sample.

Every agent-written diff still goes through this loop. None merges outside it.

## What breaks first

- **Merge queue throughput.** Fixed by batching and by keeping packages small.
- **Flaky tests.** At 100 branches a 1% flake rate blocks something every hour. Flaky tests are quarantined and owned by Developer 2.
- **Brief quality.** A vague brief costs one agent run. A vague brief template costs a hundred. Rework rate per brief tells us which ones to fix.
- **Cost.** Each package has a token and time budget, and the inventory tracks both.
