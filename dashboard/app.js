/* Launch Radar page: refits the radar from data.js's raw snapshot, checks it against board.json (RADAR_BOARD),
 * and shows the evidence first, then the board, compare, set-aside list and a drawer per protocol. State: URL hash. */
(function () {
'use strict';
const M = window.RadarModel;
const radar = M.buildRadar(window.RADAR_SNAPSHOT);
const board = window.RADAR_BOARD || {};
const rows = radar.rows;
const T = radar.tests;
const MD = radar.model;
const bySlug = new Map(rows.map((r) => [r.slug, r]));
const topValue = rows[0].implied_value_usd;
const el = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pct = (x) => (x === null ? 'n/a' : `${x > 0 ? '+' : ''}${x.toFixed(1)}%`);
const tone = (x) => (x === null ? '' : x > 0 ? 'up' : x < 0 ? 'down' : '');
const age = (d) => (d === null ? 'n/a' : d >= 365 ? `${(d / 365).toFixed(1)} yr` : `${d} d`);
const times = (x) => `x${x.toFixed(2)}`;
const pc = (p) => `${Math.round(p * 100)}%`;
const f3 = (x) => x.toFixed(3);
const chainList = (cs, n) => (cs.length > n ? `${cs.slice(0, n).join(', ')} +${cs.length - n}` : cs.join(', '));
const VERDICTS = { farm: 'Farm', watch: 'Watch', skip: 'Skip' };

const DEFAULTS = { tab: 'board', q: '', cat: '', scope: '', verdict: '', sort: 'rank', dir: 'asc', p: '', plan: '10000', share: '7.5', wk: '13', ev: '1', pin: '' };
const CLEAR = { q: '', cat: '', scope: '', verdict: '', plan: '10000', share: '7.5', wk: '13' };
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
/** Pinned rows, up to four, feed the compare view. */
const pins = () => state.pin.split(',').filter((s) => bySlug.has(s));
const togglePin = (slug) => { const p = pins(); update({ pin: (p.includes(slug) ? p.filter((s) => s !== slug) : p.concat(slug).slice(-4)).join(',') }); };
/** Farm plans follow the reader's plan size, share and horizon. */
const planOpts = () => ({ plan: Number(state.plan), share: Number(state.share) / 100, weeks: Number(state.wk) });
function replan() { for (const r of rows) { r.plan = M.farmPlan(r, r.value, planOpts()); } }
function update(patch) {
  Object.assign(state, patch);
  writeHash();
  replan();
  render();
}

/** Integrity: this refit against board.json, the ledger and plans, checked live. */
const kinds = {};
for (const a of radar.setAside) kinds[a.kind] = (kinds[a.kind] || 0) + 1;
const L = radar.ledger;
const watched = rows.filter((r) => r.scope === 'watchlist').length;
const GROUPS = [
  ['Ranked: watchlist', watched, 'g1'], ['Ranked: early', rows.length - watched, 'g2'], ['Trades: priced comp', L.comps, 'g3'],
  ['Trades: other regime', L.trades - L.comps, 'g4'], ['Token, no price', L.recorded, 'g5'], ['Out: bridge', kinds.bridge || 0, 'g6'],
  ['Out: liquid staking', kinds.staking || 0, 'g7'], ['Out: exchange', kinds.exchange || 0, 'g8'], ['Out: versioned or wrapped', kinds.version || 0, 'g9'],
  ['Out: off-list, parent', kinds.parent || 0, 'g10'], ['Out: tokened namesake', kinds.family || 0, 'g11'],
];
const accounted = GROUPS.reduce((a, g) => a + g[1], 0);
const here = rows.reduce((a, r) => a + r.implied_value_usd, 0);
const agree = rows.filter((r) => board[r.slug] === r.implied_value_usd).length;
const CHECKS = [
  [agree === rows.length, `this table = board.json: ${agree}/${rows.length} recomputed here`],
  [rows.every((r, i) => r.rank === i + 1 && (!i || r.implied_value_usd <= rows[i - 1].implied_value_usd)), `ranks 1-${rows.length} in order, values never rise`],
  [here === Object.values(board).reduce((a, b) => a + b, 0), `totals equal ${M.usd(here)}`],
  [watched === radar.watchlist, `watchlist ${watched}/${radar.watchlist}`],
  [accounted === radar.total, `ledger ${accounted}/${radar.total}`],
  [!T.value.steps.concat(T.odds.steps).some((s) => s.term === 'placebo' && s.kept), 'placebo rejected in both fits'],
  [rows.every((r) => r.plan.steps.every((s) => s.cost && s.time)), `${rows.length} plans, every step costed and timed`],
];

/** Rows passing every filter, sorted. */
const SORTS = {
  rank: (r) => r.rank, name: (r) => r.name.toLowerCase(), tvl: (r) => r.tvl_usd, change: (r) => (r.change_7d === null ? -1e9 : r.change_7d),
  age: (r) => (r.value.age_days === null ? -1 : r.value.age_days), odds: (r) => r.value.odds, launch: (r) => r.value.launch,
  value: (r) => r.implied_value_usd, net: (r) => r.plan.net, hour: (r) => r.plan.hourly,
};
function visibleRows(ignoreVerdict) {
  const q = state.q.trim().toLowerCase();
  const list = rows.filter((r) =>
    (!q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q)) && (!state.cat || r.category === state.cat) &&
    (!state.scope || r.scope === state.scope) && (ignoreVerdict || !state.verdict || r.plan.verdict === state.verdict));
  const key = SORTS[state.sort] || SORTS.rank;
  const dir = state.dir === 'desc' ? -1 : 1;
  return list.sort((a, b) => (key(a) < key(b) ? -dir : key(a) > key(b) ? dir : a.rank - b.rank));
}

const td = (x, cls) => `<td${cls ? ` class="${cls}"` : ''}>${x}</td>`;
const tr = (cells, cls) => `<tr${cls ? ` class="${cls}"` : ''}>${cells.join('')}</tr>`;
const num = (x) => td(x, 'r num');
const table = (label, cols, body) => `<table class="tests"><caption>${label}</caption><thead><tr>${cols.map((c, i) => `<th class="${i ? 'r' : ''}">${c}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody></table>`;
const status = (s) => (s.kept ? td('kept', 'r ok') : td(s.term === 'placebo' ? 'rejected' : 'not kept', 'r'));
const kept = (sel) => sel.steps.filter((s) => s.kept).length;

function kpis() {
  const vs = T.value.score;
  const os = T.odds.score;
  const H = T.honesty;
  const farm = rows.filter((r) => r.plan.verdict === 'farm').length;
  const k = (title, big, sub) => `<div class="kpi"><span>${title}</span><b>${big}</b><span>${sub}</span></div>`;
  return k('Value miss, walk-forward', times(vs.wf), `leave-one-out ${times(vs.loo)}; one flat multiple ${times(T.flat.wf)} / ${times(T.flat.loo)}`) +
    k('Range honesty', `${pc(H[0].wf)} / ${pc(H[1].wf)}`, 'later-listed caps in P25-P75 / P10-P90; stated 50% / 80%') +
    k('Token odds, Brier', `${f3(os.brier)} / ${f3(os.wf)}`, `k-fold / walk-forward; base rate ${f3(T.base.brier)} / ${f3(T.base.wf)}; AUC ${os.auc.toFixed(2)}`) +
    k('Terms that survived', `${kept(T.value)}/${T.value.steps.length} &middot; ${kept(T.odds)}/${T.odds.steps.length}`, 'value / odds: each lowers both held-out errors; placebo fails') +
    k('Worth farming', `${farm} of ${rows.length}`, `clear T-bill carry + ${M.usd(MD.farm_hour)}/hour at ${M.usd(Number(state.plan))}, ${state.wk} weeks`) +
    k('Watchlist ranked', `${watched} / ${radar.watchlist}`, `+${rows.length - watched} early rows below the floor`);
}

function evidence() {
  const vRows = [tr([td('Flat median mcap/TVL multiple'), num(times(T.flat.loo)), num(times(T.flat.wf)), td('baseline', 'r')], 'base'),
    ...T.value.steps.map((s) => tr([td(`+ ${esc(M.TERMS[s.term].label)}`), num(times(s.score.loo)), num(times(s.score.wf)), status(s)], s.kept ? '' : 'out'))];
  const ob = (s) => `${f3(s.brier)} <i>(${s.auc.toFixed(2)})</i>`;
  const ow = (s) => `${f3(s.wf)} <i>(${s.wf_auc.toFixed(2)})</i>`;
  const oRows = [tr([td(`Base rate of peers (${pc(T.base.rate)} / ${pc(T.base.wf_rate)})`), num(f3(T.base.brier)), num(f3(T.base.wf)), td('baseline', 'r')], 'base'),
    ...T.odds.steps.map((s) => tr([td(`+ ${esc(M.TERMS[s.term].label)}`), num(ob(s.score)), num(ow(s.score)), status(s)], s.kept ? '' : 'out'))];
  const hRows = T.honesty.map((h) => tr([td(h.band), num(h.stated === null ? '-' : pc(h.stated)), num(pc(h.loo)), num(pc(h.wf))]));
  const c = (list, t) => list.find((x) => x.term === t);
  const size = c(radar.fits.value_coefs, 'size');
  const oa = c(radar.fits.odds_coefs, 'age');
  const og = c(radar.fits.odds_coefs, 'growth');
  const pm = (x) => `${x.b.toFixed(2)} &plusmn; ${x.se.toFixed(2)}`;
  const reading = [size && `Value: doubling TVL multiplies a launch's value by ${times(2 ** size.b)}, not x2 (slope ${pm(size)}), so one flat multiple overprices the largest protocols.`,
    oa && `Odds: each year listed with no token multiplies the odds of recording one by ${times(Math.exp(oa.b))} (${pm(oa)}).`,
    og && `A +10% week moves the odds by ${times(Math.exp(og.b / 10))} (${pm(og)}): fast growers are mostly new and tokenless.`].filter(Boolean);
  return `<div class="ev-head"><h2>Out-of-sample evidence</h2><p>A term stays only if it cuts both held-out errors by ${(MD.margin * 100).toFixed(1)}%: leave-one-out (${MD.folds}-fold for odds) and walk-forward, earlier listings predicting the later half. ` +
    `<button type="button" class="reset" data-ev="0">Hide evidence</button></p></div><div class="evidence">` +
    `<div class="panel">${table(`Value if launched: median miss, ${L.comps} priced comps`, ['Term, in order', 'LOO', 'Walk-fwd', ''], vRows)}<p class="legend">Comps pass the watchlist rule's tests; bridge, staked and exchange tokens are another regime. Walk-forward prices the ${T.wf_value} latest-listed from those before.</p></div>` +
    `<div class="panel">${table(`Token odds: Brier (AUC), ${radar.peers} peers`, ['Term, in order', 'K-fold', 'Walk-fwd', ''], oRows)}<p class="legend">Peers: every protocol the rule's tests let through, token or not. Lower Brier is better.</p></div>` +
    `<div class="panel">${table('Is the printed range honest?', ['Band', 'Stated', 'LOO', 'Walk-fwd'], hRows)}<p class="legend">Bands: leave-one-out error quantiles, checked walk-forward on unseen tokens. ${MD.boot} bootstrap refits give rank ranges and &plusmn; s.e.</p><ul class="says">${reading.map((x) => `<li>${x}</li>`).join('')}</ul></div></div>`;
}

