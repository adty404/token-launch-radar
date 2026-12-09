/* Launch Radar model, radar-fit-4, run by main.ts for board.json and by the page on the raw snapshot.
 * Names no protocol. Implied value = value if launched (Huber ridge, ln mcap on traded comps) x token odds
 * (logistic ridge over peers). A term stays only if it lowers both held-out errors by the margin:
 * leave-one-out (k-fold for odds) and walk-forward (earlier listings predict later ones). */
(function (api) {
  'use strict';

  const MODEL = {
    version: 'radar-fit-4', huber: 1, ridge_value: 4, ridge_odds: 1, folds: 5, wf_from: 0.5, margin: 0.005, boot: 100, seed: 2026, tvl_center: 18.5, age_cap_years: 3,
    value_terms: ['size', 'category', 'growth', 'age', 'chains', 'placebo'],
    odds_terms: ['size', 'category', 'age', 'growth', 'chains', 'placebo'],
    drop_share: 0.075, weeks: 13, plan_usd: 10000, carry: 0.04, farm_hour: 25, farm_odds: 0.3, skip_odds: 0.15,
  };

  const VERSION_MARK = /\s(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i;
  const WRAPPER_WORD = /\b(?:wrapped|staked|staking)\b/i;
  const EXCHANGE_NAME = /^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

  /** Estimated USD of gas per transaction, by chain; 0.1 where unknown. */
  const CHAIN_GAS = {
    Ethereum: 1.5, Bitcoin: 2, Tron: 1.2, Cardano: 0.2, Binance: 0.05, Avalanche: 0.03, Arbitrum: 0.03, Base: 0.02, Optimism: 0.02,
    Linea: 0.03, 'zkSync Era': 0.03, Mantle: 0.02, Polygon: 0.01, Solana: 0.005, Sui: 0.01, Aptos: 0.005, TON: 0.03, Sei: 0.01,
    'Hyperliquid L1': 0.01, Monad: 0.01, Ripple: 0.001, Stellar: 0.001, Celo: 0.01, Near: 0.01, Bittensor: 0.01, Cronos: 0.1,
    Kava: 0.01, Sonic: 0.01, Plasma: 0.01, Berachain: 0.02, Scroll: 0.03, Starknet: 0.02, Unichain: 0.01, Katana: 0.01, Ink: 0.01, xDai: 0.002,
  };
  const gasOn = (c) => CHAIN_GAS[c] || 0.1;

  const DAY_MS = 86_400_000;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
  const pc = (x) => `${Math.round(x * 100)}%`;

  /** Whole dollars, short: $2.75B, $543.6M, $12.3K, $940, $0.04. */
  function usd(n) {
    const a = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`;
    if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(1)}K`;
    if (a >= 10) return `${sign}$${Math.round(a).toLocaleString('en-US')}`;
    return `${sign}$${a.toFixed(2)}`;
  }

  /** A protocol's token: one that trades, one on record without a price, or none. */
  function tokenState(p) {
    if (p.mcap_usd !== null && p.mcap_usd > 0) return 'trades';
    if (p.gecko_id !== null || p.symbol !== null) return 'recorded';
    return 'none';
  }

  /** The watchlist rule's visible tests: [kind, reason] when one sets a pre-token protocol aside, else null. */
  function ruleReason(p) {
    const c = p.category;
    if (c === 'Bridge' || c === 'Canonical Bridge') return ['bridge', `${c}: moves an asset that trades elsewhere`];
    if (c === 'Liquid Staking' || c === 'Liquid Restaking' || c === 'Restaked BTC') return ['staking', `${c}: a staked form of a token that trades`];
    if (c === 'CEX' || EXCHANGE_NAME.test(p.name)) return ['exchange', c === 'CEX' ? 'CEX: an exchange, not a protocol to launch' : 'Begins with an exchange name: an exchange product'];
    if (VERSION_MARK.test(p.name)) return ['version', 'Name carries a version marker: a later version of a listed protocol'];
    if (WRAPPER_WORD.test(p.name)) return ['version', 'Name says wrapped or staked: a product of a token that trades'];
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
  const growthOf = (p) => clamp(p.change_7d === null ? 0 : p.change_7d, -50, 100) / 100;

  /** Candidate terms: each maps a protocol to its design-matrix columns. */
  const TERMS = {
    size: { label: 'TVL size curve', cols: (p) => [Math.log(p.tvl_usd) - MODEL.tvl_center] },
    category: { label: 'Category', cols: (p, c) => c.cats.map((k) => +(p.category === k)) },
    growth: { label: '7-day growth', cols: (p) => [growthOf(p)] },
    age: { label: 'Years listed', cols: (p, c) => { const a = ageDays(p, c.asOf); return a === null ? [c.meanAge, 1] : [Math.min(a / 365, MODEL.age_cap_years), 0]; } },
    chains: { label: 'Chain count', cols: (p) => [Math.log(Math.max(1, p.chains.length))] },
    placebo: { label: "Placebo: another row's growth", cols: (p, c) => [growthOf(c.placebo.get(p.slug))] },
  };
  function design(p, terms, ctx) {
    const x = [1];
    for (const t of terms) for (const v of TERMS[t].cols(p, ctx)) x.push(v);
    return x;
  }
  const dot = (b, x) => { let z = 0; for (let j = 0; j < x.length; j++) z += b[j] * x[j]; return z; };
  const sigmoid = (z) => 1 / (1 + Math.exp(-z));

  /** Solve A b = r for symmetric positive-definite A: Cholesky, then two triangular solves. */
  function solve(A, r) {
    const n = r.length;
    const L = A.map(() => new Array(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= i; j++) {
        let v = A[i][j];
        for (let k = 0; k < j; k++) v -= L[i][k] * L[j][k];
        L[i][j] = i === j ? Math.sqrt(v) : v / L[j][j];
      }
    }
    const y = [];
    for (let i = 0; i < n; i++) { let v = r[i]; for (let k = 0; k < i; k++) v -= L[i][k] * y[k]; y[i] = v / L[i][i]; }
    const b = [];
    for (let i = n - 1; i >= 0; i--) { let v = y[i]; for (let k = i + 1; k < n; k++) v -= L[k][i] * b[k]; b[i] = v / L[i][i]; }
    return b;
  }
  /** Weighted ridge, (X'WX + lambda I) b = X'Wz with the intercept unpenalised; only nonzero columns are summed. */
  function ridgeStep(X, z, w, lambda) {
    const d = X[0].length;
    const A = Array.from({ length: d }, () => new Array(d).fill(0));
    const r = new Array(d).fill(0);
    for (let i = 0; i < X.length; i++) {
      const x = X[i];
      const nz = [];
      for (let j = 0; j < d; j++) if (x[j] !== 0) nz.push(j);
      for (const j of nz) {
        const wx = w[i] * x[j];
        r[j] += wx * z[i];
        for (const k of nz) if (k >= j) A[j][k] += wx * x[k];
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

  /** Logistic ridge by Newton steps, from a warm start when given: the chance a protocol like this records a token. */
  function fitOdds(rows, terms, ctx, start) {
    const X = rows.map((p) => design(p, terms, ctx));
    const y = rows.map((p) => +(tokenState(p) !== 'none'));
    let b = start || new Array(X[0].length).fill(0);
    for (let it = 0; it < 30; it++) {
      const w = [];
      const z = [];
      for (let i = 0; i < X.length; i++) {
        const eta = dot(b, X[i]);
        const pr = sigmoid(eta);
        const wi = Math.max(pr * (1 - pr), 1e-9);
        w.push(wi);
        z.push(eta + (y[i] - pr) / wi);
      }
      const next = ridgeStep(X, z, w, MODEL.ridge_odds);
      const moved = sum(next.map((v, j) => Math.abs(v - b[j])));
      b = next;
      if (moved < 1e-9) break;
    }
    return b;
  }

  /** Listing order, oldest first; no listing date counts as oldest. */
  const byListing = (a, b) => ((a.listed_at || '') < (b.listed_at || '') ? -1 : (a.listed_at || '') > (b.listed_at || '') ? 1 : a.slug < b.slug ? -1 : 1);
  const miss = (errs) => Math.exp(quantile(errs.map(Math.abs).sort((a, b) => a - b), 0.5));

  /** Held-out log errors of a value model: leave-one-out, and walk-forward (each later-listed half token priced
   * by a fit on those listed before it). 'flat' is one median mcap/TVL multiple. */
  function valueErrors(traded, terms, ctx) {
    const err = (train, p) => Math.log(p.mcap_usd) - (terms === 'flat'
      ? Math.log(p.tvl_usd) + quantile(train.map((q) => Math.log(q.mcap_usd / q.tvl_usd)).sort((a, b) => a - b), 0.5)
      : dot(fitValue(train, terms, ctx), design(p, terms, ctx)));
    const seq = traded.slice().sort(byListing);
    const wf = [];
    for (let i = Math.floor(seq.length * MODEL.wf_from); i < seq.length; i++) wf.push(err(seq.slice(0, i), seq[i]));
    return { loo: traded.map((p, i) => err(traded.filter((_, j) => j !== i), p)), wf };
  }
  function testValue(traded, terms, ctx) {
    const e = valueErrors(traded, terms, ctx);
    return { loo: miss(e.loo), wf: miss(e.wf) };
  }

  /** Share of (token, no-token) pairs the odds order correctly. */
  function auc(scored) {
    const pos = scored.filter((s) => s[1]).map((s) => s[0]);
    const neg = scored.filter((s) => !s[1]).map((s) => s[0]);
    let wins = 0;
    for (const x of pos) for (const y of neg) wins += x > y ? 1 : x === y ? 0.5 : 0;
    return wins / (pos.length * neg.length);
  }
  const brier = (scored) => sum(scored.map(([pr, y]) => (pr - y) ** 2)) / scored.length;

  /** Held-out odds: k-fold, and walk-forward (the later-listed half scored in four blocks, each by a fit on all
   * listed before it). Terms [] is the base rate. */
  function testOdds(all, terms, ctx) {
    const score = (train, test) => { const b = fitOdds(train, terms, ctx); return test.map((p) => [sigmoid(dot(b, design(p, terms, ctx))), tokenState(p) !== 'none']); };
    const kf = [];
    for (let f = 0; f < MODEL.folds; f++) kf.push(...score(all.filter((_, i) => i % MODEL.folds !== f), all.filter((_, i) => i % MODEL.folds === f)));
    const seq = all.slice().sort(byListing);
    const from = Math.floor(seq.length * MODEL.wf_from);
    const step = Math.ceil((seq.length - from) / 4);
    const wf = [];
    for (let i = from; i < seq.length; i += step) wf.push(...score(seq.slice(0, i), seq.slice(i, i + step)));
    return { brier: brier(kf), wf: brier(wf), auc: auc(kf), wf_auc: auc(wf), rate: kf.filter((s) => s[1]).length / kf.length, wf_rate: wf.filter((s) => s[1]).length / wf.length };
  }

  /** Forward selection from a baseline: a candidate joins only if it beats the kept set on both tests by the margin. */
  function selectTerms(candidates, base, test, better) {
    let kept = [];
    let score = base;
    const steps = candidates.map((t) => {
      const trial = test(kept.concat(t));
      const keep = better(trial, score);
      if (keep) { kept = kept.concat(t); score = trial; }
      return { term: t, kept: keep, score: trial };
    });
    return { kept, score, steps };
  }

  /** Seeded mulberry32: every run and the page draw the same samples. */
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /** Each kept term's factor on a protocol's value (a multiplier) or odds (an odds ratio). */
  function contributions(fit, terms, p, ctx) {
    const out = [];
    let j = 1;
    for (const t of terms) {
      let z = 0;
      for (const v of TERMS[t].cols(p, ctx)) z += fit[j++] * v;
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

  /** Per archetype: transactions to enter, qualifying actions a week, minutes to enter and a week, the entry step. */
  const ARCHETYPES = {
    vault: { label: 'Vault deposit', asset: 'USDC', txs: 2, weekly: 1, mins: [5, 5], action: (n, ch) => `Deposit into ${n}'s largest USDC vault on ${ch} and keep the vault shares in this wallet: they are the record a retroactive allocation reads.` },
    lending: { label: 'Supply + borrow', asset: 'USDC', txs: 4, weekly: 1, mins: [10, 5], action: (n, ch) => `Supply the USDC to ${n} on ${ch}, then borrow a second asset at no more than 30% of it and supply that back: both sides of the book, safe through a 50% price move.` },
    cdp: { label: 'Mint + pool', asset: 'ETH or BTC collateral', txs: 3, weekly: 1, mins: [15, 5], action: (n, ch) => `Open a position on ${n} on ${ch}: mint its stablecoin at no more than 40% of the maximum loan-to-value, then stake it in ${n}'s own savings or LP contract.` },
    dex: { label: 'LP + swaps', asset: "USDC and the chain's main asset, half each", txs: 3, weekly: 2, mins: [15, 5], action: (n, ch) => `Add liquidity on ${n} on ${ch} to its deepest USDC pool in a +/-20% range, and route one $100 swap a week through it: DEX programs count LP depth and swap volume.` },
    perps: { label: 'Perps margin', asset: 'USDC margin', txs: 2, weekly: 2, mins: [20, 20], action: (n, ch) => `Deposit the USDC as margin on ${n} on ${ch} and trade BTC or ETH perpetuals at 1-2x leverage with maker orders, about twice the margin in notional a week, closed within the day.` },
    prediction: { label: 'Market volume', asset: 'USDC', txs: 6, weekly: 3, mins: [20, 20], action: (n, ch) => `Spread $20-50 positions across at least five liquid markets on ${n} on ${ch} each week: these programs weigh market count and volume, not size.` },
    dollar: { label: 'Mint + stake', asset: 'USDC', txs: 3, weekly: 1, mins: [15, 5], action: (n, ch) => `Mint ${n}'s dollar token with the USDC on ${ch} (after KYC if minting asks for it, or buy it in its main pool), then stake it in ${n}'s own staking contract.` },
    btc: { label: 'BTC deposit', asset: 'BTC', txs: 2, weekly: 1, mins: [60, 5], action: (n, ch) => `Deposit BTC through ${n}'s own deposit flow on ${ch} and stake the receipt token in the product it offers, after the Bitcoin confirmations.` },
    chain: { label: 'Bridge + use', asset: 'USDC and gas', txs: 5, weekly: 3, mins: [30, 10], action: (n) => `Bridge to ${n} through its canonical bridge, then use three of its largest applications (a swap, a lending deposit, an LP position): chain programs weigh distinct applications and active weeks.` },
    product: { label: 'Product use', asset: 'USDC', txs: 2, weekly: 1, mins: [10, 5], action: (n, ch) => `Use ${n}'s core product on ${ch} through its own app: one deposit or paid action that leaves an on-chain record in this wallet.` },
  };

  /** Farm plan for a plan size, drop share and horizon. Drop = implied value x share, pro rata to the plan's
   * slice of TVL; net = drop - fees. Farm when net beats the T-bill carry plus a wage for the hours. */
  function farmPlan(p, v, o) {
    const capital = (o && o.plan) || MODEL.plan_usd;
    const share = (o && o.share) || MODEL.drop_share;
    const weeks = (o && o.weeks) || MODEL.weeks;
    const candidates = p.chains.length ? p.chains.slice(0, 3) : ['Ethereum'];
    const chain = candidates.reduce((a, c) => (gasOn(c) < gasOn(a) ? c : a));
    const gas = gasOn(chain);
    const kind = archetype(p.category);
    const a = ARCHETYPES[kind];
    const trading = kind === 'perps' ? capital * 0.0008 : kind === 'prediction' ? capital * 0.0025 : kind === 'dex' ? 0.3 : 0;
    const fees = 2 + gas * (a.txs + 2 + a.weekly * weeks) + trading * weeks + (kind === 'btc' ? 4 : 0);
    const drop = (v.implied * share * capital) / (p.tvl_usd + capital);
    const carry = (capital * MODEL.carry * weeks) / 52;
    const net = drop - fees;
    const hours = (40 + a.mins[0] + a.mins[1] * weeks) / 60;
    const hourly = net / hours;
    const falling = p.change_7d !== null && p.change_7d <= -15;
    const clears = net - carry >= MODEL.farm_hour * hours;
    const verdict = v.odds < MODEL.skip_odds || net <= 0 ? 'skip' : falling || v.odds < MODEL.farm_odds || !clears ? 'watch' : 'farm';
    const why = {
      skip: v.odds < MODEL.skip_odds ? `${pc(v.odds)} odds: few protocols like it record a token` : `${usd(fees)} of fees beat the ${usd(drop)} drop on ${usd(capital)}`,
      watch: falling ? `TVL fell ${Math.abs(p.change_7d).toFixed(0)}% in 7 days: wait for it to settle` : v.odds < MODEL.farm_odds ? `${pc(v.odds)} odds: below the ${pc(MODEL.farm_odds)} a farm needs` : `${usd(net)} net does not clear ${usd(carry)} of T-bill carry plus ${usd(MODEL.farm_hour)} an hour`,
      farm: `${usd(net)} net clears ${usd(carry)} of T-bill carry plus ${usd(MODEL.farm_hour)} an hour, at ${pc(v.odds)} odds`,
    }[verdict];
    const g = (n) => `about ${usd(gas * n)} of gas`;
    const steps = [
      { text: `Create a fresh wallet used for ${p.name} alone and write down its address: one wallet per protocol keeps the activity record clean and limits what a bad approval can reach.`, cost: 'free', time: '10 minutes' },
      { text: `Move ${usd(capital)} of ${a.asset} to this wallet on ${chain}, the cheapest of ${p.name}'s largest chains: withdraw from an exchange that serves ${chain}, or bridge from Base or Arbitrum with an aggregator. Add ${usd(Math.max(1, gas * 25))} of gas.`, cost: 'about $1-3 of withdrawal or bridge fees', time: '10-30 minutes' },
      { text: a.action(p.name, chain), cost: g(a.txs) + (kind === 'btc' ? ' plus about $4 of Bitcoin network fees' : ''), time: `${a.mins[0]} minutes` },
      { text: `Come back once a week for ${weeks} weeks to make ${a.weekly === 1 ? 'one qualifying action' : `${a.weekly} qualifying actions`} (a top-up, a claim and re-deposit, a swap or a trade): programs weigh active weeks and tenure more than one large deposit.`, cost: `${g(a.weekly)} a week${trading ? `, plus about ${usd(trading)} of trading fees` : ''}`, time: `${a.mins[1]} minutes a week` },
      { text: `Hold through week ${weeks}. At the model's ${usd(v.implied)} implied value and a ${(share * 100).toFixed(1)}% community drop shared pro rata to TVL, ${usd(capital)} of ${usd(p.tvl_usd + capital)} earns about ${usd(drop)}; fees come to ${usd(fees)}, so ${usd(net)} net, ${usd(hourly)} an hour over ${hours.toFixed(1)} hours of work, against ${usd(carry)} that T-bills would pay.`, cost: `${usd(capital)} of capital at smart-contract risk`, time: `${weeks} weeks` },
      { text: 'Exit if TVL falls more than 30% in a week, if the team announces a token with no credit for past users, or if a contract or curator incident is reported: withdraw first, investigate after.', cost: g(2), time: '5 minutes' },
      { text: `When a token or claim is announced, claim only from the link on ${p.name}'s own site or verified account, and never sign a permit or approval that arrives in a direct message.`, cost: 'free to check; the claim is one transaction', time: '5 minutes' },
    ];
    return { chain, gas, kind, label: a.label, asset: a.asset, capital, share, weeks, fees, carry, drop, net, hours, hourly, verdict, why, steps };
  }

  const stepText = (s) => `${s.text} Cost: ${s.cost}. Time: ${s.time}.`;
  const spread = (draws) => draws[0].map((_, j) => { const xs = draws.map((b) => b[j]); const m = sum(xs) / xs.length; return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1)); });

  /** The whole radar: term tests, fits, bands, bootstrap ranks, the board and every protocol accounted for. */
  function buildRadar(snapshot) {
    const all = snapshot.protocols;
    const ages = all.map((p) => ageDays(p, snapshot.as_of)).filter((a) => a !== null).map((a) => Math.min(a / 365, MODEL.age_cap_years));
    const draw = rng(MODEL.seed);
    const others = all.map((p) => [draw(), p]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const ctx = { asOf: snapshot.as_of, meanAge: sum(ages) / ages.length, cats: [...new Set(all.map((p) => p.category))].sort(), placebo: new Map(all.map((p, i) => [p.slug, others[i]])) };
    // Peers resemble the board: a bridge, staked form or exchange is priced in another regime and never ranks.
    const peers = all.filter((p) => ruleReason(p) === null);
    const traded = peers.filter((p) => tokenState(p) === 'trades');
    const watch = new Set(snapshot.watchlist);

    const flat = testValue(traded, 'flat', ctx);
    const valueSel = selectTerms(MODEL.value_terms, flat, (t) => testValue(traded, t, ctx), (a, b) => a.loo < b.loo * (1 - MODEL.margin) && a.wf < b.wf * (1 - MODEL.margin));
    const base = testOdds(peers, [], ctx);
    const oddsSel = selectTerms(MODEL.odds_terms, base, (t) => testOdds(peers, t, ctx), (a, b) => a.brier < b.brier * (1 - MODEL.margin) && a.wf < b.wf * (1 - MODEL.margin));
    const vFit = fitValue(traded, valueSel.kept, ctx);
    const oFit = fitOdds(peers, oddsSel.kept, ctx);

    // Bands: quantiles of the leave-one-out errors, checked on the walk-forward errors they never saw.
    const err = valueErrors(traded, valueSel.kept, ctx);
    const q = [0.1, 0.25, 0.75, 0.9].map((x) => quantile(err.loo.slice().sort((a, b) => a - b), x));
    const inside = (e, lo, hi) => e.filter((x) => x >= lo && x <= hi).length / e.length;
    const honesty = [['P25-P75', 0.5, q[1], q[2]], ['P10-P90', 0.8, q[0], q[3]], ['Within x3', null, -Math.log(3), Math.log(3)]]
      .map(([band, stated, lo, hi]) => ({ band, stated, loo: inside(err.loo, lo, hi), wf: inside(err.wf, lo, hi) }));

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
      let why = null;
      if (!watch.has(p.slug)) {
        why = ruleReason(p);
        if (why === null && p.tvl_usd >= snapshot.floor_usd) why = ['parent', 'Passes every visible test above the floor yet is off the watchlist: DefiLlama files it under a parent protocol'];
        if (why === null && family !== null) why = ['family', `Shares its name with ${family.name}, whose token ${family.symbol ? `(${family.symbol}) ` : ''}is on record`];
      }
      if (why !== null) setAside.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, kind: why[0], reason: why[1] });
      else candidates.push({ p, family });
    }

    const implied = (vb, ob, p) => Math.exp(dot(vb, design(p, valueSel.kept, ctx))) * sigmoid(dot(ob, design(p, oddsSel.kept, ctx)));
    const order = (vals) => vals.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).reduce((r, [, i], k) => { r[i] = k + 1; return r; }, []);
    const bootRanks = candidates.map(() => []);
    const vDraws = [];
    const oDraws = [];
    for (let b = 0; b < MODEL.boot; b++) {
      const vb = fitValue(traded.map(() => traded[Math.floor(draw() * traded.length)]), valueSel.kept, ctx);
      const ob = fitOdds(peers.map(() => peers[Math.floor(draw() * peers.length)]), oddsSel.kept, ctx, oFit);
      vDraws.push(vb);
      oDraws.push(ob);
      order(candidates.map(({ p }) => implied(vb, ob, p))).forEach((r, i) => bootRanks[i].push(r));
    }

    const rows = candidates.map(({ p, family }, i) => {
      const launch = Math.exp(dot(vFit, design(p, valueSel.kept, ctx)));
      const odds = sigmoid(dot(oFit, design(p, oddsSel.kept, ctx)));
      const band = q.map((e) => Math.max(1, Math.round(launch * odds * Math.exp(e))));
      const br = bootRanks[i].sort((a, b) => a - b);
      const v = {
        launch, odds, implied: Math.max(1, Math.round(launch * odds)), p10: band[0], p25: band[1], p75: band[2], p90: band[3],
        rank_lo: quantile(br, 0.05), rank_hi: quantile(br, 0.95), age_days: ageDays(p, snapshot.as_of),
        value_parts: contributions(vFit, valueSel.kept, p, ctx), odds_parts: contributions(oFit, oddsSel.kept, p, ctx),
      };
      const row = {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
        scope: watch.has(p.slug) ? 'watchlist' : 'early', family: family ? `${family.name}${family.symbol ? ` (${family.symbol})` : ''}` : null, value: v, implied_value_usd: v.implied,
      };
      row.plan = farmPlan(row, v);
      row.farm_steps = row.plan.steps.map(stepText);
      return row;
    });
    rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
    rows.forEach((r, i) => { r.rank = i + 1; });

    const coefs = (fit, se, terms) => { let j = 1; return terms.map((t) => { const n = TERMS[t].cols(all[0], ctx).length; j += n; return { term: t, label: TERMS[t].label, b: fit[j - n], se: se[j - n], n }; }); };
    const live = traded.map((p) => ({ name: p.name, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, fitted: Math.exp(dot(vFit, design(p, valueSel.kept, ctx))) }));
    setAside.sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
    return {
      model: MODEL, as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, total: all.length, watchlist: snapshot.watchlist.length, peers: peers.length,
      rows, live, setAside, ledger: { comps: traded.length, trades: all.filter((p) => tokenState(p) === 'trades').length, recorded: all.filter((p) => tokenState(p) === 'recorded').length },
      tests: { flat, value: valueSel, base, odds: oddsSel, bands: q, honesty, wf_value: err.wf.length },
      fits: { value: vFit, odds: oFit, value_terms: valueSel.kept, odds_terms: oddsSel.kept, value_coefs: coefs(vFit, spread(vDraws), valueSel.kept), odds_coefs: coefs(oFit, spread(oDraws), oddsSel.kept) },
    };
  }

  Object.assign(api, { MODEL, TERMS, usd, tokenState, ruleReason, ageDays, fitValue, fitOdds, testValue, testOdds, selectTerms, farmPlan, stepText, buildRadar });
})(typeof module === 'object' && module.exports ? module.exports : (window.RadarModel = {}));
