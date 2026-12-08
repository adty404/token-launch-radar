/* Launch Radar page. It recomputes the radar in the browser with RadarModel (model.js) from the raw
 * snapshot in data.js, checks every implied value against board.json's (RADAR_BOARD), and renders three
 * views: the ranked board with a detail drawer per protocol, the traded tokens that calibrate the model,
 * and the pre-token protocols it sets aside. All view state lives in the URL hash, so any view can be
 * linked to, reloaded or screenshotted exactly. */
(function () {
  'use strict';
  const M = window.RadarModel;
  const radar = M.buildRadar(window.RADAR_SNAPSHOT);
  const board = window.RADAR_BOARD || {};
  const agree = radar.rows.filter((r) => board[r.slug] === r.implied_value_usd).length;
  const bySlug = new Map(radar.rows.map((r) => [r.slug, r]));
  const topValue = radar.rows[0].implied_value_usd;
  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const pct = (x) => (x === null ? 'n/a' : `${x > 0 ? '+' : ''}${x.toFixed(1)}%`);
  const tone = (x) => (x === null ? '' : x > 0 ? 'up' : x < 0 ? 'down' : '');
  const age = (d) => (d === null ? 'n/a' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`);
  const times = (x) => `${x.toFixed(x < 0.1 ? 3 : 2)}x`;
  const chainList = (cs, n) => (cs.length > n ? `${cs.slice(0, n).join(', ')} +${cs.length - n}` : cs.join(', '));
  const uniq = (xs) => [...new Set(xs)].sort((a, b) => a.localeCompare(b));

  const DEFAULTS = { tab: 'board', q: '', cat: '', chain: '', scope: '', signal: '', min: '0', sort: 'rank', dir: 'asc', p: '' };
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
    age: (r) => (r.value.age_days === null ? -1 : r.value.age_days), multiple: (r) => r.value.multiple, value: (r) => r.implied_value_usd, per1k: (r) => r.value.per_1k,
  };
  function visibleRows() {
    const q = state.q.trim().toLowerCase();
    const min = Number(state.min) || 0;
    const rows = radar.rows.filter((r) =>
      (!q || `${r.name} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q)) &&
      (!state.cat || r.category === state.cat) && (!state.chain || r.chains.includes(state.chain)) &&
      (!state.scope || r.scope === state.scope) && (!state.signal || r.signals.includes(state.signal)) && r.tvl_usd >= min);
    const key = SORTS[state.sort] || SORTS.rank;
    const dir = state.dir === 'desc' ? -1 : 1;
    return rows.sort((a, b) => (key(a) < key(b) ? -dir : key(a) > key(b) ? dir : a.rank - b.rank));
  }

  function renderShell() {
    el('meta').innerHTML =
      `<span>Snapshot <b>${esc(radar.as_of)}</b></span><span>DefiLlama, ${radar.total} protocols over $5M TVL</span><span>Model <b>${esc(radar.model.version)}</b></span>` +
      `<span class="${agree === radar.rows.length ? 'ok' : 'bad'}">Recomputed here: ${agree}/${radar.rows.length} values match board.json</span>`;
    const early = radar.rows.filter((r) => r.scope === 'early').length;
    const watched = radar.rows.length - early;
    el('hero').innerHTML =
      `<div><h1>${radar.rows.length} protocols with no token on record, ranked by what a <em>launch</em> would be worth</h1>` +
      `<p class="formula">Implied value <code>TVL x peer multiple x growth x durability</code>. The multiple is what the market pays for TVL in the same category, measured on the snapshot's ${radar.live.length} traded tokens; growth carries half the 7-day TVL move; durability credits TVL held without a token for up to two years. A model's claim, not a price.</p></div>` +
      `<div class="kpis"><div class="kpi"><b>${watched}/${radar.watchlist}</b><span>watchlist covered</span></div><div class="kpi"><b>${early}</b><span>early finds below $${radar.floor_usd / 1e6}M</span></div>` +
      `<div class="kpi"><b>${radar.live.length}</b><span>traded peers</span></div><div class="kpi"><b>${radar.setAside.length}</b><span>set aside, with why</span></div></div>`;
    const tabs = [['board', 'Pre-token board', radar.rows.length], ['peers', 'Traded tokens', radar.live.length], ['aside', 'Set aside', radar.setAside.length]];
    el('tabs').innerHTML = tabs.map(([id, label, n]) => `<button role="tab" data-tab="${id}" aria-selected="${state.tab === id}">${label}<span>${n}</span></button>`).join('');
    el('tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) update({ tab: b.dataset.tab }); };
  }

  function renderFilters() {
    const f = el('filters');
    f.hidden = state.tab !== 'board';
    if (f.hidden) return;
    const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
    const cats = uniq(radar.rows.map((r) => r.category));
    const chains = uniq(radar.rows.flatMap((r) => r.chains));
    const signals = [['rising', 'Rising 7d (+5% or more)'], ['falling', 'Falling 7d (-10% or more)'], ['new', 'New (under 120 days)'], ['veteran', 'Veteran (2y+ no token)'], ['multichain', 'Multichain (5+ chains)']];
    const mins = [['0', 'Any TVL'], ['10000000', '$10M+'], ['25000000', '$25M+'], ['50000000', '$50M+'], ['100000000', '$100M+'], ['500000000', '$500M+']];
    const scopes = [['', 'All'], ['watchlist', 'Watchlist'], ['early', 'Early finds']];
    f.innerHTML =
      `<label>Search<input id="q" type="search" placeholder="Name, category or chain" value="${esc(state.q)}"></label>` +
      `<label>Category<select id="cat">${opt('', 'All categories', state.cat)}${cats.map((c) => opt(c, c, state.cat)).join('')}</select></label>` +
      `<label>Chain<select id="chain">${opt('', 'All chains', state.chain)}${chains.map((c) => opt(c, c, state.chain)).join('')}</select></label>` +
      `<label>Signal<select id="signal">${opt('', 'Any signal', state.signal)}${signals.map(([v, l]) => opt(v, l, state.signal)).join('')}</select></label>` +
      `<label>TVL<select id="min">${mins.map(([v, l]) => opt(v, l, state.min)).join('')}</select></label>` +
      `<div class="seg" role="group" aria-label="Scope">${scopes.map(([v, l]) => `<button type="button" data-scope="${v}" aria-pressed="${state.scope === v}">${l}</button>`).join('')}</div>` +
      `<span class="count" id="count"></span>`;
    el('q').oninput = (e) => { state.q = e.target.value; writeHash(); renderView(); };
    for (const id of ['cat', 'chain', 'signal', 'min']) el(id).onchange = (e) => update({ [id]: e.target.value });
    f.querySelector('.seg').onclick = (e) => { const b = e.target.closest('button'); if (b) update({ scope: b.dataset.scope }); };
  }

  function sortHead(key, label, right) {
    const active = state.sort === key;
    const aria = active ? ` aria-sort="${state.dir === 'desc' ? 'descending' : 'ascending'}"` : '';
    return `<th class="${right ? 'r' : ''}"${aria}><button type="button" data-sort="${key}">${label}</button></th>`;
  }

  function boardTable(rows) {
    if (!rows.length) return `<div class="empty">No protocol matches these filters. <button type="button" class="reset" data-reset>Clear filters</button></div>`;
    const head = `<tr>${sortHead('rank', 'Rank')}${sortHead('name', 'Protocol')}<th>Scope</th>${sortHead('tvl', 'TVL', 1)}${sortHead('change', '7d', 1)}${sortHead('age', 'No token for', 1)}` +
      `${sortHead('multiple', 'Peer multiple', 1)}${sortHead('value', 'Implied value', 1)}${sortHead('per1k', 'Per $1K farmed', 1)}<th>Farm on</th></tr>`;
    const body = rows.map((r) => {
      const w = Math.max(2, Math.round((Math.log10(r.implied_value_usd) - 5) / (Math.log10(topValue) - 5) * 96));
      return `<tr tabindex="0" data-slug="${esc(r.slug)}"><td class="rank num">${r.rank}</td>` +
        `<td><div class="pname">${esc(r.name)}</div><div class="psub">${esc(r.category)} on ${esc(chainList(r.chains, 2))}</div></td>` +
        `<td><span class="chip ${r.scope}">${r.scope === 'watchlist' ? 'Watchlist' : 'Early'}</span></td>` +
        `<td class="r num">${M.usd(r.tvl_usd)}</td><td class="r num ${tone(r.change_7d)}">${pct(r.change_7d)}</td><td class="r num">${age(r.value.age_days)}</td>` +
        `<td class="r num">${times(r.value.multiple)}</td>` +
        `<td class="r"><div class="bar"><s><i style="width:${Math.min(100, w)}%"></i></s><span class="num">${M.usd(r.implied_value_usd)}</span></div><div class="range num">${M.usd(r.value.low)} to ${M.usd(r.value.high)}</div></td>` +
        `<td class="r num">${M.usd(r.value.per_1k)}</td><td><div>${esc(r.plan.chain)}</div><div class="psub">${esc(r.plan.label)}, ${M.usd(r.plan.capital)}</div></td></tr>`;
    }).join('');
    return `<div class="table-wrap"><table aria-label="Pre-token board"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  }

  function peersView() {
    const cards = Object.entries(radar.peers.sectors).filter(([, s]) => s.n > 0).map(([name, s]) =>
      `<div class="card"><b>${times(s.multiple)}</b><p>${esc(name)}: ${s.n} traded tokens, geometric mean of mcap / TVL shrunk toward all ${radar.peers.global.n} (${times(radar.peers.global.multiple)})</p></div>`).join('');
    const rows = radar.live.map((p) => `<tr><td><div class="pname">${esc(p.name)}</div><div class="psub">${esc(p.symbol || '')}</div></td><td>${esc(p.category)}</td><td>${esc(p.sector)}</td>` +
      `<td class="r num">${M.usd(p.tvl_usd)}</td><td class="r num">${M.usd(p.mcap_usd)}</td><td class="r num">${times(p.ratio)}</td></tr>`).join('');
    return `<p class="note">The board's multiples come from these protocols: every one in the snapshot whose token trades. Each ratio is clamped to 0.01x to 10x before averaging, so one outlier cannot carry a category. ${radar.recorded} more record a token with no market cap and are neither ranked nor used as peers.</p>` +
      `<div class="cards">${cards}</div><div class="table-wrap"><table class="plain" aria-label="Traded tokens"><thead><tr><th>Protocol</th><th>Category</th><th>Sector</th><th class="r">TVL</th><th class="r">Market cap</th><th class="r">Mcap / TVL</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function asideView() {
    const rows = radar.setAside.map((p) => `<tr><td class="pname">${esc(p.name)}</td><td>${esc(p.category || 'none')}</td><td class="r num">${M.usd(p.tvl_usd)}</td><td class="psub" style="white-space:normal;max-width:none">${esc(p.reason)}</td></tr>`).join('');
    return `<p class="note">These record no token either, but the board leaves them out: each fails a test of the watchlist's own rule, or shares a name with a protocol whose token is on record. The reason is the model's, applied the same way to every row.</p>` +
      `<div class="table-wrap"><table class="plain" aria-label="Set aside"><thead><tr><th>Protocol</th><th>Category</th><th class="r">TVL</th><th>Why it is set aside</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function renderView() {
    const view = el('view');
    if (state.tab === 'peers') view.innerHTML = peersView();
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
    const cat = radar.peers.categories[r.category];
    const sector = radar.peers.sectors[v.sector];
    const peerRows = r.peers.map((p) => `<tr><td>${esc(p.name)} <span class="psub">${esc(p.symbol || '')}</span></td><td>${esc(p.category)}</td><td class="r num">${M.usd(p.tvl_usd)}</td><td class="r num">${M.usd(p.mcap_usd)}</td><td class="r num">${times(p.ratio)}</td></tr>`).join('');
    const steps = r.plan.steps.map((s) => `<li><p>${esc(s.text)} <span class="tag cost">${esc(s.cost)}</span><span class="tag">${esc(s.time)}</span></p></li>`).join('');
    d.innerHTML =
      `<header><div><p class="eyebrow">Rank ${r.rank} of ${radar.rows.length} &middot; ${r.scope === 'watchlist' ? 'on the watchlist' : 'early find, below the floor'}</p>` +
      `<h2 id="d-title">${esc(r.name)} <span class="chip ${r.scope}">${r.scope === 'watchlist' ? 'Watchlist' : 'Early'}</span> ${r.signals.map((s) => `<span class="chip sig">${s}</span>`).join(' ')}</h2>` +
      `<p class="psub wide">${esc(r.category)} &middot; ${esc(v.sector)} sector &middot; ${esc(chainList(r.chains, 6))}${r.listed_at ? ` &middot; tracked since ${esc(r.listed_at)}` : ''}${r.family ? ` &middot; name family: ${esc(r.family)}` : ''}</p></div>` +
      `<button type="button" class="close" data-close>Close</button></header><div class="detail"><section>` +
      `<div class="headline"><div><b>${M.usd(v.implied)}</b><span>implied value</span></div><div><b>${M.usd(v.low)}-${M.usd(v.high)}</b><span>peers' middle half</span></div><div><b>${M.usd(v.per_1k)}</b><span>per $1K farmed ${radar.model.hold_days} days</span></div></div>` +
      `<h3>How the value is built</h3><table class="build"><tbody>` +
      `<tr><td>TVL</td><td class="why">DefiLlama, ${esc(radar.as_of)}</td><td class="num">${M.usd(r.tvl_usd)}</td></tr>` +
      `<tr><td>x peer multiple</td><td class="why">${esc(r.category)}: ${cat.n} traded peer${cat.n === 1 ? '' : 's'}${cat.raw ? ` at ${times(cat.raw)}` : ''}, shrunk toward ${esc(v.sector)} (${sector.n} peers, ${times(sector.multiple)}) by n/(n+${radar.model.shrink})</td><td class="num">${times(v.multiple)}</td></tr>` +
      `<tr><td>x growth</td><td class="why">7-day TVL ${pct(r.change_7d)}${r.change_7d !== null && r.change_7d !== v.growth_pct ? `, clamped to ${pct(v.growth_pct)}` : ''}, half carried: (1 ${v.growth_pct < 0 ? '-' : '+'} ${Math.abs(v.growth_pct / 100).toFixed(3)})^0.5</td><td class="num">${v.growth.toFixed(3)}</td></tr>` +
      `<tr><td>x durability</td><td class="why">${v.age_days === null ? `start date unknown, taken as ${radar.model.unknown_age_days} days` : `${v.age_days} days with no token`}, full weight at ${radar.model.durability_days}</td><td class="num">${v.durability.toFixed(3)}</td></tr>` +
      `<tr class="total"><td>= implied value</td><td class="why">board.json carries ${M.usd(board[r.slug] || 0)}${board[r.slug] === v.implied ? ', the same figure' : ', which differs'}</td><td class="num">${M.usd(v.implied)}</td></tr></tbody></table>` +
      `<h3>Nearest traded peers</h3><div class="table-wrap"><table class="peers"><thead><tr><th>Token</th><th>Category</th><th class="r">TVL</th><th class="r">Mcap</th><th class="r">Ratio</th></tr></thead><tbody>${peerRows}</tbody></table></div></section>` +
      `<section><h3 class="first">Farm plan: ${esc(r.plan.label.toLowerCase())} on ${esc(r.plan.chain)}</h3>` +
      `<div class="totals"><div><b>${M.usd(r.plan.capital)}</b><span>capital, ${esc(r.plan.asset)}</span></div><div><b>${M.usd(r.plan.cost)}</b><span>all-in fees, ${r.plan.weeks} weeks</span></div><div><b>${M.usd(r.plan.payoff)}</b><span>model payoff; even at ${M.usd(r.plan.breakeven)}</span></div></div>` +
      `<ol class="plan">${steps}</ol><p class="legend"><span class="tag cost">cost</span><span class="tag">time</span> per step; gas is estimated per chain.</p></section></div>`;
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
    if (e.target.closest('[data-reset]')) return update({ q: '', cat: '', chain: '', scope: '', signal: '', min: '0' });
    const row = e.target.closest('tr[data-slug]');
    if (row) openDrawer(row.dataset.slug);
  });
  el('filters').addEventListener('click', (e) => { if (e.target.closest('[data-reset]')) update({ q: '', cat: '', chain: '', scope: '', signal: '', min: '0' }); });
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
