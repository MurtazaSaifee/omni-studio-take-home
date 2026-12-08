# Brief B03: the sample data can put a booking in the wrong time zone (agent-b03)

The seed validator accepts an A2 request whose `zone` is `Asia/Kolkata`, although the venue register says A2 is in `America/New_York`. The loader then works out the meaning of the local time with the request's zone, not the venue's. The checked-in `seed.json` is correct, so the bug only shows with bad data. Left in place, bad data could give a wrong instant and make a booking look ready for approval when it isn't.

## Setup

- Worktree `../wt-b03`, branch `agent/b03-seed-zone`, database `ft_b03`. The lead has already set them up and prepared the database.
- Read `AGENTS.md`, `scripts/seed.ts` and `test/seed.test.ts`.

## You own

`scripts/seed.ts`, `test/seed.test.ts`. Nothing else. Do not edit `fixtures/`. Build the bad seed inside the test from a copy of the real one.

## What to build

1. In `validateSeed`, refuse any request whose `zone` differs from its location's zone. The error names the request, both zones and the location.
2. In the loader, classify the local time with the location's zone, and store the location's zone. Never use `r.zone` to work out time.

## Done when

1. The venue register's time zone always wins.
2. A seed where an A2 request says `Asia/Kolkata` is refused before anything is written. Prove it: count the rows, run the failing reseed, and check the counts are unchanged.
3. The real New York A-101 still loads as `pending`, with an ambiguous time and no instant. The existing test covers this and must still pass unchanged.
4. Every existing test still passes, unchanged.
