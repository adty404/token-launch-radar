/* Launch Radar page: refits the radar from data.js's raw snapshot, checks it against board.json (RADAR_BOARD), and
 * shows the headline tests, ledger and every term's held-out tests first, then the board, a model sandbox, the
 * set-aside list and a drawer per protocol. State: URL hash. */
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

const DEFAULTS = { tab: 'board', q: '', cat: '', scope: '', verdict: '', sort: 'rank', dir: 'asc', p: '', plan: '10000', share: '7.5', wk: '13', sv: radar.fits.value_terms.join(','), so: radar.fits.odds_terms.join(',') };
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
  ['Ranked: watchlist', watched, 'signal'], ['Ranked: early', rows.length - watched, 'early'], ['Trades: priced comp', L.comps, 'amber'],
  ['Trades: other regime', L.trades - L.comps, 'amber-dim'], ['Token, no price', L.recorded, 'violet'], ['Out: bridge', kinds.bridge || 0, 'down'],
  ['Out: liquid staking', kinds.staking || 0, 'down-dim'], ['Out: exchange', kinds.exchange || 0, 'slate'], ['Out: versioned or wrapped', kinds.version || 0, 'faint'],
  ['Out: off-list, parent', kinds.parent || 0, 'early-dim'], ['Out: tokened namesake', kinds.family || 0, 'signal-dim'],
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

function kpis() {
  const vs = T.value.score;
  const os = T.odds.score;
  const H = T.honesty;
  const farm = rows.filter((r) => r.plan.verdict === 'farm').length;
  const k = (title, big, sub) => `<div class="kpi"><span>${title}</span><b>${big}</b><span>${sub}</span></div>`;
  const kept = (t, all) => `${t.kept.length}/${all.length}`;
  return k('Watchlist covered', `${watched}/${radar.watchlist}`, `+${rows.length - watched} early finds under the floor; ${radar.setAside.length} set aside, each with a reason`) +
    k('Value miss, walk-forward', times(vs.wf), `leave-one-out ${times(vs.loo)}; one flat multiple ${times(T.flat.wf)} / ${times(T.flat.loo)}`) +
    k('Range honesty', `${pc(H[0].wf)} / ${pc(H[1].wf)}`, 'later-listed caps in P25-P75 / P10-P90; stated 50% / 80%') +
    k('Token odds, Brier', `${f3(os.brier)} / ${f3(os.wf)}`, `k-fold / walk-forward; base rate ${f3(T.base.brier)} / ${f3(T.base.wf)}; AUC ${os.auc.toFixed(2)}`) +
    k('Terms kept', `${kept(T.value, MD.value_terms)} &middot; ${kept(T.odds, MD.odds_terms)}`, 'value / odds: each beats both held-out tests; the placebo fails') +
    k('Worth farming', `${farm} of ${rows.length}`, `clear T-bill carry + ${M.usd(MD.farm_hour)}/hour at ${M.usd(Number(state.plan))}, ${state.wk} weeks`);
}

function ledger() {
  return `<div class="acct panel"><div class="acct-head"><h2>Protocol accounting: all ${radar.total}</h2><span>${rows.length} ranked, ${L.trades + L.recorded} already record a token, ${radar.setAside.length} set aside with a reason</span></div>` +
    `<div class="ledger">${GROUPS.map(([l, n, c]) => `<i style="flex:${n};background:var(--${c})" title="${l}: ${n}"></i>`).join('')}</div>` +
    `<ul class="legend-list">${GROUPS.map(([l, n, c]) => `<li><i style="background:var(--${c})"></i>${l}<b class="num">${n}</b></li>`).join('')}</ul>` +
    `<p class="verdict v-skip"><b>Never ranked, largest first:</b> ${radar.setAside.slice(0, 8).map((a) => `${esc(a.name)} ${M.usd(a.tvl_usd)} <i>${a.kind}</i>`).join(' &middot; ')}. ` +
    'Each wraps, bridges or stakes a token that already trades, or is an exchange: none can launch one, so none is priced as a launch.</p>' +
    `<ul class="checks">${CHECKS.map(([ok, text]) => `<li class="${ok ? 'ok' : 'bad'}">${ok ? '&check;' : '&cross;'} ${esc(text)}</li>`).join('')}</ul></div>`;
}

