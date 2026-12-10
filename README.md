# Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/adty404/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/adty404/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's `token-radar-01` bounty. It reads a sealed DefiLlama snapshot, finds the protocols that record no token, ranks them by what a launch would be worth, and gives each one a farm plan with the cost and time of every step. Everything is computed from the snapshot's own figures; no protocol is named in the code.

## The model (radar-fit-5)

`implied value = value if launched x token odds`

- **Peers**: the board is ranked against the 348 protocols that pass the watchlist rule's tests and have no tokened sibling, token or not. Bridges, liquid staking and exchange products are priced in another regime, so they never rank and never fit the curve. A protocol that shares its name's first word with another whose token is on record is left out too: a token a family shares prices the family, not one member's TVL, and the board already sets such namesakes aside, so the fits see the same population they score.
- **Value if launched**: a Huber-weighted ridge regression of ln(market cap) on ln(TVL) and category, fitted on the 86 peers whose token trades. The TVL slope is 0.36 ± 0.09: doubling TVL multiplies market cap by about 1.28, which is why one flat multiple overvalues the largest protocols.
- **Token odds**: a logistic ridge regression of "records a token" over the 348 peers, on category, years listed (capped at 3, flagged where no date is on record), 7-day growth and main chain (the first-listed chain, a column for each chain that is the main chain of 20 or more peers).
- **Every term is tested out of sample before it is kept.** Forward selection adds a candidate only if it lowers the held-out error of two tests by at least 0.5%: leave-one-out (5-fold for odds), and walk-forward, where the protocols listed earlier predict those listed later. A placebo term (another row's growth) is offered to both fits and rejected by both.
  - Value: the median miss on a held-out market cap is x3.38 leave-one-out and x2.10 walk-forward, against x4.42 and x4.33 for one flat multiple. Growth, years listed and main chain fail and are dropped.
  - Odds: the Brier score is 0.173 k-fold and 0.168 walk-forward (AUC 0.82 and 0.69), against 0.248 and 0.295 for the base rate. TVL size fails on these peers and is dropped.
- **Range honesty**: each row's P25-P75 and P10-P90 bands are quantiles of the leave-one-out errors. On the 43 latest-listed tokens they never saw, 56% fall inside P25-P75 and 79% inside P10-P90, against the stated 50% and 80%. The page plots every comp's real cap over its leave-one-out prediction against the bands, so the hits can be counted by eye (44 of 86 inside P25-P75).
- **Sandbox**: the page shows each candidate term's two held-out tests with a switch beside it, so a reader can turn any term on or off in either fit; the Model sandbox tab then compares the result. Both models refit on the snapshot in the page and face the same held-out tests, side by side with the fitted model, and the reader's top 10 shows how the ranking moves. Adding the placebo to the value fit, for one, improves leave-one-out a little and loses walk-forward, which is why a term must win both.
- **Ranges**: 100 seeded bootstrap refits give each row a rank range and each coefficient its standard error.
- **Ledger**: all 758 protocols are accounted for: 173 ranked (40 watchlist, 133 early), 128 with a traded token, 288 with a token on record but no price, 169 set aside with the reason. The cover names the largest set-aside protocols (Bybit, Bitfinex, Robinhood, WBTC, Binance staked ETH, Coinbase Bridge, and so on: exchanges, or wrappers, bridges and stakes of a token that already trades), none of which can launch a token. The page checks the ledger, the ranks and board.json's totals against its own refit and shows each check.

The board is the 40-protocol watchlist plus the pre-token protocols below its $50M floor that pass the same rule. Protocols that fail it (bridges, liquid staking, exchange products, version markers, an inferred DefiLlama parent, or a name shared with a protocol whose token is on record) are set aside with the reason.

Each farm plan picks the cheapest of the protocol's largest chains and costs every step in fees and minutes. The drop is the implied value x a community share (7.5% by default), pro rata to the plan's slice of TVL; net is the drop less fees, and net per hour divides by the time the steps take. A verdict reads the result: **Skip** when fees beat the drop or the odds are under 15%; **Farm** when net beats the T-bill carry on the capital plus $25 an hour, at 30%+ odds and no 15% weekly TVL fall; **Watch** otherwise. Plan size, share and horizon are controls on the page, and every verdict recomputes.

## Layout

- `main.ts`: the program. Runs the model, checks the board against the gate, writes `/output`.
- `dashboard/model.js`: the model, shared by `main.ts` and the page, so the page refits board.json from the raw snapshot and shows that they match.
- `dashboard/`: the static page (no network, no framework): watchlist coverage and the headline held-out tests, the ledger with the largest protocols never ranked, integrity checks, and every term's held-out tests (each with a sandbox switch) with the comps' held-out chart first; then a sortable, filterable board with farm controls, a model sandbox, the set-aside list, and a detail view per protocol showing how its value and odds are built. View state lives in the URL hash, so every view can be linked.
- `vendor/makefun-board.ts`: make.fun's dossier library, from the kit.
- `tools/shoot.mjs`: re-takes the four screenshots (board, detail, sandbox, the board filtered to farm verdicts) with headless Chrome over the DevTools protocol.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
open out/dashboard/index.html
```

Implied values are the model's claims, not prices or predictions that a token will launch.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
