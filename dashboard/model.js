/* Launch Radar model, radar-peer-1.
 *
 * One file, run in two places: main.ts require()s it to write board.json, and the page loads it as a
 * classic script and recomputes every figure it shows from the raw snapshot in data.js. No protocol
 * is named anywhere in this file: the snapshot's own figures, categories and chains are the inputs.
 *
 *   peer multiple M = geometric mean of mcap / TVL over the snapshot's traded tokens in the same
 *                     category, shrunk toward its sector (and each sector toward every traded token)
 *                     by n / (n + 4): a category with few traded peers leans on its neighbours
 *   growth G        = (1 + clamp(change_7d, -50, +100) / 100) ^ 0.5
 *   durability D    = 0.6 + 0.4 x min(days tracked with no token, 730) / 730
 *   implied value   = TVL x M x G x D, with a range of the peers' middle half around it
 */
(function (api) {
  'use strict';

  const MODEL = {
    version: 'radar-peer-1',
    shrink: 4,
    ratio_floor: 0.01,
    ratio_cap: 10,
    growth_floor: -50,
    growth_cap: 100,
    growth_elasticity: 0.5,
    durability_floor: 0.6,
    durability_days: 730,
    unknown_age_days: 365,
    airdrop_share: 0.075,
    hold_days: 90,
  };

  /** DefiLlama categories grouped into the sectors a thin category borrows its peers from. */
  const SECTOR_OF = {};
  const SECTORS = {
    Trading: ['Dexs', 'Derivatives', 'Options', 'Prediction Market', 'OTC Marketplace', 'Interest Rate Derivatives', 'NFT Marketplace', 'Launchpad'],
    Credit: ['Lending', 'CDP', 'CDP Manager', 'Uncollateralized Lending', 'Collateral Markets', 'Collateral Management', 'Leveraged Farming'],
    Yield: ['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Liquidity Manager', 'Farm', 'Indexes', 'Options Vault', 'Governance Incentives', 'Token Locker'],
    Dollars: ['RWA', 'Basis Trading', 'Dual-Token Stablecoin', 'Stablecoin Wrapper', 'Algo-Stables', 'Stablecoin Issuer', 'Reserve Currency', 'Synthetics', 'CeDeFi', 'Payments', 'Crypto Card Issuer'],
    Rails: ['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Chain', 'Anchor BTC', 'Decentralized BTC', 'Privacy', 'Insurance', 'AI Agents', 'Decentralized AI', 'DOR'],
    Staking: ['Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'Restaking', 'Staking Pool', 'CEX'],
  };
  for (const sector of Object.keys(SECTORS)) for (const c of SECTORS[sector]) SECTOR_OF[c] = sector;

  /** The house rule's visible tests (the watchlist's own definition, less the floor and the parent). */
  const RULE_CATEGORIES = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
  const VERSION_MARK = /\s(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i;
  const WRAPPER_WORD = /\b(?:wrapped|staked|staking)\b/i;
  const EXCHANGE_NAME = /^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

  /** Estimated cost of one transaction per chain in USD, and whether exchanges withdraw to it directly. */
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
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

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

  /** What the snapshot records of a protocol's token: one that trades, one on record without a price, or none. */
  function tokenState(p) {
    if (p.mcap_usd !== null && p.mcap_usd > 0) return 'trades';
    if (p.gecko_id !== null || p.symbol !== null) return 'recorded';
    return 'none';
  }

  /** Why the house rule's visible tests set a pre-token protocol aside, or null when it passes them. */
  function ruleReason(p) {
    if (p.category !== null && RULE_CATEGORIES.includes(p.category)) return `${p.category}: a product of the asset it moves or stakes`;
    if (VERSION_MARK.test(p.name)) return 'Name carries a version marker: a later version of a listed protocol';
    if (WRAPPER_WORD.test(p.name)) return 'Name says wrapped or staked: a product of a token that trades';
    if (EXCHANGE_NAME.test(p.name)) return 'Begins with an exchange name: an exchange product';
    return null;
  }

  /** First word of a name, lower-case: protocols that share it are treated as one family. */
  function stemOf(name) {
    const word = name.toLowerCase().split(/[\s\-_.:()]+/)[0].replace(/[^a-z0-9]/g, '');
    return word.length >= 3 ? word : null;
  }

  function ageDays(p, asOf) {
    if (p.listed_at === null) return null;
    return Math.max(0, Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`)) / DAY_MS));
  }

  /** Peer multiples: every traded token's mcap / TVL, pooled by category, sector and the whole market. */
  function peerTable(protocols) {
    const peers = protocols.filter((p) => tokenState(p) === 'trades' && p.tvl_usd > 0);
    const logRatio = (p) => Math.log(clamp(p.mcap_usd / p.tvl_usd, MODEL.ratio_floor, MODEL.ratio_cap));
    const all = peers.map(logRatio);
    const globalLog = mean(all);
    const globalSd = Math.sqrt(mean(all.map((x) => (x - globalLog) ** 2)));
    const group = (key) => {
      const out = {};
      for (const p of peers) {
        const k = key(p);
        (out[k] = out[k] || []).push(logRatio(p));
      }
      return out;
    };
    const bySector = group((p) => SECTOR_OF[p.category] || 'Other');
    const byCategory = group((p) => p.category || 'Uncategorised');
    const k = MODEL.shrink;
    const sectors = {};
    for (const name of Object.keys(SECTORS).concat('Other')) {
      const xs = bySector[name] || [];
      const sum = xs.reduce((a, b) => a + b, 0);
      const log = (sum + k * globalLog) / (xs.length + k);
      const sd = xs.length >= 5 ? Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2))) : globalSd;
      sectors[name] = { n: xs.length, log, multiple: Math.exp(log), sd };
    }
    const categories = {};
    for (const p of protocols) {
      const name = p.category || 'Uncategorised';
      if (categories[name]) continue;
      const sector = sectors[SECTOR_OF[p.category] || 'Other'];
      const xs = byCategory[name] || [];
      const log = (xs.reduce((a, b) => a + b, 0) + k * sector.log) / (xs.length + k);
      categories[name] = { n: xs.length, raw: xs.length ? Math.exp(mean(xs)) : null, log, multiple: Math.exp(log), sector: SECTOR_OF[p.category] || 'Other' };
    }
    return { peers, global: { n: all.length, multiple: Math.exp(globalLog), sd: globalSd }, sectors, categories };
  }

  /** The traded tokens nearest a protocol: its category first, by TVL distance, then its sector. */
  function nearestPeers(p, table, count) {
    const sector = SECTOR_OF[p.category] || 'Other';
    const distance = (q) => Math.abs(Math.log(q.tvl_usd) - Math.log(p.tvl_usd));
    const same = table.peers.filter((q) => q.category === p.category).sort((a, b) => distance(a) - distance(b));
    const near = table.peers.filter((q) => q.category !== p.category && (SECTOR_OF[q.category] || 'Other') === sector).sort((a, b) => distance(a) - distance(b));
    return same.concat(near).slice(0, count).map((q) => ({ slug: q.slug, name: q.name, symbol: q.symbol, category: q.category, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd, ratio: q.mcap_usd / q.tvl_usd }));
  }

  /** Implied value from the protocol's TVL, its seven-day growth and how long it has run with no token. */
  function impliedValue(p, table, asOf) {
    const cat = table.categories[p.category || 'Uncategorised'];
    const growthPct = clamp(p.change_7d === null ? 0 : p.change_7d, MODEL.growth_floor, MODEL.growth_cap);
    const growth = (1 + growthPct / 100) ** MODEL.growth_elasticity;
    const age = ageDays(p, asOf);
    const durability = MODEL.durability_floor + (1 - MODEL.durability_floor) * Math.min(age === null ? MODEL.unknown_age_days : age, MODEL.durability_days) / MODEL.durability_days;
    const raw = p.tvl_usd * cat.multiple * growth * durability;
    const spread = Math.exp(0.674 * table.sectors[cat.sector].sd);
    return {
      multiple: cat.multiple, category_peers: cat.n, sector: cat.sector, sector_peers: table.sectors[cat.sector].n,
      growth, growth_pct: growthPct, age_days: age, durability,
      implied: Math.max(1, Math.round(raw)), low: Math.max(1, Math.round(raw / spread)), high: Math.max(1, Math.round(raw * spread)),
      per_1k: cat.multiple * growth * durability * MODEL.airdrop_share * 1000,
    };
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
    vault: { label: 'Vault deposit', asset: 'USDC', txs: 2, weekly: 1, action: (n, ch) => `Deposit into ${n}'s largest USDC vault on ${ch} (approve, then deposit) and keep the vault shares in this wallet: the shares are the record a retroactive allocation reads.`, time: '5 minutes' },
    lending: { label: 'Supply + borrow', asset: 'USDC', txs: 4, weekly: 1, action: (n, ch) => `Supply the USDC to ${n} on ${ch}, then borrow a second asset at no more than 30% of the supplied value and supply it back: a position on both sides of the book, safe from liquidation through a 50% price move.`, time: '10 minutes' },
    cdp: { label: 'Mint + pool', asset: 'ETH or BTC collateral', txs: 3, weekly: 1, action: (n, ch) => `Open a position on ${n} on ${ch}: post the collateral and mint its stablecoin at no more than 40% of the maximum loan-to-value, then stake or pool the minted stablecoin in ${n}'s own savings or LP contract.`, time: '15 minutes' },
    dex: { label: 'LP + swaps', asset: 'USDC and the chain\'s main asset, half each', txs: 3, weekly: 2, action: (n, ch) => `Add liquidity on ${n} on ${ch} to its deepest pool against USDC in a range of +/-20% around the price, and route one $100 swap a week through ${n}: LP depth and swap volume are the two things DEX programs count.`, time: '15 minutes' },
    perps: { label: 'Perps margin', asset: 'USDC margin', txs: 2, weekly: 2, action: (n, ch) => `Deposit the USDC as margin on ${n} on ${ch} and trade BTC or ETH perpetuals at 1-2x leverage with limit (maker) orders, about twice the margin in notional a week, closing each position within the day.`, time: '20 minutes a week' },
    prediction: { label: 'Market volume', asset: 'USDC', txs: 6, weekly: 3, action: (n, ch) => `Spread $20-50 positions across at least five liquid markets on ${n} on ${ch} each week: market count and volume, not size, are what prediction-market programs have weighed.`, time: '20 minutes a week' },
    dollar: { label: 'Mint + stake', asset: 'USDC', txs: 3, weekly: 1, action: (n, ch) => `Mint ${n}'s dollar token with the USDC on ${ch} (complete the issuer's KYC first if minting asks for it, or buy it in its main pool), then stake it in ${n}'s own staking contract.`, time: '15 minutes, or 1-3 days with KYC' },
    btc: { label: 'BTC deposit', asset: 'BTC', txs: 2, weekly: 1, action: (n, ch) => `Deposit BTC through ${n}'s own deposit flow on ${ch} and stake the receipt token in the product it offers; wait for the Bitcoin confirmations before the next step.`, time: '1 hour with confirmations' },
    chain: { label: 'Bridge + use', asset: 'USDC and gas', txs: 5, weekly: 3, action: (n) => `Bridge to ${n} through its canonical bridge, then use three of its largest applications (one swap, one lending deposit, one LP position): chain programs weigh distinct applications and active weeks.`, time: '30 minutes' },
    product: { label: 'Product use', asset: 'USDC', txs: 2, weekly: 1, action: (n, ch) => `Use ${n}'s core product on ${ch} through its own app: one deposit or paid action that leaves an on-chain record in this wallet.`, time: '10 minutes' },
  };

  /** Concrete farm plan: each step with what it costs and how long it takes, sized to break even. */
  function farmPlan(p, v) {
    const candidates = p.chains.length ? p.chains.slice(0, 3) : ['Ethereum'];
    let chain = candidates[0];
    for (const c of candidates) if ((CHAIN_GAS[c] || UNKNOWN_GAS)[0] < (CHAIN_GAS[chain] || UNKNOWN_GAS)[0]) chain = c;
    const [gas, direct] = CHAIN_GAS[chain] || UNKNOWN_GAS;
    const kind = archetype(p.category);
    const a = ARCHETYPES[kind];
    const weeks = Math.round(MODEL.hold_days / 7);
    const funding = direct ? 1 : 3;
    const volumeFee = kind === 'perps' ? 0.0004 * 2 * weeks : kind === 'prediction' ? 0.01 * 0.25 * weeks : 0;
    const fixed = funding + gas * (a.txs + 2) + gas * a.weekly * weeks + (kind === 'dex' ? 0.3 * weeks : 0) + (kind === 'btc' ? 4 : 0);
    const breakeven = fixed / Math.max(v.per_1k / 1000 - volumeFee, 1e-6);
    const capital = clamp(Math.ceil((3 * breakeven) / 100) * 100, 500, 25000);
    const cost = fixed + capital * volumeFee;
    const payoff = (v.per_1k * capital) / 1000;
    const g = (n) => `about ${usd(gas * n)} of gas`;
    const fundStep = direct
      ? { text: `Withdraw ${usd(capital)} of ${a.asset} from an exchange straight to this wallet on ${chain}, the cheapest of ${p.name}'s largest chains, with ${usd(Math.max(1, gas * 25))} of ${chain} gas beside it.`, cost: 'about $1 exchange withdrawal fee', time: '10-30 minutes' }
      : { text: `Bridge ${usd(capital)} of ${a.asset} to ${chain}, the cheapest of ${p.name}'s largest chains, with a bridge aggregator from Base or Arbitrum, plus ${usd(Math.max(1, gas * 25))} of ${chain} gas.`, cost: 'about $3 of bridge fees and gas', time: '15-30 minutes' };
    const steps = [
      { text: `Create a fresh wallet used for ${p.name} alone and write down its address: one wallet per protocol keeps the activity record clean and limits what a bad approval can reach.`, cost: 'free', time: '10 minutes' },
      fundStep,
      { text: a.action(p.name, chain), cost: g(a.txs) + (kind === 'btc' ? ' plus about $4 of Bitcoin network fees' : ''), time: a.time },
      { text: `Come back once a week for ${weeks} weeks to make ${a.weekly === 1 ? 'one qualifying action' : `${a.weekly} qualifying actions`} (a top-up, a claim and re-deposit, a swap or a trade): programs weigh active weeks and tenure more than one large deposit.`, cost: `${g(a.weekly)} a week${kind === 'perps' ? `, plus about ${usd(capital * 0.0008)} of trading fees` : kind === 'dex' ? ', plus about $0.30 of swap fees' : kind === 'prediction' ? ', plus about 1% spread on what you trade' : ''}`, time: kind === 'perps' || kind === 'prediction' ? '20 minutes a week' : '5 minutes a week' },
      { text: `Hold the position at least ${MODEL.hold_days} days. At the model's ${usd(v.implied)} implied value and a ${MODEL.airdrop_share * 100}% community allocation shared pro rata to TVL, ${usd(capital)} held would earn about ${usd(payoff)}; it breaks even on its fees at ${usd(breakeven)}.`, cost: `${usd(capital)} of capital at smart-contract risk`, time: `${MODEL.hold_days} days` },
      { text: `Exit if TVL falls more than 30% in a week, if the team announces a token with no credit for past users, or if a contract or curator incident is reported: withdraw first, investigate after.`, cost: g(2), time: '5 minutes' },
      { text: `When a token or claim is announced, claim only from the link on ${p.name}'s own site or verified account, and never sign a permit or approval that arrives in a direct message.`, cost: 'free to check; the claim is one transaction', time: '5 minutes' },
    ];
    return { chain, gas, kind, label: a.label, asset: a.asset, capital, breakeven, cost, payoff, weeks, steps };
  }

  function stepText(s) {
    return `${s.text} Cost: ${s.cost}. Time: ${s.time}.`;
  }

  /**
   * The whole radar: the ranked board (the watchlist plus the pre-token protocols below its floor that
   * pass the same tests), the traded tokens that calibrate it, and every protocol set aside with why.
   */
  function buildRadar(snapshot) {
    const asOf = snapshot.as_of;
    const watch = new Set(snapshot.watchlist);
    const table = peerTable(snapshot.protocols);
    const familyToken = {};
    for (const p of snapshot.protocols) {
      const stem = stemOf(p.name);
      if (stem !== null && tokenState(p) !== 'none' && !familyToken[stem]) familyToken[stem] = p;
    }
    const rows = [];
    const setAside = [];
    for (const p of snapshot.protocols) {
      if (tokenState(p) !== 'none') continue;
      const family = familyToken[stemOf(p.name)] || null;
      let reason = null;
      if (!watch.has(p.slug)) {
        reason = ruleReason(p);
        if (reason === null && p.tvl_usd >= snapshot.floor_usd) reason = 'Passes every visible test above the floor yet is off the watchlist: DefiLlama files it under a parent protocol';
        if (reason === null && family !== null) reason = `Shares its name with ${family.name}, whose token ${family.symbol ? `(${family.symbol}) ` : ''}is on record`;
      }
      if (reason !== null) {
        setAside.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason });
        continue;
      }
      const v = impliedValue(p, table, asOf);
      const plan = farmPlan(p, v);
      const signals = [];
      if (v.growth_pct >= 5) signals.push('rising');
      if (v.growth_pct <= -10) signals.push('falling');
      if (v.age_days !== null && v.age_days < 120) signals.push('new');
      if (v.age_days !== null && v.age_days >= 730) signals.push('veteran');
      if (p.chains.length >= 5) signals.push('multichain');
      rows.push({
        slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d,
        listed_at: p.listed_at, scope: watch.has(p.slug) ? 'watchlist' : 'early', family: family ? `${family.name}${family.symbol ? ` (${family.symbol})` : ''}` : null,
        value: v, plan, signals, peers: nearestPeers(p, table, 4),
        implied_value_usd: v.implied, farm_steps: plan.steps.map(stepText),
      });
    }
    rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
    rows.forEach((r, i) => { r.rank = i + 1; });
    const live = table.peers.map((p) => ({ slug: p.slug, name: p.name, symbol: p.symbol, category: p.category, sector: SECTOR_OF[p.category] || 'Other', tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, ratio: p.mcap_usd / p.tvl_usd }))
      .sort((a, b) => b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1));
    const recorded = snapshot.protocols.filter((p) => tokenState(p) === 'recorded').length;
    setAside.sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
    return { model: MODEL, as_of: asOf, source: snapshot.source, floor_usd: snapshot.floor_usd, total: snapshot.protocols.length, watchlist: snapshot.watchlist.length, rows, live, recorded, setAside, peers: table };
  }

  /** The row board.json carries: the gate's five fields, then the model's working. */
  function boardRow(r) {
    return {
      rank: r.rank, slug: r.slug, name: r.name, implied_value_usd: r.implied_value_usd, farm_steps: r.farm_steps,
      scope: r.scope, category: r.category, chains: r.chains, tvl_usd: r.tvl_usd, change_7d: r.change_7d, age_days: r.value.age_days,
      peer_multiple: Number(r.value.multiple.toFixed(4)), growth_multiplier: Number(r.value.growth.toFixed(4)), durability_multiplier: Number(r.value.durability.toFixed(4)),
      implied_low_usd: r.value.low, implied_high_usd: r.value.high, farm_capital_usd: r.plan.capital, farm_cost_usd: Number(r.plan.cost.toFixed(2)), farm_chain: r.plan.chain,
    };
  }

  Object.assign(api, { MODEL, SECTORS, CHAIN_GAS, usd, tokenState, ruleReason, ageDays, peerTable, nearestPeers, impliedValue, archetype, farmPlan, stepText, buildRadar, boardRow });
})(typeof module === 'object' && module.exports ? module.exports : (window.RadarModel = {}));