function ledger() {
  return `<div class="acct panel"><div class="acct-head"><h2>Protocol accounting: all ${radar.total}</h2><span>${rows.length} ranked, ${L.trades + L.recorded} already record a token, ${radar.setAside.length} set aside with a reason</span></div>` +
    `<div class="ledger">${GROUPS.map(([l, n, c]) => `<i class="${c}" style="flex:${n}" title="${l}: ${n}"></i>`).join('')}</div>` +
    `<ul class="legend-list">${GROUPS.map(([l, n, c]) => `<li><i class="${c}"></i>${l}<b class="num">${n}</b></li>`).join('')}</ul>` +
    `<ul class="checks">${CHECKS.map(([ok, text]) => `<li class="${ok ? 'ok' : 'bad'}">${ok ? '&check;' : '&cross;'} ${esc(text)}</li>`).join('')}</ul></div>`;
}

function renderShell() {
  el('meta').innerHTML = `<span>DefiLlama snapshot <b>${esc(radar.as_of)}</b>, ${radar.total} protocols over $5M TVL</span><span>Model <b>${esc(MD.version)}</b>, refitted in this page</span>`;
  const terms = (ts) => ts.map((t) => M.TERMS[t].label.replace(/^[A-Z](?=[a-z])/, (m) => m.toLowerCase())).join(', ').replace(/, ([^,]+)$/, ' and $1');
  el('hero').innerHTML = `<h1>Pre-token protocols, ranked by what a <em>launch</em> would be worth</h1>` +
    `<p class="formula"><b>Implied value = value if launched &times; token odds.</b> Value if launched: market cap fitted on ${L.comps} priced comps from ${terms(radar.fits.value_terms)}. ` +
    `Token odds: a logistic fit over ${radar.peers} peers from ${terms(radar.fits.odds_terms)}. Every coefficient is fitted here and tested held-out; none is hand-set.</p>`;
  el('kpis').innerHTML = kpis();
  el('evidence').innerHTML = state.ev === '0' ? '' : ledger() + evidence();
  const tabs = [['board', 'Board', rows.length], ['compare', 'Compare', pins().length], ['aside', 'Set aside', radar.setAside.length]];
  el('tabs').innerHTML = tabs.map(([id, label, n]) => `<button role="tab" data-tab="${id}" aria-selected="${state.tab === id}">${label}<span>${n}</span></button>`).join('') +
    (state.ev === '0' ? '<button type="button" class="reset" data-ev="1">Show evidence</button>' : '');
}

