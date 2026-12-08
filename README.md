# Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/adty404/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/adty404/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's `token-radar-01` bounty. It reads a sealed DefiLlama snapshot, finds the protocols that record no token, ranks them by what a launch would be worth, and gives each one a farm plan with the cost and time of every step. Everything is computed from the snapshot's own figures; no protocol is named in the code.

## The model (radar-peer-1)

`implied value = TVL x peer multiple x growth x durability`

- **Peer multiple**: what the market pays for a dollar of TVL in the same category, measured on the snapshot's 128 traded tokens (mcap / TVL, each clamped to 0.01x-10x, geometric mean). A thin category is shrunk toward its sector, and each sector toward all traded tokens, by n / (n + 4).
- **Growth**: `(1 + clamp(change_7d, -50%, +100%))^0.5`, so half of a week's TVL move carries into the value.
- **Durability**: `0.6 + 0.4 x min(days with no token, 730) / 730`: TVL held two years without a token incentive gets full weight.
- A range around each value spans the sector peers' middle half.

The board is the 40-protocol watchlist plus the pre-token protocols below its $50M floor that pass the same rule. Protocols that fail it (bridges, liquid staking, exchange products, version markers, an inferred DefiLlama parent, or a name shared with a protocol whose token is on record) are set aside with the reason, and traded tokens are shown apart as the peers that calibrate the multiples.

Each farm plan picks the cheapest of the protocol's largest chains, sizes the deposit at three times its break-even (fees against the model's payoff from a 7.5% community allocation), and lists every step with its cost and time.

## Layout

- `main.ts`: the program. Runs the model, checks the board against the gate, writes `/output`.
- `dashboard/model.js`: the model, shared by `main.ts` and the page, so the page recomputes board.json and shows that they match.
- `dashboard/`: the static page (no network, no framework): sortable, filterable board, a detail view per protocol, the traded peers and the set-aside list. View state lives in the URL hash.
- `vendor/makefun-board.ts`: make.fun's dossier library, from the kit.
- `tools/shoot.mjs`: re-takes the three screenshots with headless Chrome.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
open out/dashboard/index.html
```

Implied values are the model's claims, not prices or predictions that a token will launch.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