function renderShell() {
  el('meta').innerHTML = `<span>DefiLlama snapshot <b>${esc(radar.as_of)}</b>, ${radar.total} protocols over $5M TVL</span><span>Model <b>${esc(MD.version)}</b>, refitted in this page</span>`;
  const terms = (ts) => ts.map((t) => M.TERMS[t].label.replace(/^[A-Z](?=[a-z])/, (m) => m.toLowerCase())).join(', ').replace(/, ([^,]+)$/, ' and $1');
  el('hero').innerHTML = `<h1>Pre-token protocols, ranked by what a <em>launch</em> would be worth</h1>` +
    `<p class="formula"><b>Implied value = value if launched &times; token odds.</b> Value if launched: market cap fitted on ${L.comps} priced comps from ${terms(radar.fits.value_terms)}. ` +
    `Token odds: a logistic fit over ${radar.peers} peers from ${terms(radar.fits.odds_terms)}. Every coefficient is fitted here and tested held-out; none is hand-set.</p>`;
  el('kpis').innerHTML = kpis();
  el('ledger').innerHTML = ledger() + evidence();
  const tabs = [['board', 'Board', rows.length], ['sandbox', 'Model sandbox', ''], ['aside', 'Set aside', radar.setAside.length]];
  el('tabs').innerHTML = tabs.map(([id, label, n]) => `<button role="tab" data-tab="${id}" aria-selected="${state.tab === id}">${label}<span>${n}</span></button>`).join('');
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
    '<button type="button" class="reset" data-reset>Reset filters</button><span class="count" id="count"></span>';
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
  const head = `<tr>${sortHead('rank', '# Range')}${sortHead('name', 'Protocol')}${sortHead('tvl', 'TVL', 1)}${sortHead('change', '7d', 1)}${sortHead('age', 'No token for', 1)}` +
    `${sortHead('odds', 'Token odds', 1)}${sortHead('launch', 'If it launches', 1)}${sortHead('value', 'Implied value, P25-P75', 1)}${sortHead('net', 'Verdict, net of fees', 1)}${sortHead('hour', 'Net / hour', 1)}</tr>`;
  const body = list.map((r) => {
    const v = r.value;
    return `<tr tabindex="0" data-slug="${esc(r.slug)}"><td class="rank num">${r.rank}<div class="range">${v.rank_lo}-${v.rank_hi}</div></td>` +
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
  return '<p class="note">No token on record, but each fails a test of the watchlist\'s rule or shares a tokened name.</p>' +
    `<div class="table-wrap"><table aria-label="Set aside"><thead><tr><th>Protocol</th><th>Category</th><th class="r">TVL</th><th>Why it is set aside</th></tr></thead><tbody>${list}</tbody></table></div>`;
}

/** Every candidate term's held-out tests, each with a sandbox switch: the reader's terms refit both models on this
 * snapshot, face the same tests and re-rank the board in the sandbox tab. */
const picked = (k) => state[k].split(',').filter((t) => M.TERMS[t]);
const sandboxes = {};
function evidence() {
  const term = (k, s) => td(`<label><input type="checkbox" id="${k}-${s.term}" data-sb="${k}" value="${s.term}"${picked(k).includes(s.term) ? ' checked' : ''}> ${esc(M.TERMS[s.term].label)}</label>`);
  const steps = (k, sel, a, b) => sel.steps.map((s) => tr([term(k, s), num(a(s.score)), num(b(s.score)), status(s)], s.kept ? '' : 'out'));
  const vRows = [tr([td('Flat median mcap/TVL multiple'), num(times(T.flat.loo)), num(times(T.flat.wf)), td('baseline', 'r')], 'base'), ...steps('sv', T.value, (x) => times(x.loo), (x) => times(x.wf))];
  const oRows = [tr([td(`Base rate (${pc(T.base.rate)} / ${pc(T.base.wf_rate)})`), num(f3(T.base.brier)), num(f3(T.base.wf)), td('baseline', 'r')], 'base'),
    ...steps('so', T.odds, (x) => `${f3(x.brier)} <i>(${x.auc.toFixed(2)})</i>`, (x) => `${f3(x.wf)} <i>(${x.wf_auc.toFixed(2)})</i>`)];
  const hRows = T.honesty.map((h) => tr([td(h.band), num(h.stated === null ? '-' : pc(h.stated)), num(pc(h.loo)), num(pc(h.wf))]));
  const size = radar.fits.value_coefs.find((x) => x.term === 'size');
  return `<div class="ev-head"><h2>Out-of-sample evidence</h2><p>A term stays only if it cuts both held-out errors by ${(MD.margin * 100).toFixed(1)}%: leave-one-out (${MD.folds}-fold for odds) and walk-forward, earlier listings predicting the later half. ` +
    'Switch any term, the placebo included, to refit your own model in the sandbox.</p></div><div class="evidence">' +
    `<div class="panel">${table(`Value if launched: median miss, ${L.comps} priced comps`, ['Term', 'LOO', 'Walk-fwd', ''], vRows)}<p class="legend">Comps pass the rule's tests and own their token. Walk-forward prices the ${T.wf_value} latest-listed from those before.${size ? ` Doubling TVL multiplies value by ${times(2 ** size.b)}, not x2 (slope ${size.b.toFixed(2)} &plusmn; ${size.se.toFixed(2)}).` : ''}</p></div>` +
    `<div class="panel">${table(`Token odds: Brier (AUC), ${radar.peers} peers`, ['Term', 'K-fold', 'Walk-fwd', ''], oRows)}<p class="legend">Peers, token or not, pass the rule's tests and have no tokened sibling. Lower Brier is better.</p></div>` +
    `<div class="panel">${table('Is the printed range honest?', ['Band', 'Stated', 'LOO', 'Walk-fwd'], hRows)}<p class="legend">Bands are leave-one-out error quantiles. ${MD.boot} bootstrap refits give rank ranges and &plusmn; s.e.</p>${fitChart()}` +
    `<p class="legend">Each dot is a priced comp: across, its cap predicted with it left out; up, its real cap over that prediction. Stripes: the printed P25-P75 and P10-P90 bands; green dots fall inside P25-P75.</p></div></div>`;
}

/** Each comp's real cap over its leave-one-out prediction, against that prediction, over the printed bands. */
function fitChart() {
  const pts = T.comps.map(([m, e]) => [Math.log10(m) - e / Math.LN10, e / Math.LN10]);
  const xs = pts.map((p) => p[0]);
  const x0 = Math.floor(Math.min(...xs));
  const x1 = Math.ceil(Math.max(...xs));
  const r = Math.ceil(Math.max(...pts.map((p) => Math.abs(p[1]))));
  const X = (v) => (44 + ((v - x0) / (x1 - x0)) * 296).toFixed(1);
  const Y = (v) => (78 - (v / r) * 70).toFixed(1);
  const q = T.bands.map((e) => e / Math.LN10);
  const stripe = (lo, hi, cls) => `<rect class="${cls}" x="44" width="296" y="${Y(hi)}" height="${(Y(lo) - Y(hi)).toFixed(1)}"/>`;
  let ticks = '';
  for (let v = x0; v <= x1; v++) ticks += `<text x="${X(v)}" y="164">$${10 ** (v - 6)}M</text>`;
  for (let v = -r; v <= r; v++) ticks += `<text x="40" y="${+Y(v) + 3}" class="y">x${10 ** v}</text>`;
  return `<svg class="fit" viewBox="0 0 360 168" role="img" aria-label="${pts.length} comps: real cap over held-out prediction, against the prediction">${stripe(q[0], q[3], 'p90')}${stripe(q[1], q[2], 'p50')}` +
    `<line x1="44" x2="340" y1="${Y(0)}" y2="${Y(0)}"/>${pts.map(([x, y]) => `<circle cx="${X(x)}" cy="${Y(y)}" r="2.4"${y >= q[1] && y <= q[2] ? ' class="in"' : ''}/>`).join('')}${ticks}</svg>`;
}

function sandboxView() {
  const key = `${state.sv}|${state.so}`;
  const mine = sandboxes[key] || (sandboxes[key] = M.buildRadar(window.RADAR_SNAPSHOT, { value: picked('sv'), odds: picked('so') }));
  const line = (label, fit, own, show, better) => tr([td(label), num(show(fit)), td(show(own), `r num ${fit === own ? '' : better(own, fit) ? 'ok' : 'bad'}`)]);
  const low = (x, y) => x < y;
  const [a, b, o, d] = [T.value.score, mine.tests.value.score, T.odds.score, mine.tests.odds.score];
  const moved = mine.rows.filter((r) => bySlug.get(r.slug).rank !== r.rank).length;
  const top = mine.rows.slice(0, 10).map((r) => {
    const was = bySlug.get(r.slug).rank;
    return tr([td(`${r.rank}. ${esc(r.name)}`), num(M.usd(r.implied_value_usd)), td(was === r.rank ? 'same' : `${was > r.rank ? 'up' : 'down'} from ${was}`, `r num ${was > r.rank ? 'up' : was < r.rank ? 'down' : ''}`)]);
  });
  return '<p class="note">Your terms, switched above, against the fitted ones on the same held-out tests. <button type="button" class="reset" data-fitted>Back to the fitted model</button></p><div class="evidence pair">' +
    `<div class="panel">${table('Your terms against the fitted ones', ['Held-out test', 'Fitted', 'Yours'], [line('Value miss, LOO', a.loo, b.loo, times, low), line('Value miss, walk-fwd', a.wf, b.wf, times, low),
      line('Odds Brier, k-fold', o.brier, d.brier, f3, low), line('Odds Brier, walk-fwd', o.wf, d.wf, f3, low),
      line('P25-P75 hits, walk-fwd', T.honesty[0].wf, mine.tests.honesty[0].wf, pc, (x, y) => Math.abs(x - 0.5) < Math.abs(y - 0.5))])}<p class="legend">Green beats the fitted model, red loses.</p></div>` +
    `<div class="panel">${table(`Your top 10: ${moved} of ${rows.length} ranks move`, ['Protocol', 'Implied', 'Fitted rank'], top)}</div></div>`;
}

function renderView() {
  const view = el('view');
  if (state.tab === 'sandbox') view.innerHTML = sandboxView();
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
    age: v.age_days === null ? 'no listing date on record' : `${age(v.age_days)} listed, all with no token`, chain: `main chain ${r.chains[0]}`,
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
    `<div class="headline">${box(M.usd(v.implied), 'implied value')}${box(`${M.usd(v.p25)}-${M.usd(v.p75)}`, `P25-P75; P10-P90 ${M.usd(v.p10)}-${M.usd(v.p90)}`)}${box(M.usd(P.hourly), 'net per hour')}</div>` +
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
  if ('fitted' in ds) return update({ sv: DEFAULTS.sv, so: DEFAULTS.so });
  if ('reset' in ds) return update(CLEAR);
  if ('verdict' in ds) return update({ verdict: ds.verdict });
  if ('scope' in ds) return update({ scope: ds.scope });
});
el('view').addEventListener('click', (e) => { const row = e.target.closest('tr[data-slug]'); if (row && !e.target.closest('button')) openDrawer(row.dataset.slug); });
el('ledger').addEventListener('change', (e) => {
  const t = e.target;
  const k = t.dataset.sb;
  if (k) update({ tab: 'sandbox', [k]: MD[k === 'sv' ? 'value_terms' : 'odds_terms'].filter((x) => (x === t.value ? t.checked : picked(k).includes(x))).join(',') });
});
el('view').addEventListener('keydown', (e) => {
  const row = e.target.closest('tr[data-slug]');
  if (row && e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDrawer(row.dataset.slug); }
});
el('scrim').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.p) closeDrawer();
});

window.addEventListener('hashchange', () => { state = readHash(); replan(); render(); });

replan();
render();
el('app').setAttribute('aria-busy', 'false');
})();