function renderFilters() {
  const f = el('filters');
  f.hidden = state.tab !== 'board';
  if (f.hidden) return;
  const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
  const sel = (id, label, all, items) => `<label>${label}<select id="${id}">${opt('', all, state[id])}${items.map(([v, l]) => opt(v, l, state[id])).join('')}</select></label>`;
  const pairs = (xs) => xs.map((x) => [x, x]);
  const seg = (key, items) => `<div class="seg" role="group" aria-label="${key}">${items.map(([v, l]) => `<button type="button" data-${key}="${v}" aria-pressed="${state[key] === v}">${l}</button>`).join('')}</div>`;
  const counts = { '': 0, farm: 0, watch: 0, skip: 0 };
  for (const r of visibleRows(true)) { counts[''] += 1; counts[r.plan.verdict] += 1; }
  const range = (id, label, min, max, step, unit) => `<label>${label} <output id="${id}-out">${state[id]}${unit}</output><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${state[id]}"></label>`;
  f.innerHTML =
    seg('verdict', [['', `All ${counts['']}`], ['farm', `Farm ${counts.farm}`], ['watch', `Watch ${counts.watch}`], ['skip', `Skip ${counts.skip}`]]) +
    seg('scope', [['', 'All tiers'], ['watchlist', 'Watchlist'], ['early', 'Early']]) +
    `<label>Plan size<select id="plan">${[1000, 5000, 10000, 25000, 100000].map((v) => opt(String(v), M.usd(v), state.plan)).join('')}</select></label>` +
    range('share', 'Drop share', 2.5, 15, 0.5, '%') + range('wk', 'Horizon', 4, 26, 1, ' wk') + '<i class="break"></i>' +
    `<label>Search<input id="q" type="search" placeholder="Name, category, chain" value="${esc(state.q)}"></label>` +
    sel('cat', 'Category', 'All categories', pairs([...new Set(rows.map((r) => r.category))].sort())) +
    '<div class="acts"><button type="button" data-reset>Reset</button><button type="button" data-csv>CSV</button></div><span class="count" id="count"></span>';
  el('q').oninput = (e) => { state.q = e.target.value; writeHash(); renderView(); };
  for (const id of ['cat', 'plan']) el(id).onchange = (e) => update({ [id]: e.target.value });
  for (const id of ['share', 'wk']) {
    el(id).oninput = (e) => { state[id] = e.target.value; el(`${id}-out`).textContent = `${e.target.value}${id === 'wk' ? ' wk' : '%'}`; writeHash(); replan(); el('kpis').innerHTML = kpis(); renderView(); };
    el(id).onchange = () => render();
  }
}

