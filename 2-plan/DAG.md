# Dependency graph

Which packages run in parallel lanes and where they join. Package details are in [WORKPLAN.md](WORKPLAN.md).

```mermaid
flowchart LR
  WP00[WP-00 scaffold + contracts] --> WP01[WP-01 RLS]
  WP00 --> WP02[WP-02 seed + merge gate]
  WP01 --> J0{{J0 contracts locked}}
  WP02 --> J0

  J0 --> WP03[WP-03 identity]
  J0 --> WP04[WP-04 policy]
  J0 --> WP05[WP-05 time]
  J0 --> WP06[WP-06 create/list/get] --> WP07[WP-07 decide] --> WP08[WP-08 clarify]
  J0 --> WP09[WP-09 enqueue] --> WP10[WP-10 delivery + retry] --> WP11[WP-11 log + settings]
  J0 --> WP12[WP-12 acceptance suite]
  J0 -.-> WP13[WP-13 security suite, cut from Part 3]

  WP03 --> J1{{J1 integration on main}}
  WP04 --> J1
  WP05 --> J1
  WP08 --> J1
  WP11 --> J1
  WP12 --> J1

  J1 --> WP14[WP-14 evidence] --> J2{{J2 human release gate}}

  J2 --> WP15[WP-15 JWT identity]
  J2 --> WP16[WP-16 delivery worker]
  J2 --> WP17[WP-17 provider adapters]
  J2 --> WP18[WP-18 approval page]
```

## Lanes

| Lane | Packages | Owner | Starts after | Runs in parallel with |
|---|---|---|---|---|
| Foundation | WP-00, WP-01, WP-02 | Lead | Nothing | Nothing. Everything waits for J0 |
| A | WP-03, WP-04, WP-05 | Agent 1 | J0 | B, C, D |
| B | WP-06, WP-07, WP-08 | Agent 2 | J0 | A, C, D |
| C | WP-09, WP-10, WP-11 | Agent 3 | J0 | A, B, D |
| D | WP-12 (WP-13 planned, cut from Part 3) | QA agent | J0 | A, B, C |
| Integration | WP-14 | Lead | J1 | Nothing |

Inside Lane A the three packages do not depend on each other, so at larger scale they become three agents. Lanes B and C are chains because each step builds on the previous one in the same folder.

## Joins

- **J0, contracts locked.** The scaffold, RLS and seed are on `main`. From here every lane codes against `src/contracts/` and nothing else, which is why the lanes can run at the same time. Lane B uses a fake `NotificationsPort` and fake policy; Lane C uses a fake policy. No lane waits for another.
- **J1, integration.** I merge in the order A, C, B, D. Each merge must pass typecheck and the full suite on `main` before the next. This is where the fakes are replaced by the real modules, and where the acceptance suite turns from red to green.
- **J2, release gate.** `npm run verify` and every command in `EVIDENCE.md` pass on a fresh clone, and I have reviewed every merged diff.

## Critical path

WP-00 → WP-01 → J0 → WP-06 → WP-07 → WP-08 → J1 → WP-14 → J2.

The foundation is the part I cannot hand off: contracts and RLS decide whether the lanes can run in parallel at all. Lane B is the longest lane, so it is the one I watch for overruns. If RLS hits its 20-minute cut line, WP-01 ships as the wrapper only and the path does not move.
