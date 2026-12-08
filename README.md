# Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/adty404/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/adty404/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's `token-radar-01` bounty. It reads a sealed DefiLlama snapshot, finds the protocols that record no token, ranks them by what a launch would be worth, and gives each one a farm plan with the cost and time of every step. Everything is computed from the snapshot's own figures; no protocol is named in the code.

## The model (radar-fit-3)

`implied value = value if launched x token odds`

- **Value if launched**: a Huber-weighted ridge regression of ln(market cap) on ln(TVL), sector and 7-day TVL growth, fitted on the snapshot's 128 traded tokens. The TVL elasticity comes out at 0.56: doubling TVL multiplies market cap by about 1.47, which is why a flat multiple overvalues the largest protocols.
- **Token odds**: a logistic ridge regression of "carries a token" over all 758 protocols, on ln(TVL), sector, category, time tracked (for a board row, its time with no token; flagged when no start date is on record) and 7-day growth. A name-family term is fitted as a control: the siblings of a tokened protocol are listed with its token, so without the control that listing habit leaks into the other terms. Board rows are scored as their own launch, with the control at 0. For a pre-token protocol the odds read as the share of protocols like it that carry a token of their own.
- **Every term is tested held out before it is kept.** Forward selection adds a candidate term only if it improves both of its fit's tests: leave-one-out median miss and rank correlation for value, 5-fold AUC and Brier score for odds. On this snapshot the value curve misses a held-out market cap by a median factor of 3.21, against 5.09 for one flat multiple; category and time tracked fail the value test and are dropped. The odds reach a held-out AUC of 0.83 and a Brier score of 0.165, against 0.248 for the base rate (0.77 and 0.193 before the family control).
- **Ranges**: 100 seeded bootstrap refits of both fits give each row a 10th-90th percentile value range and a 5th-95th percentile rank range.
- **Ledger**: every protocol in the snapshot is accounted for: 173 ranked, 128 with a traded token, 288 with a token on record but no market cap, 169 set aside with the reason.

The board is the 40-protocol watchlist plus the pre-token protocols below its $50M floor that pass the same rule. Protocols that fail it (bridges, liquid staking, exchange products, version markers, an inferred DefiLlama parent, or a name shared with a protocol whose token is on record) are set aside with the reason.

Each farm plan picks the cheapest of the protocol's largest chains, sizes the deposit at three times its break-even (fees against the model's payoff from a 7.5% community allocation shared pro rata to TVL), and lists every step with its cost and time. A verdict reads the result: **Farm** needs at least $5 per $1K after fees over 90 days and 30% odds, **Skip** is under $1.50 per $1K or 15% odds, and anything between, or with TVL down 15% in a week, is **Watch**. Large-TVL protocols mostly land on Skip: their allocation is shared across too much capital.

## Layout

- `main.ts`: the program. Runs the model, checks the board against the gate, writes `/output`.
- `dashboard/model.js`: the model, shared by `main.ts` and the page, so the page refits board.json from the raw snapshot and shows that they match.
- `dashboard/`: the static page (no network, no framework): a sortable, filterable board, a detail view per protocol showing how its value and odds are built, the model's fits and held-out tests, and the set-aside list. View state lives in the URL hash.
- `vendor/makefun-board.ts`: make.fun's dossier library, from the kit.
- `tools/shoot.mjs`: re-takes the four screenshots with headless Chrome.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
open out/dashboard/index.html
```

Implied values are the model's claims, not prices or predictions that a token will launch.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