function sortHead(key, label, right) {
  const aria = state.sort === key ? ` aria-sort="${state.dir === 'desc' ? 'descending' : 'ascending'}"` : '';
  return `<th class="${right ? 'r' : ''}"${aria}><button type="button" data-sort="${key}">${label}</button></th>`;
}
const chip = (r) => `<span class="chip ${r.scope}">${r.scope === 'watchlist' ? 'Watchlist' : 'Early'}</span>`;
const verdictChip = (r) => `<span class="chip v-${r.plan.verdict}">${VERDICTS[r.plan.verdict]}</span>`;
const meter = (share, cls) => `<s class="${cls || ''}"><i style="width:${Math.max(2, Math.min(100, Math.round(share * 100)))}%"></i></s>`;

function boardTable(list) {
  if (!list.length) return '<div class="empty">No protocol matches these filters. <button type="button" class="reset" data-reset>Clear filters</button></div>';
  const span = Math.log10(topValue) - 5;
  const head = `<tr><th>Pin</th>${sortHead('rank', '# Range')}${sortHead('name', 'Protocol')}${sortHead('tvl', 'TVL', 1)}${sortHead('change', '7d', 1)}${sortHead('age', 'No token for', 1)}` +
    `${sortHead('odds', 'Token odds', 1)}${sortHead('launch', 'If it launches', 1)}${sortHead('value', 'Implied value, P25-P75', 1)}${sortHead('net', 'Verdict, net of fees', 1)}${sortHead('hour', 'Net / hour', 1)}</tr>`;
  const body = list.map((r) => {
    const v = r.value;
    return `<tr tabindex="0" data-slug="${esc(r.slug)}"><td><button type="button" class="pin" data-pin="${esc(r.slug)}" aria-pressed="${pins().includes(r.slug)}" aria-label="Pin ${esc(r.name)}">Pin</button></td><td class="rank num">${r.rank}<div class="range">${v.rank_lo}-${v.rank_hi}</div></td>` +
      `<td><div class="pname">${esc(r.name)} ${chip(r)}</div><div class="psub">${esc(r.category)} &middot; ${esc(chainList(r.chains, 2))}</div></td>` +
      `<td class="r num">${M.usd(r.tvl_usd)}</td><td class="r num ${tone(r.change_7d)}">${pct(r.change_7d)}</td><td class="r num">${age(v.age_days)}</td>` +
      `<td class="r"><div class="bar">${meter(v.odds, 'odds')}<span class="num">${pc(v.odds)}</span></div></td><td class="r num">${M.usd(v.launch)}</td>` +
      `<td class="r"><div class="bar">${meter((Math.log10(r.implied_value_usd) - 5) / span)}<span class="num">${M.usd(r.implied_value_usd)}</span></div><div class="range num">${M.usd(v.p25)}-${M.usd(v.p75)}</div></td>` +
      `<td class="r">${verdictChip(r)} <span class="num">${M.usd(r.plan.net)}</span><div class="range num">drop ${M.usd(r.plan.drop)} - fees ${M.usd(r.plan.fees)}</div></td>` +
      `<td class="r num ${tone(r.plan.hourly)}">${M.usd(r.plan.hourly)}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table aria-label="Pre-token board"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

function asideView() {
  const list = radar.setAside.map((p) => `<tr><td class="pname">${esc(p.name)}</td><td>${esc(p.category)}</td><td class="r num">${M.usd(p.tvl_usd)}</td><td class="psub wide">${esc(p.reason)}</td></tr>`).join('');
  return '<p class="note">No token on record, but each fails a test of the watchlist\'s own rule or shares a tokened protocol\'s name.</p>' +
    `<div class="table-wrap"><table aria-label="Set aside"><thead><tr><th>Protocol</th><th>Category</th><th class="r">TVL</th><th>Why it is set aside</th></tr></thead><tbody>${list}</tbody></table></div>`;
}

/** Pinned protocols side by side; the best of each comparable line is marked. */
function compareView() {
  const list = pins().length ? pins().map((s) => bySlug.get(s)) : rows.slice(0, 3);
  const line = (label, show, key, hi) => {
    const xs = key ? list.map(key) : [];
    const best = hi ? Math.max(...xs) : Math.min(...xs);
    return tr([td(label), ...list.map((r, i) => td(show(r), `r num${key && list.length > 1 && xs[i] === best ? ' ok' : ''}`))]);
  };
  const factor = (part, label) => (t) => line(`${label} &times; ${esc(M.TERMS[t].label)}`, (r) => times(r.value[part].terms.find((x) => x.term === t).factor));
  const body = [
    line('Rank (5-95% of refits)', (r) => `${r.rank} (${r.value.rank_lo}-${r.value.rank_hi})`, (r) => r.rank), line('TVL', (r) => M.usd(r.tvl_usd)),
    line('7-day TVL', (r) => pct(r.change_7d)), line('No token for', (r) => age(r.value.age_days)),
    ...radar.fits.value_terms.map(factor('value_parts', 'Value')), line('If it launches', (r) => M.usd(r.value.launch), (r) => r.value.launch, 1),
    ...radar.fits.odds_terms.map(factor('odds_parts', 'Odds')), line('Token odds', (r) => pc(r.value.odds), (r) => r.value.odds, 1),
    line('Implied value', (r) => M.usd(r.implied_value_usd), (r) => r.implied_value_usd, 1), line('P25-P75', (r) => `${M.usd(r.value.p25)}-${M.usd(r.value.p75)}`),
    line('Farm plan', (r) => esc(`${r.plan.label}, ${r.plan.chain}`)),
    line('Net / hour', (r) => M.usd(r.plan.hourly), (r) => r.plan.hourly, 1), line('Verdict', verdictChip),
  ];
  const head = list.map((r) => `<th class="r"><button type="button" data-open="${esc(r.slug)}">${esc(r.name)}</button> ${pins().includes(r.slug) ? `<button type="button" class="reset" data-pin="${esc(r.slug)}">Unpin</button>` : ''}</th>`).join('');
  return `<p class="note">${pins().length ? 'Green marks the best of each line.' : 'Top 3 shown: pin up to four board rows to compare them.'} Factors multiply the curve value and base odds.</p>` +
    `<div class="table-wrap"><table class="cmp" aria-label="Compare"><thead><tr><th>Line</th>${head}</tr></thead><tbody>${body.join('')}</tbody></table></div>`;
}

function renderView() {
  const view = el('view');
  if (state.tab === 'compare') view.innerHTML = compareView();
  else if (state.tab === 'aside') view.innerHTML = asideView();
  else {
    const list = visibleRows();
    view.innerHTML = boardTable(list);
    el('count').textContent = `${list.length} of ${rows.length} rows`;
  }
}

function renderDrawer() {
  const d = el('drawer');
  const r = bySlug.get(state.p);
  d.hidden = el('scrim').hidden = !r;
  if (!r) return;
  const v = r.value;
  const P = r.plan;
  const describe = {
    size: `${M.usd(r.tvl_usd)} against the curve's ${M.usd(Math.exp(MD.tvl_center))} reference`, category: r.category, growth: `7-day TVL ${pct(r.change_7d)}`,
    age: v.age_days === null ? 'no listing date on record' : `${age(v.age_days)} listed, all with no token`, chains: `${r.chains.length} chains`,
  };
  const line = (a, why, n, cls) => tr([td(a), td(why, 'why'), td(n, 'num')], cls);
  const parts = (ps) => ps.terms.map((t) => line(`&times; ${esc(t.label)}`, esc(describe[t.term]), times(t.factor))).join('');
  const o = v.odds_parts.base * v.odds_parts.terms.reduce((a, t) => a * t.factor, 1);
  const box = (b, l) => `<div><b>${b}</b><span>${l}</span></div>`;
  d.innerHTML =
    `<header><div><p class="eyebrow">Rank ${r.rank} of ${rows.length} (${v.rank_lo}-${v.rank_hi} across ${MD.boot} refits) &middot; ${r.scope === 'watchlist' ? 'on the watchlist' : 'early find, below the floor'}</p>` +
    `<h2 id="d-title">${esc(r.name)} ${chip(r)} ${verdictChip(r)}</h2>` +
    `<p class="psub wide">${esc(r.category)} &middot; ${esc(chainList(r.chains, 6))}${r.listed_at ? ` &middot; listed ${esc(r.listed_at)}` : ''}${r.family ? ` &middot; name family: ${esc(r.family)}` : ''}</p></div>` +
    '<button type="button" class="close" data-close>Close</button></header><div class="detail"><section>' +
    `<div class="headline">${box(M.usd(v.implied), 'implied value')}${box(`${M.usd(v.p25)}-${M.usd(v.p75)}`, `P25-P75; P10-P90 ${M.usd(v.p10)}-${M.usd(v.p90)}`)}${box(M.usd(P.hourly), 'net per hour of your time')}</div>` +
    `<h3>Value if launched</h3><table class="build"><tbody>${line('Curve', 'market cap at the reference TVL', M.usd(v.value_parts.base))}${parts(v.value_parts)}` +
    `${line('= if launched', `fitted on ${L.comps} priced comps`, M.usd(v.launch), 'total')}</tbody></table>` +
    `<h3>Token odds</h3><table class="build"><tbody>${line('Base odds', 'logistic intercept, as odds', v.odds_parts.base.toFixed(2))}${parts(v.odds_parts)}` +
    `${line('= odds', `${o.toFixed(2)} to 1, as a probability`, pc(v.odds), 'total')}${line('Implied', `${M.usd(v.launch)} &times; ${pc(v.odds)}; board.json carries ${M.usd(board[r.slug] || 0)}`, M.usd(v.implied), 'total')}</tbody></table></section>` +
    `<section><h3>Farm plan: ${esc(P.label.toLowerCase())} on ${esc(P.chain)}</h3><p class="verdict v-${P.verdict}"><b>${VERDICTS[P.verdict]}</b> ${esc(P.why)}</p>` +
    `<div class="totals">${box(M.usd(P.capital), `capital, ${esc(P.asset)}`)}${box(M.usd(P.drop), `drop at ${(P.share * 100).toFixed(1)}%, pro rata`)}${box(M.usd(P.fees), `all fees, ${P.weeks} weeks`)}${box(M.usd(P.net), `net; ${P.hours.toFixed(1)} hours of work`)}</div>` +
    `<ol class="plan">${P.steps.map((s) => `<li><p>${esc(s.text)} <span class="tag cost">${esc(s.cost)}</span><span class="tag">${esc(s.time)}</span></p></li>`).join('')}</ol>` +
    `<p class="legend">Farm: net beats ${pc(MD.carry)} carry + ${M.usd(MD.farm_hour)}/hour, odds ${pc(MD.farm_odds)}+, no 15% weekly fall. Skip: fees beat the drop or odds under ${pc(MD.skip_odds)}.</p></section></div>`;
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

/** Download the visible rows as CSV. */
function exportCsv() {
  const cols = ['rank', 'slug', 'name', 'scope', 'category', 'tvl_usd', 'implied_value_usd'];
  const lines = visibleRows().map((r) => cols.map((c) => JSON.stringify(r[c])).concat(r.value.odds.toFixed(4), Math.round(r.value.launch), r.plan.verdict, r.plan.net.toFixed(2)).join(','));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([[[...cols, 'token_odds', 'launch_usd', 'verdict', 'net_usd'].join(',')].concat(lines).join('\n')], { type: 'text/csv' }));
  a.download = 'launch-radar.csv';
  a.click();
}

/** Re-render from state, keeping focus on the control that had it. */
function render() {
  const focused = document.activeElement && document.activeElement.id;
  renderShell();
  renderFilters();
  renderView();
  renderDrawer();
  if (focused && el(focused) && !state.p) el(focused).focus();
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t || t.closest('#drawer')) return;
  const ds = t.dataset;
  if (ds.sort) return update({ sort: ds.sort, dir: state.sort === ds.sort ? (state.dir === 'asc' ? 'desc' : 'asc') : ds.sort === 'rank' || ds.sort === 'name' ? 'asc' : 'desc' });
  if (ds.tab) return update({ tab: ds.tab });
  if (ds.pin) return togglePin(ds.pin);
  if (ds.open) return openDrawer(ds.open);
  if (ds.ev) return update({ ev: ds.ev });
  if ('csv' in ds) return exportCsv();
  if ('reset' in ds) return update(CLEAR);
  if ('verdict' in ds) return update({ verdict: ds.verdict });
  if ('scope' in ds) return update({ scope: ds.scope });
});
el('view').addEventListener('click', (e) => { const row = e.target.closest('tr[data-slug]'); if (row && !e.target.closest('button')) openDrawer(row.dataset.slug); });
el('view').addEventListener('keydown', (e) => {
  const row = e.target.closest('tr[data-slug]');
  if (row && e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDrawer(row.dataset.slug); }
});
el('scrim').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.p) closeDrawer();
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); el('jump').focus(); }
});
el('names').innerHTML = rows.map((r) => `<option value="${esc(r.name)}"></option>`).join('');
el('jump').onchange = (e) => { const r = rows.find((x) => x.name === e.target.value); if (r) { e.target.value = ''; openDrawer(r.slug); } };
window.addEventListener('hashchange', () => { state = readHash(); replan(); render(); });

replan();
render();
el('app').setAttribute('aria-busy', 'false');
})();
