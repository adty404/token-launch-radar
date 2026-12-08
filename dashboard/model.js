/* Launch Radar model, radar-fit-2. main.ts require()s it to write board.json; the page runs it to refit
 * everything from the raw snapshot. No protocol is named here: the snapshot's figures are the only input.
 *   value if launched = Huber ridge fit of ln(mcap) on ln(TVL) + kept terms, over the traded tokens
 *   token odds        = logistic ridge fit of "carries a token" over every protocol
 *   implied value     = value if launched x token odds
 * A candidate term is kept only if it improves both held-out tests of its fit (value: leave-one-out
 * median miss and rank correlation; odds: 5-fold AUC and Brier). 100 bootstrap refits give the ranges. */
(function (api) {
  'use strict';

  const MODEL = {
    version: 'radar-fit-2',
    huber: 1,
    ridge_value: 4,
    ridge_odds: 1,
    folds: 5,
    boot: 100,
    seed: 2026,
    tvl_center: 18.5,
    tenure_cap_years: 3,
    value_terms: ['sector', 'growth', 'tenure', 'chains'],
    odds_terms: ['sector', 'tenure', 'chains', 'growth'],
    airdrop_share: 0.075,
    hold_days: 90,
    farm_net: 5,
    farm_odds: 0.3,
    skip_net: 1.5,
    skip_odds: 0.15,
  };

  /** DefiLlama categories grouped into sectors: a thin category shares its sector's offset. */
  const SECTORS = {
    Trading: ['Dexs', 'Derivatives', 'Options', 'Prediction Market', 'OTC Marketplace', 'Interest Rate Derivatives', 'NFT Marketplace', 'Launchpad'],
    Credit: ['Lending', 'CDP', 'CDP Manager', 'Uncollateralized Lending', 'Collateral Markets', 'Collateral Management', 'Leveraged Farming'],
    Yield: ['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Liquidity Manager', 'Farm', 'Indexes', 'Options Vault', 'Governance Incentives', 'Token Locker'],
    Dollars: ['RWA', 'Basis Trading', 'Dual-Token Stablecoin', 'Stablecoin Wrapper', 'Algo-Stables', 'Stablecoin Issuer', 'Reserve Currency', 'Synthetics', 'CeDeFi', 'Payments', 'Crypto Card Issuer'],
    Rails: ['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Chain', 'Anchor BTC', 'Decentralized BTC', 'Privacy', 'Insurance', 'AI Agents', 'Decentralized AI', 'DOR'],
    Staking: ['Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'Restaking', 'Staking Pool', 'CEX'],
  };
  const SECTOR_NAMES = Object.keys(SECTORS).concat('Other');
  const SECTOR_OF = {};
  for (const s of Object.keys(SECTORS)) for (const c of SECTORS[s]) SECTOR_OF[c] = s;
  const sectorOf = (p) => SECTOR_OF[p.category] || 'Other';

  /** The watchlist rule's visible tests. */
  const RULE_CATEGORIES = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
  const VERSION_MARK = /\s(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i;
  const WRAPPER_WORD = /\b(?:wrapped|staked|staking)\b/i;
  const EXCHANGE_NAME = /^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

  /** Per chain: estimated USD per transaction, and 1 if exchanges withdraw to it directly. */
  const CHAIN_GAS = {
    Ethereum: [1.5, 1], Bitcoin: [2, 1], Tron: [1.2, 1], Cardano: [0.2, 1], Binance: [0.05, 1], Avalanche: [0.03, 1],
    Arbitrum: [0.03, 1], Base: [0.02, 1], Optimism: [0.02, 1], Linea: [0.03, 1], 'zkSync Era': [0.03, 1], Mantle: [0.02, 1],
    Polygon: [0.01, 1], Solana: [0.005, 1], Sui: [0.01, 1], Aptos: [0.005, 1], TON: [0.03, 1], Sei: [0.01, 1],
    'Hyperliquid L1': [0.01, 1], Monad: [0.01, 1], Ripple: [0.001, 1], Stellar: [0.001, 1], Celo: [0.01, 1], Near: [0.01, 1],
    Bittensor: [0.01, 1], Cronos: [0.1, 1], Kava: [0.01, 1], Sonic: [0.01, 0], Plasma: [0.01, 0], Berachain: [0.02, 0],
    Scroll: [0.03, 0], Starknet: [0.02, 0], Unichain: [0.01, 0], Katana: [0.01, 0], Ink: [0.01, 0], xDai: [0.002, 0],
  };
  const UNKNOWN_GAS = [0.1, 0];

  const DAY_MS = 86_400_000;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];

  /** Whole dollars, short: $2.75B, $543.6M, $12.3K, $940, $0.04. */
  function usd(n) {
    const a = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`;
    if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(1)}K`;
    if (a >= 10) return `${sign}$${Math.round(a).toLocaleString('en-US')}`;
    if (a >= 1) return `${sign}$${a.toFixed(2).replace(/\.00$/, '')}`;
    return `${sign}$${a.toFixed(a >= 0.01 ? 2 : 3)}`;
  }

  /** A protocol's token: one that trades, one on record without a price, or none. */
  function tokenState(p) {
    if (p.mcap_usd !== null && p.mcap_usd > 0) return 'trades';
    if (p.gecko_id !== null || p.symbol !== null) return 'recorded';
    return 'none';
  }

  /** Why the rule's tests set a pre-token protocol aside, or null. */
  function ruleReason(p) {
    if (p.category !== null && RULE_CATEGORIES.includes(p.category)) return `${p.category}: a product of the asset it moves or stakes`;
    if (VERSION_MARK.test(p.name)) return 'Name carries a version marker: a later version of a listed protocol';
    if (WRAPPER_WORD.test(p.name)) return 'Name says wrapped or staked: a product of a token that trades';
    if (EXCHANGE_NAME.test(p.name)) return 'Begins with an exchange name: an exchange product';
    return null;
  }

  /** First word of a name: protocols that share it are one family. */
  function stemOf(name) {
    const word = name.toLowerCase().split(/[\s\-_.:()]+/)[0].replace(/[^a-z0-9]/g, '');
    return word.length >= 3 ? word : null;
  }

  function ageDays(p, asOf) {
    if (p.listed_at === null) return null;
    return Math.max(0, Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`)) / DAY_MS));
  }

  /** Candidate terms: each maps a protocol to its design-matrix columns. */
  const TERMS = {
    size: { label: 'TVL', cols: (p) => [Math.log(p.tvl_usd) - MODEL.tvl_center] },
    sector: { label: 'Sector', cols: (p) => SECTOR_NAMES.map((s) => (sectorOf(p) === s ? 1 : 0)) },
    growth: { label: '7-day growth', cols: (p) => [clamp(p.change_7d === null ? 0 : p.change_7d, -50, 100) / 100] },
    tenure: { label: 'Time tracked', cols: (p, ctx) => { const a = ageDays(p, ctx.asOf); return [a === null ? ctx.meanTenure : Math.min(a / 365, MODEL.tenure_cap_years), a === null ? 1 : 0]; } },
    chains: { label: 'Chains', cols: (p) => [Math.log(Math.max(1, p.chains.length))] },
  };
  function design(p, terms, ctx) {
    const x = [1];
    for (const t of terms) for (const v of TERMS[t].cols(p, ctx)) x.push(v);
    return x;
  }
  const dot = (b, x) => { let z = 0; for (let j = 0; j < x.length; j++) z += b[j] * x[j]; return z; };

  /** Solve A b = r: Gauss-Jordan with partial pivoting. */
  function solve(A, r) {
    const n = r.length;
    const m = A.map((row, i) => row.concat(r[i]));
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let i = c + 1; i < n; i++) if (Math.abs(m[i][c]) > Math.abs(m[piv][c])) piv = i;
      [m[c], m[piv]] = [m[piv], m[c]];
      for (let i = 0; i < n; i++) {
        if (i === c || m[i][c] === 0) continue;
        const f = m[i][c] / m[c][c];
        for (let k = c; k <= n; k++) m[i][k] -= f * m[c][k];
      }
    }
    return m.map((row, i) => row[n] / row[i]);
  }
  /** Weighted ridge: (X'WX + lambda I) b = X'Wz, intercept unpenalised. */
  function ridgeStep(X, z, w, lambda) {
    const d = X[0].length;
    const A = Array.from({ length: d }, () => new Array(d).fill(0));
    const r = new Array(d).fill(0);
    for (let i = 0; i < X.length; i++) {
      const x = X[i];
      for (let j = 0; j < d; j++) {
        const wx = w[i] * x[j];
        r[j] += wx * z[i];
        for (let k = j; k < d; k++) A[j][k] += wx * x[k];
      }
    }
    for (let j = 0; j < d; j++) for (let k = 0; k < j; k++) A[j][k] = A[k][j];
    for (let j = 1; j < d; j++) A[j][j] += lambda;
    return solve(A, r);
  }

  /** ln(mcap) on the terms, Huber-weighted so a few mispriced tokens cannot pull the curve. */
  function fitValue(rows, terms, ctx) {
    const X = rows.map((p) => design(p, terms, ctx));
    const y = rows.map((p) => Math.log(p.mcap_usd));
    let w = new Array(X.length).fill(1);
    let b = null;
    for (let it = 0; it < 12; it++) {
      b = ridgeStep(X, y, w, MODEL.ridge_value);
      w = X.map((x, i) => { const e = Math.abs(y[i] - dot(b, x)); return e <= MODEL.huber ? 1 : MODEL.huber / e; });
    }
    return b;
  }

  /** Logistic ridge by Newton steps: the chance a protocol like this one carries a token. */
  function fitOdds(rows, terms, ctx) {
    const X = rows.map((p) => design(p, terms, ctx));
    const y = rows.map((p) => (tokenState(p) === 'none' ? 0 : 1));
    let b = new Array(X[0].length).fill(0);
    for (let it = 0; it < 30; it++) {
      const w = [];
      const z = [];
      for (let i = 0; i < X.length; i++) {
        const eta = dot(b, X[i]);
        const pr = 1 / (1 + Math.exp(-eta));
        const wi = Math.max(pr * (1 - pr), 1e-9);
        w.push(wi);
        z.push(eta + (y[i] - pr) / wi);
      }
      const next = ridgeStep(X, z, w, MODEL.ridge_odds);
      const moved = sum(next.map((v, j) => Math.abs(v - b[j])));
      b = next;
      if (moved < 1e-10) break;
    }
    return b;
  }
  const sigmoid = (z) => 1 / (1 + Math.exp(-z));

  function spearman(a, b) {
    const ranks = (v) => { const r = new Array(v.length); v.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]).forEach(([, i], k) => { r[i] = k; }); return r; };
    const ra = ranks(a);
    const rb = ranks(b);
    const n = a.length;
    return 1 - (6 * sum(ra.map((r, i) => (r - rb[i]) ** 2))) / (n * (n * n - 1));
  }

  /** Baseline from entry 1: category mean of ln(mcap/TVL), shrunk to sector, sector to all, by n/(n+4). */
  function peerMultiple(rest, p) {
    const lr = (q) => Math.log(clamp(q.mcap_usd / q.tvl_usd, 0.01, 10));
    const shrink = (xs, toward) => (xs.length ? (sum(xs) + 4 * toward) / (xs.length + 4) : toward);
    const all = sum(rest.map(lr)) / rest.length;
    const sector = shrink(rest.filter((q) => sectorOf(q) === sectorOf(p)).map(lr), all);
    return shrink(rest.filter((q) => q.category === p.category).map(lr), sector);
  }

  /** Leave-one-out over traded tokens: median miss (a factor) and rank correlation. */
  function testValue(traded, terms, ctx) {
    const misses = [];
    const guess = [];
    for (let i = 0; i < traded.length; i++) {
      const rest = traded.filter((_, j) => j !== i);
      const p = traded[i];
      let g;
      if (terms === 'flat') {
        const r = rest.map((q) => Math.log(q.mcap_usd / q.tvl_usd)).sort((a, b) => a - b);
        g = Math.log(p.tvl_usd) + quantile(r, 0.5);
      } else if (terms === 'peer') g = Math.log(p.tvl_usd) + peerMultiple(rest, p);
      else g = dot(fitValue(rest, terms, ctx), design(p, terms, ctx));
      guess.push(g);
      misses.push(Math.abs(Math.log(p.mcap_usd) - g));
    }
    misses.sort((a, b) => a - b);
    return { miss: Math.exp(quantile(misses, 0.5)), rho: spearman(guess, traded.map((p) => Math.log(p.mcap_usd))) };
  }

  /** k-fold over every protocol: held-out AUC and Brier score. */
  function testOdds(all, terms, ctx) {
    const scored = [];
    for (let f = 0; f < MODEL.folds; f++) {
      const b = fitOdds(all.filter((_, i) => i % MODEL.folds !== f), terms, ctx);
      all.forEach((p, i) => { if (i % MODEL.folds === f) scored.push([sigmoid(dot(b, design(p, terms, ctx))), tokenState(p) === 'none' ? 0 : 1]); });
    }
    const pos = scored.filter((s) => s[1] === 1).map((s) => s[0]);
    const neg = scored.filter((s) => s[1] === 0).map((s) => s[0]);
    let wins = 0;
    for (const x of pos) for (const y of neg) wins += x > y ? 1 : x === y ? 0.5 : 0;
    return { auc: wins / (pos.length * neg.length), brier: sum(scored.map(([pr, y]) => (pr - y) ** 2)) / scored.length };
  }

  /** Forward selection: a candidate joins the kept set only if both held-out tests improve. */
  function selectTerms(candidates, test, better, ctx) {
    let kept = ['size'];
    let score = test(kept, ctx);
    const steps = [{ term: 'size', kept: true, score }];
    for (const t of candidates) {
      const trial = test(kept.concat(t), ctx);
      const keep = better(trial, score);
      steps.push({ term: t, kept: keep, score: trial });
      if (keep) { kept = kept.concat(t); score = trial; }
    }
    return { kept, score, steps };
  }

  /** Seeded mulberry32: every run and the page draw the same bootstrap samples. */
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /** Each kept term's factor on a protocol's value (multiplier) or odds (odds ratio). */
  function contributions(fit, terms, p, ctx) {
    const out = [];
    let j = 1;
    for (const t of terms) {
      const cols = TERMS[t].cols(p, ctx);
      let z = 0;
      for (const v of cols) z += fit[j++] * v;
      out.push({ term: t, label: TERMS[t].label, factor: Math.exp(z) });
    }
    return { base: Math.exp(fit[0]), terms: out };
  }

  /** The farming archetype a category calls for. */
  function archetype(category) {
    const c = category || '';
    if (/Dexs|Liquidity Manager/.test(c)) return 'dex';
    if (/Derivatives|Options$/.test(c)) return 'perps';
    if (/Prediction/.test(c)) return 'prediction';
    if (/CDP/.test(c)) return 'cdp';
    if (/Lending|Collateral|Leveraged/.test(c)) return 'lending';
    if (/RWA|Basis|Stablecoin|Stables|CeDeFi|Synthetics|Reserve/.test(c)) return 'dollar';
    if (/BTC/.test(c)) return 'btc';
    if (c === 'Chain') return 'chain';
    if (/Curator|Allocator|Yield|Farm|Index|Vault|Staking|Restaking|Locker|Incentives/.test(c)) return 'vault';
    return 'product';
  }

  const ARCHETYPES = {
    vault: { label: 'Vault deposit', asset: 'USDC', txs: 2, weekly: 1, action: (n, ch) => `Deposit into ${n}'s largest USDC vault on ${ch} and keep the vault shares in this wallet: they are the record a retroactive allocation reads.`, time: '5 minutes' },
    lending: { label: 'Supply + borrow', asset: 'USDC', txs: 4, weekly: 1, action: (n, ch) => `Supply the USDC to ${n} on ${ch}, then borrow a second asset at no more than 30% of it and supply that back: both sides of the book, safe through a 50% price move.`, time: '10 minutes' },
    cdp: { label: 'Mint + pool', asset: 'ETH or BTC collateral', txs: 3, weekly: 1, action: (n, ch) => `Open a position on ${n} on ${ch}: mint its stablecoin at no more than 40% of the maximum loan-to-value, then stake it in ${n}'s own savings or LP contract.`, time: '15 minutes' },
    dex: { label: 'LP + swaps', asset: 'USDC and the chain\'s main asset, half each', txs: 3, weekly: 2, action: (n, ch) => `Add liquidity on ${n} on ${ch} to its deepest USDC pool in a +/-20% range, and route one $100 swap a week through it: DEX programs count LP depth and swap volume.`, time: '15 minutes' },
    perps: { label: 'Perps margin', asset: 'USDC margin', txs: 2, weekly: 2, action: (n, ch) => `Deposit the USDC as margin on ${n} on ${ch} and trade BTC or ETH perpetuals at 1-2x leverage with maker orders, about twice the margin in notional a week, closed within the day.`, time: '20 minutes a week' },
    prediction: { label: 'Market volume', asset: 'USDC', txs: 6, weekly: 3, action: (n, ch) => `Spread $20-50 positions across at least five liquid markets on ${n} on ${ch} each week: these programs weigh market count and volume, not size.`, time: '20 minutes a week' },
    dollar: { label: 'Mint + stake', asset: 'USDC', txs: 3, weekly: 1, action: (n, ch) => `Mint ${n}'s dollar token with the USDC on ${ch} (after KYC if minting asks for it, or buy it in its main pool), then stake it in ${n}'s own staking contract.`, time: '15 minutes, or 1-3 days with KYC' },
    btc: { label: 'BTC deposit', asset: 'BTC', txs: 2, weekly: 1, action: (n, ch) => `Deposit BTC through ${n}'s own deposit flow on ${ch} and stake the receipt token in the product it offers, after the Bitcoin confirmations.`, time: '1 hour with confirmations' },
    chain: { label: 'Bridge + use', asset: 'USDC and gas', txs: 5, weekly: 3, action: (n) => `Bridge to ${n} through its canonical bridge, then use three of its largest applications (a swap, a lending deposit, an LP position): chain programs weigh distinct applications and active weeks.`, time: '30 minutes' },
    product: { label: 'Product use', asset: 'USDC', txs: 2, weekly: 1, action: (n, ch) => `Use ${n}'s core product on ${ch} through its own app: one deposit or paid action that leaves an on-chain record in this wallet.`, time: '10 minutes' },
  };

  /** Farm plan: every step with its cost and time, capital sized at three times break-even. */
  function farmPlan(p, v) {
    const candidates = p.chains.length ? p.chains.slice(0, 3) : ['Ethereum'];
    let chain = candidates[0];
    for (const c of candidates) if ((CHAIN_GAS[c] || UNKNOWN_GAS)[0] < (CHAIN_GAS[chain] || UNKNOWN_GAS)[0]) chain = c;
    const [gas, direct] = CHAIN_GAS[chain] || UNKNOWN_GAS;
    const kind = archetype(p.category);
    const a = ARCHETYPES[kind];
    const weeks = Math.round(MODEL.hold_days / 7);
    const volumeFee = kind === 'perps' ? 0.0004 * 2 * weeks : kind === 'prediction' ? 0.01 * 0.25 * weeks : 0;
    const fixed = (direct ? 1 : 3) + gas * (a.txs + 2 + a.weekly * weeks) + (kind === 'dex' ? 0.3 * weeks : 0) + (kind === 'btc' ? 4 : 0);
    const breakeven = fixed / Math.max(v.per_1k / 1000 - volumeFee, 1e-6);
    const capital = clamp(Math.ceil((3 * breakeven) / 100) * 100, 500, 25000);
    const cost = fixed + capital * volumeFee;
    const payoff = (v.per_1k * capital) / 1000;
    const net = ((payoff - cost) / capital) * 1000;
    const falling = p.change_7d !== null && p.change_7d <= -15;
    const verdict = v.odds < MODEL.skip_odds || net < MODEL.skip_net ? 'skip' : falling || v.odds < MODEL.farm_odds || net < MODEL.farm_net ? 'watch' : 'farm';
    const edge = `${usd(net)} per $1K after fees over ${MODEL.hold_days} days`;
    const why = {
      skip: v.odds < MODEL.skip_odds ? `${(v.odds * 100).toFixed(0)}% odds: few protocols like it carry a token` : `${edge}: ${usd(p.tvl_usd)} of TVL already shares the allocation`,
      watch: falling ? `TVL fell ${Math.abs(p.change_7d).toFixed(0)}% in 7 days: wait for it to settle` : v.odds < MODEL.farm_odds ? `${(v.odds * 100).toFixed(0)}% odds: below the ${MODEL.farm_odds * 100}% a farm needs` : `${edge}: thin, below ${usd(MODEL.farm_net)}`,
      farm: `${edge}, ${(v.odds * 100).toFixed(0)}% odds`,
    }[verdict];
    const g = (n) => `about ${usd(gas * n)} of gas`;
    const steps = [
      { text: `Create a fresh wallet used for ${p.name} alone and write down its address: one wallet per protocol keeps the activity record clean and limits what a bad approval can reach.`, cost: 'free', time: '10 minutes' },
      direct
        ? { text: `Withdraw ${usd(capital)} of ${a.asset} from an exchange straight to this wallet on ${chain}, the cheapest of ${p.name}'s largest chains, with ${usd(Math.max(1, gas * 25))} of ${chain} gas beside it.`, cost: 'about $1 exchange withdrawal fee', time: '10-30 minutes' }
        : { text: `Bridge ${usd(capital)} of ${a.asset} to ${chain}, the cheapest of ${p.name}'s largest chains, with a bridge aggregator from Base or Arbitrum, plus ${usd(Math.max(1, gas * 25))} of ${chain} gas.`, cost: 'about $3 of bridge fees and gas', time: '15-30 minutes' },
      { text: a.action(p.name, chain), cost: g(a.txs) + (kind === 'btc' ? ' plus about $4 of Bitcoin network fees' : ''), time: a.time },
      { text: `Come back once a week for ${weeks} weeks to make ${a.weekly === 1 ? 'one qualifying action' : `${a.weekly} qualifying actions`} (a top-up, a claim and re-deposit, a swap or a trade): programs weigh active weeks and tenure more than one large deposit.`, cost: `${g(a.weekly)} a week${kind === 'perps' ? `, plus about ${usd(capital * 0.0008)} of trading fees` : kind === 'dex' ? ', plus about $0.30 of swap fees' : kind === 'prediction' ? ', plus about 1% spread on what you trade' : ''}`, time: kind === 'perps' || kind === 'prediction' ? '20 minutes a week' : '5 minutes a week' },
      { text: `Hold at least ${MODEL.hold_days} days. At the model's ${usd(v.implied)} implied value (${usd(v.launch)} if launched x ${(v.odds * 100).toFixed(0)}% odds) and a ${MODEL.airdrop_share * 100}% community allocation shared pro rata to TVL, ${usd(capital)} held earns about ${usd(payoff)}; it breaks even on fees at ${usd(breakeven)}.`, cost: `${usd(capital)} of capital at smart-contract risk`, time: `${MODEL.hold_days} days` },
      { text: `Exit if TVL falls more than 30% in a week, if the team announces a token with no credit for past users, or if a contract or curator incident is reported: withdraw first, investigate after.`, cost: g(2), time: '5 minutes' },
      { text: `When a token or claim is announced, claim only from the link on ${p.name}'s own site or verified account, and never sign a permit or approval that arrives in a direct message.`, cost: 'free to check; the claim is one transaction', time: '5 minutes' },
    ];
    return { chain, gas, kind, label: a.label, asset: a.asset, capital, breakeven, cost, payoff, net, weeks, verdict, why, steps };
  }

  const stepText = (s) => `${s.text} Cost: ${s.cost}. Time: ${s.time}.`;

  /** The whole radar: fits, tests, board, bootstrap ranges, and every protocol accounted for. */
  function buildRadar(snapshot) {
    const all = snapshot.protocols;
    const ages = all.map((p) => ageDays(p, snapshot.as_of)).filter((a) => a !== null).map((a) => Math.min(a / 365, MODEL.tenure_cap_years));
    const ctx = { asOf: snapshot.as_of, meanTenure: sum(ages) / ages.length };
    const traded = all.filter((p) => tokenState(p) === 'trades' && p.tvl_usd > 0);
    const watch = new Set(snapshot.watchlist);

    const flat = testValue(traded, 'flat', ctx);
    const peer = testValue(traded, 'peer', ctx);
    const valueSel = selectTerms(MODEL.value_terms, (t) => testValue(traded, t, ctx), (a, b) => a.miss < b.miss && a.rho > b.rho, ctx);
    const oddsSel = selectTerms(MODEL.odds_terms, (t) => testOdds(all, t, ctx), (a, b) => a.auc > b.auc && a.brier < b.brier, ctx);
    const base = all.filter((p) => tokenState(p) !== 'none').length / all.length;
    const vFit = fitValue(traded, valueSel.kept, ctx);
    const oFit = fitOdds(all, oddsSel.kept, ctx);

    const familyToken = {};
    for (const p of all) {
      const stem = stemOf(p.name);
      if (stem !== null && tokenState(p) !== 'none' && !familyToken[stem]) familyToken[stem] = p;
    }
    const candidates = [];
    const setAside = [];
    for (const p of all) {
      if (tokenState(p) !== 'none') continue;
      const family = familyToken[stemOf(p.name)] || null;
      let reason = null;
      if (!watch.has(p.slug)) {
        reason = ruleReason(p);
        if (reason === null && p.tvl_usd >= snapshot.floor_usd) reason = 'Passes every visible test above the floor yet is off the watchlist: DefiLlama files it under a parent protocol';
        if (reason === null && family !== null) reason = `Shares its name with ${family.name}, whose token ${family.symbol ? `(${family.symbol}) ` : ''}is on record`;
      }
      if (reason !== null) setAside.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason });
      else candidates.push({ p, family });
    }

    const implied = (vb, ob, p) => Math.exp(dot(vb, design(p, valueSel.kept, ctx))) * sigmoid(dot(ob, design(p, oddsSel.kept, ctx)));
    const order = (vals) => vals.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).reduce((r, [, i], k) => { r[i] = k + 1; return r; }, []);
    const draw = rng(MODEL.seed);
    const bootValues = candidates.map(() => []);
    const bootRanks = candidates.map(() => []);
    for (let b = 0; b < MODEL.boot; b++) {
      const vb = fitValue(traded.map(() => traded[Math.floor(draw() * traded.length)]), valueSel.kept, ctx);
      const ob = fitOdds(all.map(() => all[Math.floor(draw() * all.length)]), oddsSel.kept, ctx);
      const vals = candidates.map(({ p }) => implied(vb, ob, p));
      const ranks = order(vals);
      vals.forEach((v, i) => { bootValues[i].push(v); bootRanks[i].push(ranks[i]); });
    }

    const rows = candidates.map(({ p, family }, i) => {
      const launch = Math.exp(dot(vFit, design(p, valueSel.kept, ctx)));
      const odds = sigmoid(dot(oFit, design(p, oddsSel.kept, ctx)));
      const bv = bootValues[i].slice().sort((a, b) => a - b);
      const br = bootRanks[i].slice().sort((a, b) => a - b);
      const age = ageDays(p, snapshot.as_of);
      const v = {
        launch, odds, implied: Math.max(1, Math.round(launch * odds)), low: Math.max(1, Math.round(quantile(bv, 0.1))), high: Math.max(1, Math.round(quantile(bv, 0.9))),
        rank_lo: quantile(br, 0.05), rank_hi: quantile(br, 0.95), age_days: age, per_1k: ((launch * odds) / p.tvl_usd) * MODEL.airdrop_share * 1000,
        value_parts: contributions(vFit, valueSel.kept, p, ctx), odds_parts: contributions(oFit, oddsSel.kept, p, ctx),
      };
      const signals = [];
      if (p.change_7d !== null && p.change_7d >= 5) signals.push('rising');
      if (p.change_7d !== null && p.change_7d <= -10) signals.push('falling');
      if (age !== null && age < 120) signals.push('new');
      if (age !== null && age >= 730) signals.push('veteran');
      if (p.chains.length >= 5) signals.push('multichain');
      const plan = farmPlan(p, v);
      return {
        slug: p.slug, name: p.name, category: p.category, sector: sectorOf(p), chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
        scope: watch.has(p.slug) ? 'watchlist' : 'early', family: family ? `${family.name}${family.symbol ? ` (${family.symbol})` : ''}` : null,
        value: v, plan, signals, implied_value_usd: v.implied, farm_steps: plan.steps.map(stepText),
      };
    });
    rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
    rows.forEach((r, i) => { r.rank = i + 1; });

    const live = traded.map((p) => ({ slug: p.slug, name: p.name, symbol: p.symbol, category: p.category, sector: sectorOf(p), tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, fitted: Math.exp(dot(vFit, design(p, valueSel.kept, ctx))) }))
      .sort((a, b) => b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1));
    const recorded = all.filter((p) => tokenState(p) === 'recorded').length;
    setAside.sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
    return {
      model: MODEL, as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, total: all.length, watchlist: snapshot.watchlist.length,
      rows, live, recorded, setAside, ledger: { ranked: rows.length, traded: traded.length, recorded, set_aside: setAside.length },
      tests: { flat, peer, value: valueSel, odds: oddsSel, base_rate: base, base_brier: base * (1 - base) },
      fits: { value: vFit, odds: oFit, value_terms: valueSel.kept, odds_terms: oddsSel.kept },
    };
  }

  Object.assign(api, { MODEL, SECTOR_NAMES, TERMS, CHAIN_GAS, usd, tokenState, ruleReason, ageDays, fitValue, fitOdds, testValue, testOdds, selectTerms, farmPlan, stepText, buildRadar });
})(typeof module === 'object' && module.exports ? module.exports : (window.RadarModel = {}));
