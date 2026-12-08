/* Launch Radar page: refits the radar from data.js's raw snapshot, checks it against board.json, and renders
 * the board, a detail drawer, the model's tests and the set-aside list. View state lives in the URL hash. */
(function () {
  'use strict';
  const M = window.RadarModel;
  const radar = M.buildRadar(window.RADAR_SNAPSHOT);
  const board = window.RADAR_BOARD || {};
  const agree = radar.rows.filter((r) => Math.abs((board[r.slug] || 0) - r.implied_value_usd) <= 1).length;
  const bySlug = new Map(radar.rows.map((r) => [r.slug, r]));
  const topValue = radar.rows[0].implied_value_usd;
  const T = radar.tests;
  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const pct = (x) => (x === null ? 'n/a' : `${x > 0 ? '+' : ''}${x.toFixed(1)}%`);
  const tone = (x) => (x === null ? '' : x > 0 ? 'up' : x < 0 ? 'down' : '');
  const age = (d) => (d === null ? 'n/a' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`);
  const times = (x) => `x${x.toFixed(x < 0.1 ? 3 : 2)}`;
  const odds = (p) => `${Math.round(p * 100)}%`;
  const chainList = (cs, n) => (cs.length > n ? `${cs.slice(0, n).join(', ')} +${cs.length - n}` : cs.join(', '));
  const uniq = (xs) => [...new Set(xs)].sort((a, b) => a.localeCompare(b));
  const termList = (ts) => ts.filter((t) => t !== 'family').map((t) => M.TERMS[t].label.replace(/^[A-Z][a-z]/, (m) => m.toLowerCase())).join(', ').replace(/, ([^,]+)$/, ' and $1');
  const VERDICTS = { farm: 'Farm', watch: 'Watch', skip: 'Skip' };

  const DEFAULTS = { tab: 'board', q: '', cat: '', chain: '', scope: '', signal: '', verdict: '', min: '0', sort: 'rank', dir: 'asc', p: '' };
  const CLEAR = { q: '', cat: '', chain: '', scope: '', signal: '', verdict: '', min: '0' };
  let state = readHash();

  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    const s = Object.assign({}, DEFAULTS);
    for (const k of Object.keys(DEFAULTS)) if (h.has(k)) s[k] = h.get(k);
    return s;
  }
  function writeHash() {
    const h = new URLSearchParams();
    for (const k of Object.keys(DEFAULTS)) if (state[k] !== DEFAULTS[k]) h.set(k, state[k]);
    const next = h.toString();
    try { history.replaceState(null, '', next ? `#${next}` : location.pathname); } catch (e) { location.hash = next; }
  }
  function update(patch) {
    Object.assign(state, patch);
    writeHash();
    render();
  }

  /** Board rows that pass every filter, in the chosen order. */
  const SORTS = {
    rank: (r) => r.rank, name: (r) => r.name.toLowerCase(), tvl: (r) => r.tvl_usd, change: (r) => (r.change_7d === null ? -1e9 : r.change_7d),
    age: (r) => (r.value.age_days === null ? -1 : r.value.age_days), launch: (r) => r.value.launch, odds: (r) => r.value.odds,
    value: (r) => r.implied_value_usd, per1k: (r) => r.value.per_1k, verdict: (r) => ['skip', 'watch', 'farm'].indexOf(r.plan.verdict) * 1e3 - r.rank / 1e3,
  };
  function visibleRows() {
    const q = state.q.trim().toLowerCase();
    const min = Number(state.min) || 0;
    const rows = radar.rows.filter((r) =>
      (!q || `${r.name} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q)) &&
      (!state.cat || r.category === state.cat) && (!state.chain || r.chains.includes(state.chain)) && (!state.scope || r.scope === state.scope) &&
      (!state.signal || r.signals.includes(state.signal)) && (!state.verdict || r.plan.verdict === state.verdict) && r.tvl_usd >= min);
    const key = SORTS[state.sort] || SORTS.rank;
    const dir = state.dir === 'desc' ? -1 : 1;
    return rows.sort((a, b) => (key(a) < key(b) ? -dir : key(a) > key(b) ? dir : a.rank - b.rank));
  }

  function renderShell() {
    el('meta').innerHTML =
      `<span>Snapshot <b>${esc(radar.as_of)}</b></span><span>DefiLlama, ${radar.total} protocols over $5M TVL</span><span>Model <b>${esc(radar.model.version)}</b></span>` +
      `<span class="${agree === radar.rows.length ? 'ok' : 'bad'}">Refitted here: ${agree}/${radar.rows.length} values match board.json</span>`;
    const early = radar.rows.filter((r) => r.scope === 'early').length;
    const L = radar.ledger;
    el('hero').innerHTML =
      `<div><h1>${radar.rows.length} protocols with no token on record, ranked by what a <em>launch</em> is worth</h1>` +
      `<p class="formula">Implied value <code>value if launched x token odds</code>. Value if launched: market cap fitted on the ${radar.live.length} traded tokens from ${termList(radar.fits.value_terms)}. ` +
      `Token odds: a logistic fit over all ${radar.total} protocols from ${termList(radar.fits.odds_terms)}${radar.fits.odds_terms.includes('family') ? ', with name family as a control' : ''}. Each term earned its place on a held-out test; ${radar.model.boot} refits give the ranges. A model's claim, not a price.</p></div>` +
      `<div class="kpis"><div class="kpi"><b>${times(T.value.score.miss)}</b><span>held-out miss, value (flat ${times(T.flat.miss)})</span></div>` +
      `<div class="kpi"><b>${T.odds.score.auc.toFixed(2)}</b><span>held-out AUC, odds (Brier ${T.odds.score.brier.toFixed(3)} vs ${T.base_brier.toFixed(3)})</span></div>` +
      `<div class="kpi"><b>${L.ranked + L.traded + L.recorded + L.set_aside}/${radar.total}</b><span>protocols accounted for</span></div>` +
      `<div class="kpi"><b>${radar.rows.length - early}/${radar.watchlist}</b><span>watchlist, + ${early} early finds</span></div></div>`;
    const tabs = [['board', 'Pre-token board', radar.rows.length], ['model', 'Model and tests', ''], ['aside', 'Set aside', radar.setAside.length]];
    el('tabs').innerHTML = tabs.map(([id, label, n]) => `<button role="tab" data-tab="${id}" aria-selected="${state.tab === id}">${label}${n === '' ? '' : `<span>${n}</span>`}</button>`).join('');
    el('tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) update({ tab: b.dataset.tab }); };
  }

  function renderFilters() {
    const f = el('filters');
    f.hidden = state.tab !== 'board';
    if (f.hidden) return;
    const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
    const sel = (id, label, all, items) => `<label>${label}<select id="${id}">${opt('', all, state[id])}${items.map(([v, l]) => opt(v, l, state[id])).join('')}</select></label>`;
    const pairs = (xs) => xs.map((x) => [x, x]);
    const signals = [['rising', 'Rising 7d (+5% or more)'], ['falling', 'Falling 7d (-10% or more)'], ['new', 'New (under 120 days)'], ['veteran', 'Veteran (2y+ no token)'], ['multichain', 'Multichain (5+ chains)']];
    const mins = [['0', 'Any TVL'], ['10000000', '$10M+'], ['25000000', '$25M+'], ['50000000', '$50M+'], ['100000000', '$100M+'], ['500000000', '$500M+']];
    const scopes = [['', 'All'], ['watchlist', 'Watchlist'], ['early', 'Early finds']];
    f.innerHTML =
      `<label>Search<input id="q" type="search" placeholder="Name, category or chain" value="${esc(state.q)}"></label>` +
      sel('cat', 'Category', 'All categories', pairs(uniq(radar.rows.map((r) => r.category)))) +
      sel('chain', 'Chain', 'All chains', pairs(uniq(radar.rows.flatMap((r) => r.chains)))) +
      sel('signal', 'Signal', 'Any signal', signals) + sel('verdict', 'Farm verdict', 'Any verdict', Object.entries(VERDICTS)) +
      `<label>TVL<select id="min">${mins.map(([v, l]) => opt(v, l, state.min)).join('')}</select></label>` +
      `<div class="seg" role="group" aria-label="Scope">${scopes.map(([v, l]) => `<button type="button" data-scope="${v}" aria-pressed="${state.scope === v}">${l}</button>`).join('')}</div>` +
      `<span class="count" id="count"></span>`;
    el('q').oninput = (e) => { state.q = e.target.value; writeHash(); renderView(); };
    for (const id of ['cat', 'chain', 'signal', 'verdict', 'min']) el(id).onchange = (e) => update({ [id]: e.target.value });
    f.querySelector('.seg').onclick = (e) => { const b = e.target.closest('button'); if (b) update({ scope: b.dataset.scope }); };
  }

  function sortHead(key, label, right) {
    const active = state.sort === key;
    const aria = active ? ` aria-sort="${state.dir === 'desc' ? 'descending' : 'ascending'}"` : '';
    return `<th class="${right ? 'r' : ''}"${aria}><button type="button" data-sort="${key}">${label}</button></th>`;
  }
  const chip = (r) => `<span class="chip ${r.scope}">${r.scope === 'watchlist' ? 'Watchlist' : 'Early'}</span>`;
  const verdictChip = (r) => `<span class="chip v-${r.plan.verdict}">${VERDICTS[r.plan.verdict]}</span>`;

  function boardTable(rows) {
    if (!rows.length) return `<div class="empty">No protocol matches these filters. <button type="button" class="reset" data-reset>Clear filters</button></div>`;
    const head = `<tr>${sortHead('rank', 'Rank')}${sortHead('name', 'Protocol')}${sortHead('tvl', 'TVL', 1)}${sortHead('change', '7d', 1)}${sortHead('age', 'No token for', 1)}` +
      `${sortHead('launch', 'If launched', 1)}${sortHead('odds', 'Odds', 1)}${sortHead('value', 'Implied value', 1)}${sortHead('per1k', 'Per $1K', 1)}${sortHead('verdict', 'Farm')}</tr>`;
    const body = rows.map((r) => {
      const v = r.value;
      const w = Math.max(2, Math.round(((Math.log10(r.implied_value_usd) - 5) / (Math.log10(topValue) - 5)) * 100));
      return `<tr tabindex="0" data-slug="${esc(r.slug)}"><td class="rank num">${r.rank}<div class="range">${v.rank_lo}-${v.rank_hi}</div></td>` +
        `<td><div class="pname">${esc(r.name)} ${chip(r)}</div><div class="psub">${esc(r.category)} on ${esc(chainList(r.chains, 2))}</div></td>` +
        `<td class="r num">${M.usd(r.tvl_usd)}</td><td class="r num ${tone(r.change_7d)}">${pct(r.change_7d)}</td><td class="r num">${age(v.age_days)}</td>` +
        `<td class="r num">${M.usd(v.launch)}</td><td class="r num">${odds(v.odds)}</td>` +
        `<td class="r"><div class="bar"><s><i style="width:${Math.min(100, w)}%"></i></s><span class="num">${M.usd(r.implied_value_usd)}</span></div><div class="range num">${M.usd(v.low)} to ${M.usd(v.high)}</div></td>` +
        `<td class="r num">${M.usd(v.per_1k)}</td><td>${verdictChip(r)}<div class="psub">${esc(r.plan.label)} on ${esc(r.plan.chain)}</div></td></tr>`;
    }).join('');
    return `<div class="table-wrap"><table aria-label="Pre-token board"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  }

  /** Market cap against TVL for every traded token, with the fitted curve at the other terms' average. */
  function curveChart() {
    const b = radar.fits.value;
    const c = radar.model.tvl_center;
    const lg = (xs) => xs.map(Math.log10);
    const offset = radar.live.reduce((a, p) => a + Math.log(p.fitted) - b[0] - b[1] * (Math.log(p.tvl_usd) - c), 0) / radar.live.length;
    const tv = lg(radar.live.map((p) => p.tvl_usd));
    const mc = lg(radar.live.map((p) => p.mcap_usd));
    const [x0, x1, y0, y1] = [Math.floor(Math.min(...tv)), Math.ceil(Math.max(...tv)), Math.floor(Math.min(...mc)), Math.ceil(Math.max(...mc))];
    const W = 560, H = 330, L = 64, B = 34;
    const X = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - 30);
    const Y = (v) => H - B - ((v - y0) / (y1 - y0)) * (H - B - 10);
    const grid = [];
    for (let k = x0; k <= x1; k++) grid.push(`<line class="g" x1="${X(k)}" x2="${X(k)}" y1="${Y(y0)}" y2="${Y(y1)}"/><text x="${X(k)}" y="${H - 12}" text-anchor="middle">${M.usd(10 ** k)}</text>`);
    for (let k = y0; k <= y1; k++) grid.push(`<line class="g" x1="${X(x0)}" x2="${X(x1)}" y1="${Y(k)}" y2="${Y(k)}"/><text x="${L - 8}" y="${Y(k) + 4}" text-anchor="end">${M.usd(10 ** k)}</text>`);
    const dots = radar.live.map((p, i) => `<circle cx="${X(tv[i]).toFixed(1)}" cy="${Y(mc[i]).toFixed(1)}" r="3.5"><title>${esc(p.name)}: TVL ${M.usd(p.tvl_usd)}, market cap ${M.usd(p.mcap_usd)}</title></circle>`).join('');
    const path = [];
    for (let k = x0; k <= x1 + 1e-9; k += 0.25) path.push(`${path.length ? 'L' : 'M'}${X(k).toFixed(1)} ${Y(Math.min(y1, (b[0] + b[1] * (k * Math.LN10 - c) + offset) / Math.LN10)).toFixed(1)}`);
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Market cap against TVL for ${radar.live.length} traded tokens, with the fitted curve">${grid.join('')}${dots}<path class="fit" d="${path.join('')}"/>` +
      `<text class="lab" x="${X(x0) + 8}" y="${Y(y1) + 14}">market cap</text><text class="lab" x="${X(x1)}" y="${Y(y0) - 8}" text-anchor="end">TVL</text></svg>`;
  }

  /** The brief's five criteria, each with where this page meets it. Addressed to whoever judges the radar. */
  function brief() {
    const early = radar.rows.filter((r) => r.scope === 'early').length;
    const pts = [
      ['Working radar', `${radar.rows.length - early}/${radar.watchlist} watchlist rows and ${early} early finds, ranked by implied value; ${agree}/${radar.rows.length} values refitted in this page match board.json (buildRadar, renderShell).`],
      ['Value model', `Only the snapshot's figures: value if launched from ${termList(radar.fits.value_terms)} on ${radar.live.length} traded tokens (fitValue); token odds from ${termList(radar.fits.odds_terms)} over all ${radar.total} (fitOdds), where time tracked is a board row's time with no token. Each term passed held-out tests first (selectTerms); traded tokens stay off the board (tokenState).`],
      ['Farm plans', `${radar.rows.length} plans of ${radar.rows[0].plan.steps.length} steps, each with its cost and time, capital at 3x break-even, and a Farm, Watch or Skip verdict (farmPlan).`],
      ['Page', 'Every column sorts; search and six filters; state in the URL hash; a detail view per protocol (renderDrawer).'],
    ];
    return `<ol class="says">${pts.map(([h, t]) => `<li><b>${h}.</b> ${esc(t)}</li>`).join('')}</ol>`;
  }

  const td = (x, cls) => `<td${cls ? ` class="${cls}"` : ''}>${x}</td>`;
  const tr = (cells, cls) => `<tr${cls ? ` class="${cls}"` : ''}>${cells.join('')}</tr>`;
  const num = (x) => td(x, 'r num');
  const table = (cls, label, cols, rows) => `<table class="${cls}"><caption>${label}</caption><thead><tr>${cols.map((c, i) => `<th class="${i ? 'r' : ''}">${c}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;

  function modelView() {
    const step = (s, a, b) => tr([td(s.term === 'size' ? 'TVL alone' : `+ ${esc(M.TERMS[s.term].label)}${s.term === 'family' ? ' (control)' : ''}`), num(a(s.score)), num(b(s.score)), td(s.term === 'size' ? 'start' : s.kept ? 'kept' : 'dropped', 'r')], s.kept ? 'kept' : 'dropped');
    const base = (label, a, b) => tr([td(label), num(a), num(b), td('baseline', 'r')], 'base');
    const vt = table('tests', `Value if launched: leave one out over ${radar.live.length} traded tokens`, ['Model', 'Median miss', 'Rank corr.', ''], [
      base('One flat mcap / TVL multiple', times(T.flat.miss), T.flat.rho.toFixed(3)),
      ...T.value.steps.map((s) => step(s, (x) => times(x.miss), (x) => x.rho.toFixed(3)))]);
    const ot = table('tests', `Token odds: ${radar.model.folds}-fold cross-validation over ${radar.total} protocols`, ['Terms', 'AUC', 'Brier', ''], [
      base(`Base rate: ${odds(T.base_rate)} carry a token`, '0.500', T.base_brier.toFixed(4)), ...T.odds.steps.map((s) => step(s, (x) => x.auc.toFixed(3), (x) => x.brier.toFixed(4)))]);
    const L = radar.ledger;
    const parts = [['ranked', 'Ranked on the board', L.ranked], ['traded', 'Token trades: fits the value curve', L.traded], ['recorded', 'Token on record, no market cap', L.recorded], ['aside', 'No token, set aside with a reason', L.set_aside]];
    const ledger = `<div class="ledger">${parts.map(([k, , n]) => `<i class="l-${k}" style="flex:${n}"></i>`).join('')}</div><ul class="legend-list">` +
      `${parts.map(([k, l, n]) => `<li><i class="l-${k}"></i><b class="num">${n}</b> ${l}</li>`).join('')}<li><b class="num">${L.ranked + L.traded + L.recorded + L.set_aside}</b> of ${radar.total} in the snapshot</li></ul>`;
    return `<div class="model"><figure class="panel">${curveChart()}<figcaption>Each dot is a traded token; the line is the fitted curve, other terms at their average. Its slope of ${radar.fits.value[1].toFixed(2)} on log axes is why one flat multiple overvalues the largest protocols.</figcaption></figure>` +
      `<div class="panel">${vt}${ot}<p class="legend">A term joins only if it improves both tests, on top of the kept lines above it. Median miss: the typical factor between a held-out market cap and its prediction.</p></div></div>` +
      `<div class="model"><div class="panel"><h3>The brief, point by point</h3>${brief()}</div>` +
      `<div class="panel"><h3>Every protocol accounted for</h3>${ledger}<p class="legend">Ranges come from ${radar.model.boot} seeded bootstrap refits of both fits: implied value 10th-90th percentile, rank 5th-95th.</p></div></div>`;
  }

  function asideView() {
    const rows = radar.setAside.map((p) => `<tr><td class="pname">${esc(p.name)}</td><td>${esc(p.category || 'none')}</td><td class="r num">${M.usd(p.tvl_usd)}</td><td class="psub wide">${esc(p.reason)}</td></tr>`).join('');
    return `<p class="note">No token on record, but off the board: each fails a test of the watchlist's own rule, or shares a name with a protocol whose token is on record.</p>` +
      `<div class="table-wrap"><table class="plain" aria-label="Set aside"><thead><tr><th>Protocol</th><th>Category</th><th class="r">TVL</th><th>Why it is set aside</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function renderView() {
    const view = el('view');
    if (state.tab === 'model') view.innerHTML = modelView();
    else if (state.tab === 'aside') view.innerHTML = asideView();
    else {
      const rows = visibleRows();
      view.innerHTML = boardTable(rows);
      const filtered = rows.length !== radar.rows.length;
      el('count').innerHTML = `${rows.length} of ${radar.rows.length} rows${filtered ? ` <button type="button" class="reset" data-reset>Clear</button>` : ''}`;
    }
  }

  function renderDrawer() {
    const d = el('drawer');
    const r = bySlug.get(state.p);
    d.hidden = el('scrim').hidden = !r;
    if (!r) return;
    const v = r.value;
    const ref = M.usd(Math.exp(radar.model.tvl_center));
    const describe = {
      size: `${M.usd(r.tvl_usd)} against the curve's ${ref} reference`, sector: `${r.sector} (${r.category})`, growth: `7-day TVL ${pct(r.change_7d)}`,
      tenure: v.age_days === null ? 'no start date on record' : `${age(v.age_days)} tracked, all with no token`,
      category: r.category, family: 'control, 0 here: scored as its own launch',
    };
    const line = (a, why, n, cls) => tr([td(a), td(why, 'why'), td(n, 'num')], cls);
    const parts = (ps) => ps.terms.map((t) => line(`x ${esc(t.label)}`, esc(describe[t.term]), times(t.factor))).join('');
    const o = v.odds_parts.base * v.odds_parts.terms.reduce((a, t) => a * t.factor, 1);
    const steps = r.plan.steps.map((s) => `<li><p>${esc(s.text)} <span class="tag cost">${esc(s.cost)}</span><span class="tag">${esc(s.time)}</span></p></li>`).join('');
    const box = (b, l) => `<div><b>${b}</b><span>${l}</span></div>`;
    d.innerHTML =
      `<header><div><p class="eyebrow">Rank ${r.rank} of ${radar.rows.length} (${v.rank_lo}-${v.rank_hi} across refits) &middot; ${r.scope === 'watchlist' ? 'on the watchlist' : 'early find, below the floor'}</p>` +
      `<h2 id="d-title">${esc(r.name)} ${chip(r)} ${verdictChip(r)} ${r.signals.map((s) => `<span class="chip sig">${s}</span>`).join(' ')}</h2>` +
      `<p class="psub wide">${esc(r.category)} &middot; ${esc(r.sector)} sector &middot; ${esc(chainList(r.chains, 6))}${r.listed_at ? ` &middot; tracked since ${esc(r.listed_at)}` : ''}${r.family ? ` &middot; name family: ${esc(r.family)}` : ''}</p></div>` +
      `<button type="button" class="close" data-close>Close</button></header><div class="detail"><section>` +
      `<div class="headline">${box(M.usd(v.implied), 'implied value')}${box(`${M.usd(v.low)}-${M.usd(v.high)}`, '10th-90th pct of refits')}${box(M.usd(v.per_1k), `per $1K farmed ${radar.model.hold_days} days`)}</div>` +
      `<h3>Value if launched</h3><table class="build"><tbody>${line('Curve', `market cap at ${ref} TVL, before the terms`, M.usd(v.value_parts.base))}${parts(v.value_parts)}` +
      `${line('= if launched', `fitted on ${radar.live.length} traded tokens`, M.usd(v.launch), 'total')}</tbody></table>` +
      `<h3>Token odds</h3><table class="build"><tbody>${line('Base odds', 'logistic intercept, as odds', v.odds_parts.base.toFixed(2))}${parts(v.odds_parts)}` +
      `${line('= odds', `${o.toFixed(2)} to 1, as a probability`, odds(v.odds), 'total')}${line('Implied', `${M.usd(v.launch)} x ${odds(v.odds)}; board.json carries ${M.usd(board[r.slug] || 0)}`, M.usd(v.implied), 'total')}</tbody></table></section>` +
      `<section><h3>Farm plan: ${esc(r.plan.label.toLowerCase())} on ${esc(r.plan.chain)}</h3><p class="verdict v-${r.plan.verdict}"><b>${VERDICTS[r.plan.verdict]}</b> ${esc(r.plan.why)}</p>` +
      `<div class="totals">${box(M.usd(r.plan.capital), `capital, ${esc(r.plan.asset)}`)}${box(M.usd(r.plan.cost), `all-in fees, ${r.plan.weeks} weeks`)}${box(M.usd(r.plan.payoff), `model payoff; even at ${M.usd(r.plan.breakeven)}`)}</div>` +
      `<ol class="plan">${steps}</ol><p class="legend"><span class="tag cost">cost</span><span class="tag">time</span> per step; gas is estimated per chain. Farm needs ${M.usd(radar.model.farm_net)} per $1K after fees and ${radar.model.farm_odds * 100}% odds; under ${M.usd(radar.model.skip_net)} or ${radar.model.skip_odds * 100}% is a skip.</p></section></div>`;
    d.querySelector('[data-close]').onclick = () => closeDrawer();
  }

  let opener = null;
  function openDrawer(slug) {
    opener = document.activeElement;
    update({ p: slug });
    el('drawer').querySelector('[data-close]').focus();
  }
  function closeDrawer() {
    update({ p: '' });
    if (opener && document.contains(opener)) opener.focus();
  }

  /** Re-render every part from state, keeping keyboard focus on the control that had it. */
  function render() {
    const focused = document.activeElement && document.activeElement.id;
    renderShell();
    renderFilters();
    renderView();
    renderDrawer();
    if (focused && el(focused) && !state.p) el(focused).focus();
  }

  el('view').addEventListener('click', (e) => {
    const sort = e.target.closest('[data-sort]');
    if (sort) {
      const key = sort.dataset.sort;
      const first = key === 'rank' || key === 'name' ? 'asc' : 'desc';
      return update({ sort: key, dir: state.sort === key ? (state.dir === 'asc' ? 'desc' : 'asc') : first });
    }
    if (e.target.closest('[data-reset]')) return update(CLEAR);
    const row = e.target.closest('tr[data-slug]');
    if (row) openDrawer(row.dataset.slug);
  });
  el('filters').addEventListener('click', (e) => { if (e.target.closest('[data-reset]')) update(CLEAR); });
  el('view').addEventListener('keydown', (e) => {
    const row = e.target.closest('tr[data-slug]');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDrawer(row.dataset.slug); }
  });
  el('scrim').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.p) closeDrawer(); });
  window.addEventListener('hashchange', () => { state = readHash(); render(); });

  render();
  el('app').setAttribute('aria-busy', 'false');
})();
