// Sanfour: screens and storage.
import {
  SAR, OZ_GRAMS, BUCKETS, bucketName, uid, iso, addDays, fromIso, parseNum, isMarked, priceKey, sortEntries,
  calcAll, calcHolding, checkLog, splitDeposit, depositedIn, addPoint, drawdown, dueBrief, latestLastSaturday, monthAfter, assetFlags,
} from './core.js';
import { NETWORKS, SECTORS, loadSector, refreshPrices, searchStocks, searchCoins, lookupToken, loadNews, checkKeys, quoteStock, quoteCoins, coinInfo, stockInfo, tokenInfo } from './data.js';
import { MODELS, KINDS, writeBrief, ideaResult, writeAbout, factsText } from './briefs.js';

/* ================= storage ================= */
const STORE = 'sanfour';
const blank = () => ({
  v: 1, sample: false, holdings: [], entries: [], watch: [], prices: {}, pricedAt: 0, history: [], briefs: [], ideas: [], spend: {}, tries: {}, about: {}, emergency: false,
  settings: {
    finnhub: '', coingecko: '', claude: '', briefStart: '', currency: 'USD', monthly: 500, goldDiscount: 5, moonCap: 5, targetsSet: false,
    targets: { index: 40, core: 15, moon: 15, gold: 10, agent: 20 },
    auto: { daily: true, weekly: true, monthly: true },
    models: { daily: KINDS.daily.model, weekly: KINDS.weekly.model, monthly: KINDS.monthly.model },
  },
});
function shape(raw) {
  const b = blank(), s = raw.settings || {};
  const out = { ...b, ...raw, settings: { ...b.settings, ...s, targets: { ...b.settings.targets, ...s.targets }, auto: { ...b.settings.auto, ...s.auto }, models: { ...b.settings.models, ...s.models } } };
  for (const k of ['holdings', 'entries', 'watch', 'history', 'briefs', 'ideas']) if (!Array.isArray(out[k])) out[k] = [];
  if (!out.about || typeof out.about !== 'object' || Array.isArray(out.about)) out.about = {};
  return out;
}
let S = blank();
let loadError = false;
try {
  const raw = localStorage.getItem(STORE);
  if (raw) S = shape(JSON.parse(raw));
} catch { loadError = true; }
function save() {
  if (loadError) return false; // never overwrite data that could not be read
  try { localStorage.setItem(STORE, JSON.stringify(S)); return true; }
  catch { toast('This phone is out of space for Sanfour. Export a backup in Settings.'); return false; }
}

/* ================= small helpers ================= */
const $ = (q, el = document) => el.querySelector(q);
const h = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cur = () => S.settings.currency;
const rate = () => (cur() === 'SAR' ? SAR : 1);
function money(usd, o = {}) {
  const n = usd * rate(), a = Math.abs(n);
  const d = o.d ?? (a >= 1000 || a === 0 ? 0 : 2);
  const s = a.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const sign = n < 0 && Number(a.toFixed(d)) > 0 ? '−' : o.sign && Number(a.toFixed(d)) > 0 ? '+' : '';
  return sign + (cur() === 'SAR' ? `SAR ${s}` : `$${s}`);
}
function price(usd) {
  const n = usd * rate();
  const d = n >= 1000 ? 0 : n >= 1 ? 2 : Math.min(12, 3 - Math.floor(Math.log10(n || 1)));
  return (cur() === 'SAR' ? 'SAR ' : '$') + n.toLocaleString('en-US', { minimumFractionDigits: Math.min(2, d), maximumFractionDigits: d });
}
const pct = (n, sign = true) => `${n < -0.04 ? '−' : sign && n > 0.04 ? '+' : ''}${Math.abs(n).toFixed(1)}%`;
const tone = (n) => (n > 0.004 ? 'up' : n < -0.004 ? 'down' : 'soft');
const qtyText = (n) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 2 : 8 });
const dateText = (d, o = { day: 'numeric', month: 'short', year: 'numeric' }) => fromIso(d).toLocaleDateString('en-GB', o);
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 6e4);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 2880 ? 'yesterday' : `${Math.round(m / 1440)} days ago`;
};
let toastTimer;
function toast(t) {
  const el = $('#toast'); el.textContent = t; el.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 3600);
}
const I = {
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6"/>',
  gear: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  portfolio: '<path d="M4 20V9M10 20V4M16 20v-8M21 20H3"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  advice: '<path d="M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3M12 5v14"/>',
  feed: '<path d="M5 5h14M5 10h14M5 15h9M5 20h6"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;

/* ================= what's on screen ================= */
const ui = { tab: 'portfolio', feed: 'today', range: '6M', f: null, sheet: null, refreshing: false, writing: null, news: null, newsBusy: false, errors: [], older: {}, about: null, aboutBusy: {}, newsTab: null, cryptoTab: 'market', sector: 'markets', sectors: {}, sectorBusy: false };
const TABS = [['portfolio', 'Portfolio'], ['add', 'Add'], ['advice', 'Advice'], ['feed', 'Feed']];

function render(keepScroll = true) {
  const y = scrollY;
  const body = { portfolio: viewPortfolio, add: viewAdd, advice: viewAdvice, feed: viewFeed }[ui.tab]();
  const title = TABS.find((t) => t[0] === ui.tab)[1];
  $('#app').innerHTML = `
    <header class="top"><h1 tabindex="-1">${ui.tab === 'portfolio' ? 'Sanfour' : title}</h1>
      <div class="icons">
        <button class="icon ${ui.refreshing ? 'busy' : ''}" data-act="refresh" aria-label="Refresh prices">${svg('refresh')}</button>
        <button class="icon" data-act="settings" aria-label="Settings">${svg('gear')}</button>
      </div></header>
    ${loadError ? '<div class="note">Your saved data could not be read, so nothing will be changed. Restore a backup in Settings.</div>' : ''}
    ${S.sample ? '<div class="note">This is sample data with made-up prices. <button data-act="clearSample">Clear it and start mine</button></div>' : ''}
    <main>${body}</main>
    <nav class="tabs" aria-label="Main"><div>${TABS.map(([k, n]) => `<button data-act="tab" data-v="${k}" ${ui.tab === k ? 'aria-current="page"' : ''}>${svg(k)}${n}</button>`).join('')}</div></nav>`;
  if (ui.tab === 'portfolio') drawChart();
  scrollTo(0, keepScroll ? y : 0);
  const sc = $('.chips.scroll'), on = $('.chips.scroll [aria-pressed=true]');
  if (sc && on) sc.scrollLeft = on.offsetLeft - sc.clientWidth / 2 + on.offsetWidth / 2;
}

/* ================= portfolio ================= */
function viewPortfolio() {
  if (!S.entries.length)
    return `<section class="sec"><div class="panel pad">
      <h2>Nothing logged yet</h2>
      <p style="margin-top:8px">Log your first purchase and Sanfour will track its value, your split and what to buy next.</p>
      <button class="btn" data-act="tab" data-v="add">Log a purchase</button>
      <button class="btn quiet" data-act="sample" style="margin-top:10px">Try it with sample data</button>
    </div></section>`;
  const c = calcAll(S);
  const stale = S.pricedAt ? `Prices from ${ago(S.pricedAt)}` : 'No prices yet';
  const big = money(c.total.value);
  return `
    <section class="total" aria-label="Total value">
      <div class="big ${big.length > 10 ? 'long' : ''}">${big}</div>
      <div class="facts num">
        <span><span class="${tone(c.total.gain)}">${money(c.total.gain, { sign: true })} (${pct(c.total.pct)})</span> overall</span>
        <span><span class="${tone(c.total.move)}">${money(c.total.move, { sign: true })}</span> past day</span>
      </div>
      <p class="small soft" style="margin-top:4px">${S.sample ? 'Sample prices' : stale}</p>
    </section>
    ${ui.errors.length && !S.sample ? `<div class="note">${ui.errors.map(h).join('<br>')}</div>` : ''}
    ${allocation(c)}
    <section class="sec"><h2>Holdings</h2><div class="panel">${c.buckets.map(bucketRows).join('')}</div>
      ${c.goldValue > 0 ? `<p class="hint">Selling the gold to a dealer would bring about ${money(c.goldSellBack)}, after a ${S.settings.goldDiscount}% discount.</p>` : ''}
    </section>
    <section class="sec"><h2>Value over time</h2><div class="panel pad" id="chartbox"></div></section>`;
}

/* The split drawn like a dimensioned plan: real shares as blocks, targets as the dimension line beneath. */
function allocation(c) {
  const W = 354, H = 34, total = c.total.value;
  if (total <= 0) return '';
  let x = 0;
  const live = c.buckets.filter((b) => b.value > 0);
  const gaps = 2 * (live.length - 1);
  const blocks = live.map((b) => {
    const w = Math.max(2, (b.value / total) * (W - gaps));
    const t = `${Math.round(b.share)}%`;
    const s = `<rect x="${x.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="${H}" rx="4" fill="var(--${b.id})"/>${w > 34 ? `<text class="in" x="${(x + 8).toFixed(1)}" y="22" style="fill:var(--in-${b.id})">${t}</text>` : ''}`;
    x += w + 2;
    return s;
  }).join('');
  const sumT = c.buckets.reduce((s, b) => s + b.target, 0) || 1;
  const y = H + 18;
  let acc = 0;
  const tick = (px) => `<path class="tick" d="M${(px - 4).toFixed(1)} ${y + 4}l8-8"/>`;
  let ticks = tick(0), exts = '', labels = '';
  for (const b of c.buckets) {
    if (!b.target) continue;
    const from = (acc / sumT) * W; acc += b.target;
    const to = (acc / sumT) * W;
    if (to - from > 26) labels += `<text x="${((from + to) / 2).toFixed(1)}" y="${y + 19}" text-anchor="middle">${b.target}%</text>`;
    if (acc < sumT) exts += `<path class="ext" d="M${to.toFixed(1)} ${H - 7}V${y}"/>`;
    ticks += tick(to);
  }
  const say = c.buckets.map((b) => `${b.name} ${Math.round(b.share)}%, target ${b.target}%`).join('; ');
  return `<section class="alloc"><svg viewBox="0 0 ${W} ${y + 24}" role="img" aria-label="Your split. ${h(say)}">
    ${blocks}${exts}<path class="dim" d="M0 ${y}H${W}"/>${ticks}${labels}</svg>
    <p>Blocks are your split today. The marks below are your targets.</p></section>`;
}

function bucketRows(b) {
  const rows = b.rows.filter((r) => r.count);
  const solo = (b.id === 'gold' || b.id === 'agent') && rows.length === 1 ? rows[0] : null; // one holding only, so one row
  const tag = solo ? 'button' : 'div';
  return `<div class="bucket" style="--c:var(--${b.id})">
    <${tag} class="row" ${solo ? `data-act="holding" data-v="${solo.h.id}"` : ''}><b>${b.name}</b><b class="r num">${money(b.value)}</b>
      <span class="small soft" style="padding-left:20px">${Math.round(b.share)}% of total, target ${b.target}%</span>
      <span class="r small num ${tone(b.gain)}">${b.ins ? `${money(b.gain, { sign: true })} (${pct(b.pct)})` : ''}</span>${solo ? `<span class="small soft num" style="padding-left:20px;grid-column:1/-1">${holdingNote(solo)}</span>` : ''}</${tag}>
    ${solo ? '' : rows.map((r) => `<button class="row holding" data-act="holding" data-v="${r.h.id}">
      <span>${h(r.h.name)}</span><span class="r num">${money(r.value)}</span>
      <span class="small soft num">${holdingNote(r)}</span>
      <span class="r small num ${tone(r.gain)}">${money(r.gain, { sign: true })} (${pct(r.pct)})</span></button>`).join('') || '<p class="empty">Nothing here yet</p>'}
  </div>`;
}
function holdingNote(r) {
  if (isMarked(r.h)) return r.markDate ? `Updated ${dateText(r.markDate, { day: 'numeric', month: 'short' })}` : 'Shown at what you put in';
  if (r.qty === 0) return 'Sold';
  const q = r.h.kind === 'gold' ? `${qtyText(Math.round(r.qty * OZ_GRAMS * 100) / 100)} g` : `${qtyText(r.qty)} ${h(r.h.symbol)}`;
  return r.atCost ? `${q}, no price yet, shown at cost` : r.h.kind === 'gold' ? `${q} at ${price(r.price / OZ_GRAMS)} a gram` : `${q} at ${price(r.price)}`;
}

/* ---------- chart ---------- */
function drawChart() {
  const box = $('#chartbox');
  if (!box) return;
  const days = { '1M': 31, '6M': 183, '1Y': 366, All: 1e5 }[ui.range];
  const from = addDays(iso(), -days);
  const pts = S.history.filter((p) => p.d >= from);
  if (pts.length < 2) {
    box.innerHTML = `<p class="soft">${S.history.length >= 2 ? 'Not enough days in this range yet.' : 'Sanfour saves one point on each day you open it. The line starts after two days.'}</p>${S.history.length >= 2 ? ranges() : ''}`;
    return;
  }
  const W = Math.max(240, box.clientWidth - 32), H = 190, T = 10, B = 24, R = 50;
  const t = (p) => fromIso(p.d).getTime();
  const x0 = t(pts[0]), x1 = t(pts.at(-1));
  const vals = pts.flatMap((p) => [p.v, p.n]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const raw = Math.max(hi - lo, hi * 0.02, 1) / 3, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) * mag;
  lo = Math.max(0, Math.floor(lo / step) * step); hi = Math.ceil(hi / step) * step; if (hi === lo) hi = lo + step;
  const X = (p) => ((t(p) - x0) / (x1 - x0 || 1)) * (W - R), Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p).toFixed(1)} ${Y(p[k]).toFixed(1)}`).join('');
  let grid = '';
  for (let v = lo; v <= hi + step / 2; v += step) grid += `<path class="g" d="M0 ${Y(v).toFixed(1)}H${W - R}"/><text x="${W}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${short(v)}</text>`;
  const lab = (p) => dateText(p.d, x1 - x0 > 300 * 864e5 ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });
  box.innerHTML = `<div class="legend"><span><i></i>Value</span><span><i class="n"></i>Money put in</span></div>
    <div class="chart"><svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Portfolio value from ${lab(pts[0])} to ${lab(pts.at(-1))}: ${money(pts[0].v)} to ${money(pts.at(-1).v)}">
      ${grid}<path class="a" d="${path('v')}L${X(pts.at(-1)).toFixed(1)} ${H - B}L0 ${H - B}Z"/><path class="n" d="${path('n')}"/><path class="v" d="${path('v')}"/>
      <text x="0" y="${H - 5}">${lab(pts[0])}</text><text x="${W - R}" y="${H - 5}" text-anchor="end">${lab(pts.at(-1))}</text>
      <g class="hair" hidden><path class="g" style="stroke:var(--soft)"/><circle r="4.5" fill="var(--index)" stroke="var(--sheet)" stroke-width="2"/></g></svg>
      <div class="tip num" hidden></div></div>${ranges()}
    <details><summary>Show as a table</summary><table class="num"><tr><th>Day</th><th>Value</th><th>Put in</th></tr>${[...pts].reverse().slice(0, 60).map((p) => `<tr><td>${dateText(p.d)}</td><td>${money(p.v)}</td><td>${money(p.n)}</td></tr>`).join('')}</table></details>`;
  const ch = $('.chart', box), tip = $('.tip', box), hair = $('.hair', box);
  const show = (e) => {
    const px = ((e.clientX - ch.getBoundingClientRect().left) / ch.clientWidth) * W;
    const p = pts.reduce((a, b) => (Math.abs(X(b) - px) < Math.abs(X(a) - px) ? b : a));
    hair.removeAttribute('hidden');
    $('path', hair).setAttribute('d', `M${X(p)} ${T}V${H - B}`);
    $('circle', hair).setAttribute('cx', X(p)); $('circle', hair).setAttribute('cy', Y(p.v));
    tip.hidden = false;
    tip.innerHTML = `${dateText(p.d)}<br>Value ${money(p.v)}<br>Put in ${money(p.n)}`;
    tip.style.left = Math.min(Math.max(0, X(p) - tip.offsetWidth / 2), ch.clientWidth - tip.offsetWidth) + 'px';
  };
  const hide = () => { hair.setAttribute('hidden', ''); tip.hidden = true; };
  ch.onpointerdown = show; ch.onpointermove = show; ch.onpointerleave = hide; ch.onpointercancel = hide;
}
const short = (usd) => { const n = usd * rate(); return n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : Math.round(n).toLocaleString('en-US'); };
const ranges = () => `<div class="ranges">${['1M', '6M', '1Y', 'All'].map((r) => `<button class="chip" data-act="range" data-v="${r}" aria-pressed="${ui.range === r}">${r}</button>`).join('')}</div>`;

/* ================= add ================= */
const newForm = (bucket = 'index', over = {}) => ({ bucket, hid: '', action: 'in', kind: bucket === 'moon' ? 'coin' : 'stock', pick: null, q: '', hits: null, busy: false, byAddress: false, network: 'eth', address: '', name: '', qty: '', total: '', date: iso(), unit: 'g', karat: '24', err: '', editId: '', ...over });

function formHolding(f) {
  if (f.hid) return S.holdings.find((x) => x.id === f.hid);
  if (f.bucket === 'gold') return S.holdings.find((x) => x.bucket === 'gold') || { bucket: 'gold', kind: 'gold', name: 'Gold', symbol: 'XAU' };
  if (f.bucket === 'agent') return S.holdings.find((x) => x.bucket === 'agent') || { bucket: 'agent', kind: 'agent', name: 'Trading agent', symbol: '' };
  if (f.kind === 'private' && f.bucket === 'moon') return f.name.trim() ? { bucket: 'moon', kind: 'private', name: f.name.trim(), symbol: '' } : null;
  return f.pick ? { ...f.pick, bucket: f.bucket } : null;
}
const formMarked = (f) => { const x = f.hid ? S.holdings.find((y) => y.id === f.hid) : null; return x ? isMarked(x) : f.bucket === 'agent' || (f.bucket === 'moon' && f.kind === 'private'); };

function viewAdd() {
  const f = ui.f || (ui.f = newForm());
  return `<section class="sec"><div class="panel pad">${formHTML(f)}</div></section>${logHTML()}`;
}
function formHTML(f) {
  const editing = !!f.editId;
  const marked = formMarked(f);
  const held = S.holdings.filter((x) => x.bucket === f.bucket && S.entries.some((e) => e.hid === x.id));
  const acts = f.bucket === 'agent' ? [['in', 'Deposit'], ['out', 'Withdrawal'], ['mark', 'Update balance']]
    : marked ? [['in', 'Buy'], ['out', 'Sell'], ['mark', 'Update value']] : [['in', 'Buy'], ['out', 'Sell']];
  const showActs = f.bucket === 'agent' || f.hid || f.bucket === 'gold' || (f.bucket === 'core' && f.pick);
  const c = cur();
  const labelTotal = f.action === 'mark' ? (f.bucket === 'agent' ? `Balance now (${c})` : `What it's worth now (${c})`)
    : marked ? `Amount (${c})` : f.action === 'in' ? `Paid, with fees (${c})` : `Got, after fees (${c})`;
  let who = '';
  if (!editing) {
    if (f.bucket === 'core') who = `<div class="lab">Which coin?</div><div class="chips">${[['bitcoin', 'Bitcoin', 'BTC'], ['ethereum', 'Ether', 'ETH']].map(([id, n, s]) => `<button class="chip" data-act="pickCore" data-id="${id}" data-n="${n}" data-s="${s}" aria-pressed="${f.pick?.cgId === id}">${n}</button>`).join('')}</div>`;
    if (f.bucket === 'index' || f.bucket === 'moon') {
      if (held.length) who += `<label for="hid">Holding</label><select id="hid" data-f="hid" data-re>
        <option value="">Something new</option>${held.map((x) => `<option value="${x.id}" ${f.hid === x.id ? 'selected' : ''}>${h(x.name)}${x.symbol ? ` (${h(x.symbol)})` : ''}</option>`).join('')}</select>`;
      if (!f.hid) who += newPick(f);
    }
  }
  return `
    ${editing ? '' : `<div class="chips" role="group" aria-label="Bucket">${BUCKETS.map((b) => `<button class="chip key" style="--c:var(--${b.id})" data-act="bucket" data-v="${b.id}" aria-pressed="${f.bucket === b.id}">${b.short}</button>`).join('')}</div>`}
    ${who}
    ${showActs ? `<div class="lab">What happened?</div><div class="chips">${acts.map(([k, n]) => `<button class="chip" data-act="action" data-v="${k}" aria-pressed="${f.action === k}">${n}</button>`).join('')}</div>` : ''}
    ${marked ? '' : f.bucket === 'gold' ? `
      <div class="two"><div><label for="qty">Weight</label><input id="qty" data-f="qty" inputmode="decimal" autocomplete="off" value="${h(f.qty)}"></div>
      <div><label for="unit">Unit</label><select id="unit" data-f="unit"><option value="g" ${f.unit === 'g' ? 'selected' : ''}>Grams</option><option value="oz" ${f.unit === 'oz' ? 'selected' : ''}>Troy ounces</option></select></div></div>
      <label for="karat">Purity</label><select id="karat" data-f="karat">${[['24', '24 karat (bars)'], ['22', '22 karat'], ['21', '21 karat'], ['18', '18 karat']].map(([k, n]) => `<option value="${k}" ${f.karat === k ? 'selected' : ''}>${n}</option>`).join('')}</select>`
      : `<label for="qty">Quantity</label><input id="qty" data-f="qty" inputmode="decimal" autocomplete="off" placeholder="Shares or coins" value="${h(f.qty)}">`}
    <div class="two"><div><label for="total">${labelTotal}</label><input id="total" data-f="total" inputmode="decimal" autocomplete="off" value="${h(f.total)}"></div>
    <div style="align-self:end"><label for="date">Date</label><input id="date" type="date" data-f="date" max="${iso()}" value="${h(f.date)}"></div></div>
    <p class="hint num" id="each">${eachText(f)}</p>
    ${f.err ? `<p class="err" role="alert">${h(f.err)}</p>` : ''}
    <button class="btn" data-act="saveEntry">${editing ? 'Save changes' : f.action === 'mark' ? (f.bucket === 'agent' ? 'Save balance' : 'Save value') : f.bucket === 'agent' ? (f.action === 'in' ? 'Log deposit' : 'Log withdrawal') : f.action === 'in' ? 'Log buy' : 'Log sell'}</button>`;
}
function newPick(f) {
  let out = '';
  if (f.bucket === 'moon') out += `<div class="lab">What kind?</div><div class="chips">${[['coin', 'Crypto'], ['stock', 'Stock'], ['private', 'Private stake']].map(([k, n]) => `<button class="chip" data-act="kind" data-v="${k}" aria-pressed="${f.kind === k}">${n}</button>`).join('')}</div>`;
  if (f.kind === 'private' && f.bucket === 'moon') return out + `<label for="name">Company or project</label><input id="name" data-f="name" autocomplete="off" value="${h(f.name)}">`;
  if (f.pick) return out + `<div class="lab">${f.bucket === 'index' ? 'Fund' : f.kind === 'coin' ? 'Coin' : 'Stock'}</div><div class="picked"><span><b>${h(f.pick.name)}</b> <span class="soft">${h(f.pick.symbol)}${f.pick.rank ? `, rank ${f.pick.rank}` : ''}</span></span><button class="link" data-act="unpick">Change</button></div>`;
  if (f.byAddress) return out + `
    <label for="network">Network</label><select id="network" data-f="network">${NETWORKS.map(([k, n]) => `<option value="${k}" ${f.network === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <label for="address">Contract address</label><input id="address" data-f="address" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off" value="${h(f.address)}">
    <p class="hint">Copy it from the project's official site. Fake copies of new coins are common.</p>
    <button class="btn quiet" data-act="findToken" ${f.busy ? 'disabled' : ''}>${f.busy ? 'Looking' : 'Find token'}</button>
    <button class="link" data-act="byAddress" data-v="">Search by name instead</button>`;
  const what = f.kind === 'coin' ? 'coin' : f.bucket === 'index' ? 'fund' : 'stock';
  return out + `<label for="q">Search for a ${what}</label>
    <input id="q" data-f="q" type="search" enterkeyhint="search" autocapitalize="off" autocorrect="off" autocomplete="off" placeholder="Name or ticker" value="${h(f.q)}">
    <button class="btn quiet" data-act="search" style="margin-top:10px" ${f.busy ? 'disabled' : ''}>${f.busy ? 'Searching' : 'Search'}</button>
    ${f.hits ? (f.hits.length ? `<div class="hits">${f.hits.map((x, i) => `<button data-act="pick" data-v="${i}"><span>${h(x.name)}</span><span class="soft">${h(x.symbol)}${x.kind === 'coin' ? (x.rank ? `, rank ${x.rank}` : ', unranked') : ''}</span></button>`).join('')}</div>` : `<p class="hint">No match. Check the spelling or try the ticker.</p>`) : ''}
    ${f.kind === 'coin' ? `<p class="hint">Many coins share a ticker. Pick the one with the right name and rank.</p><button class="link" data-act="byAddress" data-v="1">Not on CoinGecko? Use its contract address</button>`
      : S.settings.finnhub || S.sample ? '' : `<p class="hint">Search needs a Finnhub key. Without one, type the US ticker and use it as it is.</p><button class="link" data-act="typedTicker">Use this ticker</button>`}`;
}
function fineQty(f) {
  const q = parseNum(f.qty);
  if (f.bucket !== 'gold') return q;
  return (f.unit === 'g' ? q / OZ_GRAMS : q) * (Number(f.karat) / 24);
}
function eachText(f) {
  const t = parseNum(f.total), q = fineQty(f);
  if (formMarked(f) || !(t > 0) || !(q > 0)) return '';
  if (f.bucket === 'gold') {
    const perG = t / rate() / (q * OZ_GRAMS), spot = S.prices['c:pax-gold']?.p;
    const prem = spot ? (perG / (spot / OZ_GRAMS) - 1) * 100 : null;
    return `${price(perG)} per gram of pure gold${prem != null && Math.abs(prem) < 60 ? `, ${Math.abs(prem).toFixed(1)}% ${prem >= 0 ? 'above' : 'below'} spot now` : ''}`;
  }
  return `${price(t / rate() / q)} each`;
}

function submitForm() {
  const f = ui.f;
  const marked = formMarked(f);
  const fail = (m) => { f.err = m; redrawForm(); };
  f.err = '';
  const old = f.editId ? S.entries.find((e) => e.id === f.editId) : null;
  let hold = old ? S.holdings.find((x) => x.id === old.hid) : formHolding(f);
  if (!hold) return fail(f.bucket === 'core' ? 'Choose Bitcoin or Ether.' : f.kind === 'private' ? 'Enter the company or project name.' : 'Search and pick what you bought first.');
  const total = parseNum(f.total), qty = marked ? null : fineQty(f);
  if (!marked && !(qty > 0)) return fail(f.bucket === 'gold' ? 'Enter the weight as a number above zero.' : 'Enter the quantity as a number above zero.');
  if (f.action === 'mark' ? !(total >= 0) : !(total > 0)) return fail('Enter the amount as a number above zero.');
  if (!/^\d{4}-\d\d-\d\d$/.test(f.date)) return fail('Choose a date.');
  if (f.date > iso()) return fail('The date is in the future.');

  if (!hold.id) {
    const same = S.holdings.find((x) => x.bucket === hold.bucket && (priceKey(x) ? priceKey(x) === priceKey(hold) : x.kind === hold.kind && x.name.toLowerCase() === hold.name.toLowerCase()));
    if (same) hold = same;
  }
  if (!hold.id && f.action === 'out') return fail(`You have no ${hold.name} logged to ${hold.kind === 'agent' ? 'withdraw from' : 'sell'}.`);
  const isNew = !hold.id;
  if (isNew) { const { rank, type, p, pool, ...keep } = hold; hold = { id: uid(), ...keep }; }
  const entry = { id: old?.id || uid(), hid: hold.id, type: f.action, date: f.date, at: old?.at || Date.now(), usd: total / rate() };
  if (!marked) entry.qty = qty;
  if (f.bucket === 'gold') Object.assign(entry, { w: parseNum(f.qty), unit: f.unit, karat: f.karat });
  const next = old ? S.entries.map((e) => (e.id === old.id ? entry : e)) : [...S.entries, entry];
  const bad = checkLog(hold, next);
  if (bad) return fail(bad);
  if (isNew) S.holdings.push(hold);
  S.entries = next;
  snapshot();
  const saved = save();
  ui.f = newForm(f.bucket);
  if (f.editId) closeSheet();
  render(false);
  if (saved) toast(f.editId ? 'Changes saved' : { in: hold.kind === 'agent' ? 'Deposit logged' : 'Buy logged', out: hold.kind === 'agent' ? 'Withdrawal logged' : 'Sell logged', mark: hold.kind === 'agent' ? 'Balance saved' : 'Value saved' }[f.action]);
  if (isNew && priceKey(hold) && !S.sample) refresh();
}

function logHTML() {
  if (!S.entries.length) return '';
  const all = sortEntries(S.entries).reverse(), n = ui.older.log ? all.length : 12;
  return `<section class="sec"><h2>Log</h2><div class="panel">${all.slice(0, n).map(entryHTML).join('')}</div>
    ${all.length > n ? `<button class="link" data-act="more" data-v="log">Show all ${all.length}</button>` : ''}</section>`;
}
function entryHTML(e) {
  const x = S.holdings.find((y) => y.id === e.hid);
  if (!x) return '';
  const verb = e.type === 'mark' ? (x.kind === 'agent' ? 'Balance' : 'Value') : x.kind === 'agent' ? (e.type === 'in' ? 'Deposit' : 'Withdrawal') : e.type === 'in' ? 'Bought' : 'Sold';
  const q = e.qty == null ? '' : x.kind === 'gold' ? `${qtyText(e.w)} ${e.unit}, ${e.karat}k` : `${qtyText(e.qty)} ${h(x.symbol)}`;
  return `<div class="entry"><span><b style="font-weight:600">${verb}</b> ${h(x.name)}</span><span class="num">${money(e.usd)}</span>
    <span class="small soft num">${dateText(e.date)}${q ? `<br>${q}` : ''}</span><span class="acts"><button class="link" data-act="edit" data-v="${e.id}" aria-label="Edit ${verb} ${h(x.name)}">Edit</button><button class="link" data-act="del" data-v="${e.id}" aria-label="Delete ${verb} ${h(x.name)}">Delete</button></span></div>`;
}

/* ================= advice ================= */
function viewAdvice() {
  const s = S.settings, c = calcAll(S), month = iso().slice(0, 7);
  const done = depositedIn(S.entries, S.holdings, month);
  const amount = ui.amount ?? s.monthly;
  const split = splitDeposit(amount, c.buckets);
  const monthName = new Date().toLocaleDateString('en-GB', { month: 'long' });
  const guide = latestBrief('monthly');
  const max = Math.max(10, ...c.buckets.map((b) => Math.abs(b.gap)));
  return `
    ${s.targetsSet ? '' : '<div class="note">These targets are placeholders, not your plan yet. <button data-act="settings" data-v="targets">Set your targets</button></div>'}
    <section class="sec"><h2>Your next ${money(amount, { d: 0 })}</h2>
      <div class="panel">${split.map((x) => {
        const b = c.buckets.find((y) => y.id === x.id), d = x.amount - x.usual;
        return `<div class="split"><span><b class="key" style="--c:var(--${x.id});font-weight:600">${b.name}</b></span><span class="amt num">${money(x.amount, { d: 0 })}</span>
          <span class="small soft">${!c.total.value ? `${b.target}% of the deposit` : Math.abs(d) < 5 ? 'Close to its usual share' : d > 0 ? `${money(d, { d: 0 })} more than usual${b.gap <= -1 ? `, it's below target` : ''}` : `${money(-d, { d: 0 })} less than usual`}</span></div>`;
      }).join('')}</div>
      <p class="hint">Half follows your target split. The other half goes to the buckets furthest below target. Nothing is sold.</p>
      <label for="amount">Different amount (${cur()})</label><input id="amount" data-amount inputmode="decimal" autocomplete="off" value="${Math.round(amount * rate())}">
      <p class="hint num">Logged in ${monthName}: ${money(done.total, { d: 0 })} of ${money(s.monthly, { d: 0 })}</p>
    </section>
    ${c.total.value > 0 ? `<section class="sec"><h2>Over and under target</h2><div class="panel">${c.buckets.map((b) => gapRow(b, max)).join('')}</div></section>` : ''}
    <section class="sec"><h2>Your rules</h2><div class="panel">${rules(c, done, monthName)}</div></section>
    <section class="sec"><h2>Month guide</h2><div class="panel pad">${guide
      ? `<p>${h(monthAfter(guide.anchor || guide.date))}, written ${dateText(guide.date)}.</p><button class="btn quiet" data-act="openGuide">Read the guide</button>`
      : `<p class="soft">${s.claude ? 'The first one is written on the last Saturday of the month. You can also write one now from the Feed.' : 'Add a Claude key in Settings to get a detailed plan before each month starts.'}</p>`}</div>
      <p class="hint">This page is arithmetic on targets you set. It isn't financial advice.</p></section>`;
}
function gapRow(b, max) {
  const W = 320, mid = W / 2, w = (Math.abs(b.gap) / max) * (mid - 6);
  const words = Math.abs(b.gap) < 1 ? 'On target' : `${Math.abs(b.gap).toFixed(0)} ${Math.round(Math.abs(b.gap)) === 1 ? 'point' : 'points'} ${b.gap > 0 ? 'over' : 'under'}`;
  return `<div class="split"><span><b class="key" style="--c:var(--${b.id});font-weight:600">${b.name}</b></span><span class="num">${words}</span>
    <div class="gap"><svg viewBox="0 0 ${W} 22" preserveAspectRatio="none" aria-hidden="true"><path d="M0 11H${W}" stroke="var(--rule)"/>
    ${Math.abs(b.gap) >= 1 ? `<rect x="${b.gap > 0 ? mid : mid - w}" y="6" width="${w.toFixed(1)}" height="10" rx="2" fill="var(--${b.id})"/>` : ''}<path d="M${mid} 1V21" stroke="var(--ink)" stroke-width="2"/></svg></div></div>`;
}
function rules(c, done, monthName) {
  const s = S.settings;
  const ok = '<svg viewBox="0 0 24 24" aria-label="OK" stroke="var(--up)"><path d="M5 13l5 5L19 7"/></svg>';
  const todo = '<svg viewBox="0 0 24 24" aria-label="Check this" stroke="var(--down)"><path d="M12 5v9M12 19v.01"/></svg>';
  const info = '<svg viewBox="0 0 24 24" aria-label="Note" stroke="var(--soft)"><path d="M6 12h12"/></svg>';
  const row = (i, t, d) => `<div class="rule">${i}<div><b style="font-weight:600">${t}</b><p class="small soft">${d}</p></div></div>`;
  const worst = [...c.buckets].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))[0];
  const dd = drawdown(S.history), v = c.total.value;
  const moon = c.buckets.find((b) => b.id === 'moon').rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value)[0];
  const moonShare = moon && v ? (moon.value / v) * 100 : 0;
  const full = done.total >= s.monthly - 0.5;
  return `<div class="rule">${S.emergency ? ok : todo}<div><b style="font-weight:600">Emergency fund first</b>
      <label class="line small" style="font-size:15px;padding:6px 0"><input type="checkbox" data-emergency ${S.emergency ? 'checked' : ''}>I have 3 to 6 months of costs in cash</label></div></div>`
    + row(full ? ok : info, 'Deposit every month', full ? `${monthName} is done.` : `${money(Math.max(0, s.monthly - done.total), { d: 0 })} left to log for ${monthName}.`)
    + row(info, 'Rebalance once a year', v ? (Math.abs(worst.gap) < 5 ? 'Every bucket is within 5 points of target.' : `${worst.name} is ${Math.abs(worst.gap).toFixed(0)} points ${worst.gap > 0 ? 'over' : 'under'}. New deposits close the gap first; look at selling only at the yearly check.`) : 'Deposits do the work during the year.')
    + row(info, 'Keep buying in crashes', dd >= 10 ? `You're down ${dd.toFixed(0)}% from your best level, deposits excluded. The plan says the next deposit still goes in.` : 'A 50% fall can happen in this kind of mix. The plan is to keep depositing.')
    + row(moonShare > s.moonCap ? todo : moon ? ok : info, `Keep each moonshot under ${s.moonCap}%`, moon ? `${h(moon.h.name)} is the largest, at ${moonShare.toFixed(1)}% of everything.${moonShare > s.moonCap ? ' Put new moonshot money elsewhere.' : ''}` : 'Expect most to go to zero. Size them so that is fine.');
}

/* ================= feed ================= */
const FEEDS = [['today', 'Today', 'daily'], ['week', 'This week', 'weekly'], ['month', 'Month guide', 'monthly'], ['news', 'News', null]];
const latestBrief = (kind) => S.briefs.filter((b) => b.kind === kind).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
function viewFeed() {
  const [, , kind] = FEEDS.find((x) => x[0] === ui.feed);
  return `<section class="sec" style="padding-top:8px"><div class="chips four" role="group" aria-label="Feed">${FEEDS.map(([k, n]) => `<button class="chip" data-act="feed" data-v="${k}" aria-pressed="${ui.feed === k}">${n}</button>`).join('')}</div></section>
    ${kind ? briefView(kind) : newsView()}`;
}
function briefView(kind) {
  const list = S.briefs.filter((b) => b.kind === kind).sort((a, b) => (a.date < b.date ? 1 : -1));
  const b = list.find((x) => x.id === ui.older[kind]) || list[0];
  const about = { daily: 'A 5-minute read on what moved, the stories that touch your holdings, and whether to do anything.', weekly: 'A 15-minute read every Saturday: your holdings one by one, themes, 3 to 5 ideas and the week ahead.', monthly: 'A detailed plan on the last Saturday of each month: where the money goes, why, and the month\'s moonshots.' }[kind];
  const w = ui.writing;
  let top;
  if (w?.kind === kind) top = `<div class="panel pad"><p class="status" id="wstat">${h(w.status)}</p><p class="hint">Keep Sanfour open. ${{ daily: 'This usually takes under a minute.', weekly: 'This takes a minute or two.', monthly: 'This takes 2 to 4 minutes.' }[kind]}</p></div>`;
  else if (S.sample) top = b ? '' : '<div class="panel pad"><p>Briefs are written from your real holdings. Clear the sample data first.</p></div>';
  else if (!S.settings.claude) top = `<div class="panel pad"><p>${about}</p><p class="hint">Needs a Claude API key. You pay Anthropic for use, and you can set a spending limit there.</p><button class="btn" data-act="settings">Add a key</button></div>`;
  else if (!b) top = `<div class="panel pad"><p>${about}</p><button class="btn" data-act="write" data-v="${kind}" ${w ? 'disabled' : ''}>Write it now</button></div>`;
  else top = '';
  const err = S.tries[kind]?.err;
  return `<section class="sec">${top}${err && w?.kind !== kind ? `<p class="err">${h(err)}</p>` : ''}</section>
    ${b ? `<section class="sec" style="padding-top:8px"><div class="panel pad">
      <p class="small soft" style="margin-bottom:12px">${kind === 'monthly' ? `For ${h(monthAfter(b.anchor || b.date))}, written ` : ''}${dateText(b.date, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      <div class="prose">${markdown(b.text)}</div>
      ${b.cut ? '<p class="err">This brief reached its length limit and stops early.</p>' : ''}
      ${b.sources?.length ? `<details><summary>${b.sources.length} ${b.sources.length === 1 ? 'source' : 'sources'}</summary><ol class="small" style="padding-left:22px">${b.sources.map((x) => `<li style="margin-bottom:6px"><a href="${h(safeUrl(x.url))}" target="_blank" rel="noopener">${h(x.title)}</a></li>`).join('')}</ol></details>` : ''}
      <p class="small soft" style="margin-top:8px">${MODELS[b.model]?.name || h(b.model)}, ${b.searches} searches, about $${b.cost.toFixed(b.cost < 0.1 ? 3 : 2)}. Research to review, not financial advice.</p>
    </div></section>
    ${ideaCards(b)}
    <section class="sec">${list.length > 1 ? `<label for="past" style="margin-top:0">Earlier briefs</label><select id="past" data-past="${kind}">${list.map((x) => `<option value="${x.id}" ${x.id === b.id ? 'selected' : ''}>${dateText(x.date)}</option>`).join('')}</select>` : ''}
      ${S.settings.claude && !S.sample && !w ? `<button class="btn quiet" data-act="write" data-v="${kind}">Write a new one</button>` : ''}</section>` : ''}`;
}
function ideaCards(b) {
  const list = S.ideas.filter((i) => i.brief === b.id);
  if (!list.length) return '';
  return `<section class="sec"><h2>Ideas in this brief</h2><div class="panel">${list.map((i) => {
    const r = ideaResult(S, i);
    return `<div class="entry tap" role="button" tabindex="0" data-act="about" data-from="idea" data-v="${i.id}"><span><b style="font-weight:600">${h(i.name)}</b> <span class="soft">${h(i.symbol)}</span></span><span class="num ${r == null ? 'soft' : tone(r)}">${r == null ? '' : pct(r)}</span>
      <span class="small soft" style="grid-column:1/-1">${h(i.why)}${r == null ? '' : ` Change is since ${dateText(i.date, { day: 'numeric', month: 'short' })}.`}</span>
      <span class="acts left" style="grid-column:1/-1"><button class="link" data-act="ideaBuy" data-v="${i.id}">Log a buy</button><button class="link" data-act="ideaWatch" data-v="${i.id}">Watch</button></span></div>`;
  }).join('')}</div></section>`;
}
const newsTab = () => ui.newsTab || (S.watch.length || S.holdings.some((x) => ['stock', 'coin', 'token'].includes(x.kind)) ? 'yours' : 'crypto');
function newsView() {
  const tab = newsTab();
  let top = `<section class="sec" style="padding-top:14px"><div class="seg" role="group" aria-label="News">${[['yours', 'Yours'], ['crypto', 'Crypto'], ['stocks', 'Stocks']].map(([k, n]) => `<button data-act="newsTab" data-v="${k}" aria-pressed="${tab === k}">${n}</button>`).join('')}</div>`;
  if (tab === 'crypto') top += `<div class="chips sub" role="group" aria-label="Crypto">${[['market', 'Market'], ['moon', 'Moonshots']].map(([k, n]) => `<button class="chip" data-act="cryptoTab" data-v="${k}" aria-pressed="${ui.cryptoTab === k}">${n}</button>`).join('')}</div>`;
  if (tab === 'stocks') top += `<div class="chips sub scroll" role="group" aria-label="Industry">${SECTORS.map((x) => `<button class="chip" data-act="sector" data-v="${x.id}" aria-pressed="${ui.sector === x.id}">${h(x.chip)}</button>`).join('')}</div>`;
  top += '</section>';
  if (tab === 'stocks') return top + sectorView();
  const n = ui.news;
  const busy = ui.newsBusy && !n ? '<section class="sec"><div class="panel pad"><p class="status">Loading news</p></div></section>' : '';
  const errs = n?.errors.length ? `<div class="note" style="margin-top:20px">${n.errors.map(h).join('<br>')}</div>` : '';
  const foot = n ? `<section class="sec"><p class="small soft">Loaded ${ago(n.t)}</p></section>` : '';
  if (tab === 'yours') {
    const mine = n ? block('About your holdings', n.mine.map(item).join(''), '', n.mine.length ? '' : '<p class="soft" style="padding:12px 0">No recent headlines about your stocks or coins.</p>') : '';
    return top + watchHTML() + errs + busy + mine + foot;
  }
  if (!n) return top + errs + busy;
  if (ui.cryptoTab === 'moon')
    return top + '<div class="note" style="margin-top:18px">Coins worth $10M to $300M in total, with real trading. Most coins this small lose most of their value; size any bet so losing all of it is fine.</div>' + errs
      + block('Moving up today', n.small.map((c, i) => coin(c, i, 'small')).join(''), 'Tap a coin to see what it is and what to check. Big one-day jumps often reverse.')
      + block('Up most this week', n.week.map((c, i) => coin(c, i, 'week')).join(''))
      + block('Falling hardest today', n.drops.map((c, i) => coin(c, i, 'drops')).join(''))
      + block('Small coins people are searching', n.moonTrend.map((c, i) => coin(c, i, 'moonTrend')).join(''), 'From CoinGecko\'s most searched list. Attention often peaks after the price does.')
      + (n.small.length + n.week.length + n.drops.length + n.moonTrend.length ? '' : '<section class="sec"><p class="soft">No small-coin data right now. Refresh in a minute.</p></section>') + foot;
  return top + errs + block('Headlines', n.crypto.map(item).join('')) + block('Trending coins', n.trending.map((c, i) => coin(c, i, 'trending')).join(''), 'Tap a coin to see what it is. These are the most searched on CoinGecko today; attention often peaks after the price does.') + foot;
}
const item = (x) => `<a class="news" href="${h(safeUrl(x.url))}" target="_blank" rel="noopener"><b>${h(x.head)}</b><span class="small soft">${x.tag ? `${h(x.tag)}, ` : ''}${h(x.src)}${x.t ? `, ${ago(x.t)}` : ''}</span></a>`;
const coin = (c, i, from) => `<div class="entry tap" role="button" tabindex="0" data-act="about" data-from="${from}" data-v="${i}"><span>${h(c.name)} <span class="soft">${h(c.symbol)}${c.rank ? `, rank ${c.rank}` : ''}</span></span><span class="num ${c.chg == null ? 'soft' : tone(c.chg)}">${c.chg == null ? '' : pct(c.chg)}</span>
    <span class="small soft num">${c.p ? price(c.p) : ''}${c.cap ? `, $${(c.cap / 1e6).toFixed(0)}M total` : ''}${c.w != null ? `, ${pct(c.w)} this week` : ''}</span><span class="acts">${isWatched(c) ? '<span class="small soft" style="padding:6px 0">Watching</span>' : `<button class="link" data-act="watchCoin" data-from="${from}" data-v="${i}" aria-label="Watch ${h(c.name)}">Watch</button>`}</span></div>`;
const block = (t, html, hint = '', empty = '') => (html || empty ? `<section class="sec"><h2>${t}</h2><div class="panel">${html || empty}</div>${hint ? `<p class="hint">${hint}</p>` : ''}</section>` : '');
function sectorView() {
  const sec = SECTORS.find((x) => x.id === ui.sector), d = ui.sectors[ui.sector];
  if (!d) return '<section class="sec"><div class="panel pad"><p class="status">Loading</p></div></section>';
  const row = (r, i) => `<div class="entry tap" role="button" tabindex="0" data-act="about" data-from="sector" data-v="${i}"><span>${h(r.name)} <span class="soft">${h(r.symbol)}</span></span><span class="num ${r.chg == null ? 'soft' : tone(r.chg)}">${r.chg == null ? '' : pct(r.chg)}</span>
    <span class="small soft num">${r.p ? price(r.p) : 'No price'}</span><span class="acts">${isWatched(r) ? '<span class="small soft" style="padding:6px 0">Watching</span>' : `<button class="link" data-act="watchStock" data-v="${i}" aria-label="Watch ${h(r.name)}">Watch</button>`}</span></div>`;
  const last = d.rows.find((r) => r.t)?.t;
  const when = last && Date.now() - last > 864e5 ? `Change on the last trading day, ${new Date(last).toLocaleDateString('en-GB', { weekday: 'long' })}.` : 'Change today.';
  return (d.errors.length ? `<div class="note" style="margin-top:18px">${d.errors.map(h).join('<br>')}</div>` : '')
    + block(sec.id === 'markets' ? 'Main market funds' : `Big names in ${h(sec.name)}`, d.rows.map(row).join(''), `${when} Tap one to see what it is. ${sec.id === 'markets' ? 'These funds track the main US stock indexes.' : 'A sample of large US-listed names, not the whole industry.'}`)
    + block('Headlines', d.news.map(item).join(''), '', '<p class="soft" style="padding:12px 0">No headlines in the past few days.</p>')
    + `<section class="sec"><p class="small soft">Loaded ${ago(d.t)}</p></section>`;
}
async function getSector(force) {
  const id = ui.sector, d = ui.sectors[id];
  if (ui.sectorBusy || S.sample || (!force && d && Date.now() - d.t < 20 * 6e4)) return;
  ui.sectorBusy = true;
  try { ui.sectors[id] = await loadSector(S, id); } catch { ui.sectors[id] = { t: Date.now(), rows: [], news: [], errors: ['Could not load this industry. Refresh to try again.'] }; }
  ui.sectorBusy = false;
  softRender();
  if (ui.sector !== id) getSector();
}
const isWatched = (c) => S.watch.some((w) => priceKey(w) === priceKey(c));
function watchHTML() {
  return `<section class="sec"><h2>Watchlist</h2><div class="panel">${S.watch.map((w) => {
    const p = S.prices[priceKey(w)];
    return `<div class="entry tap" role="button" tabindex="0" data-act="about" data-from="watch" data-v="${h(priceKey(w))}"><span>${h(w.name)} <span class="soft">${h(w.symbol)}</span></span><span class="num">${p ? price(p.p) : '<span class="soft">No price yet</span>'}</span>
      <span class="small num ${p?.chg != null ? tone(p.chg) : 'soft'}">${p?.chg != null ? `${pct(p.chg)} past day` : ''}</span><span class="acts"><button class="link" data-act="unwatch" data-v="${h(priceKey(w))}" aria-label="Remove ${h(w.name)}">Remove</button></span></div>`;
  }).join('') || '<p class="soft" style="padding:12px 0">Nothing on your watchlist yet.</p>'}</div>${S.watch.length ? '<p class="hint">Tap one to see what it is.</p>' : ''}<button class="link" data-act="watchAdd">Add to watchlist</button></section>`;
}
const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : '#');

/* Small, safe markdown: everything is escaped first. */
function markdown(src) {
  const inline = (t) => h(t)
    .replace(/\[(\d+)\]\((https?:\/\/[^\s)]+)\)/g, '<a class="src" href="$2" target="_blank" rel="noopener" aria-label="Source $1">$1</a>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  const out = []; let list = null, para = [];
  const flush = () => { if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`); para = []; };
  const end = () => { if (list) out.push(`</${list}>`); list = null; };
  for (const line of src.split('\n')) {
    const l = line.trim();
    let m;
    if (!l) { flush(); continue; }
    if ((m = l.match(/^(#{1,4})\s+(.*)/))) { flush(); end(); const n = m[1].length <= 2 ? 2 : 3; out.push(`<h${n}>${inline(m[2])}</h${n}>`); }
    else if (/^(-{3,}|\*{3,})$/.test(l)) { flush(); end(); }
    else if ((m = l.match(/^([-*•]|\d+[.)])\s+(.*)/))) {
      flush(); const k = /\d/.test(m[1]) ? 'ol' : 'ul';
      if (list !== k) { end(); out.push(k === 'ol' ? `<ol start="${parseInt(m[1], 10)}">` : '<ul>'); list = k; }
      out.push(`<li>${inline(m[2])}</li>`);
    } else if (list && /^\s{2,}/.test(line)) out.push(out.pop().replace(/<\/li>$/, ` ${inline(l)}</li>`));
    else { end(); para.push(l); }
  }
  flush(); end();
  return out.join('');
}

/* ================= sheets ================= */
function openSheet(title, html) {
  ui.sheet = title;
  $('#sheet').innerHTML = `<div class="scrim" data-act="close"></div><div class="panelup" role="dialog" aria-modal="true" aria-label="${h(title)}">
    <div class="head"><h2 tabindex="-1">${h(title)}</h2><button class="icon" data-act="close" aria-label="Close" style="margin-right:-10px">${svg('close')}</button></div><div id="sheetbody">${html}</div></div>`;
  document.body.style.overflow = 'hidden';
  $('#app').inert = true;
  $('#sheet h2').focus();
}
function closeSheet() {
  if (ui.f?.editId) ui.f = null;
  ui.sheet = null; ui.watchPick = null; ui.about = null; $('#sheet').innerHTML = ''; document.body.style.overflow = ''; $('#app').inert = false;
}
function redrawForm() {
  if (ui.f?.editId) $('#sheetbody').innerHTML = formHTML(ui.f);
  else if (ui.watchPick) drawWatch();
  else render();
  $('.err')?.scrollIntoView({ block: 'center' });
}
function ask(title, text, yes, act, v = '') {
  openSheet(title, `<p>${h(text)}</p><button class="btn danger" data-act="${act}" data-v="${h(v)}">${h(yes)}</button><button class="btn quiet" data-act="close" style="margin-top:10px">Keep it</button>`);
}
function holdingSheet(id) {
  const x = S.holdings.find((y) => y.id === id);
  const r = calcHolding(x, S.entries, S.prices);
  const gold = x.kind === 'gold', q = gold ? r.qty * OZ_GRAMS : r.qty;
  const line = (a, b, cl = '') => `<div class="row" style="border-top:1px solid var(--rule)"><span class="soft">${a}</span><span class="r num ${cl}">${b}</span></div>`;
  const list = sortEntries(S.entries.filter((e) => e.hid === id)).reverse();
  const acts = isMarked(x) ? [['mark', x.kind === 'agent' ? 'Update balance' : 'Update value'], ['in', x.kind === 'agent' ? 'Log a deposit' : 'Log a buy']] : [['in', 'Log a buy'], ['out', 'Log a sell']];
  openSheet(x.name, `
    ${line('Value', money(r.value))}${line('Gain', `${money(r.gain, { sign: true })} (${pct(r.pct)})`, tone(r.gain))}${line('Put in', money(r.ins))}${r.outs ? line('Taken out', money(r.outs)) : ''}
    ${isMarked(x) ? (r.markDate ? line('Last updated', dateText(r.markDate)) : '') : line(gold ? 'Pure gold' : 'Quantity', gold ? `${qtyText(Math.round(q * 100) / 100)} g` : `${qtyText(q)} ${h(x.symbol)}`)
      + (r.price ? line(gold ? 'Spot price per gram' : 'Price', price(gold ? r.price / OZ_GRAMS : r.price)) : '') + (gold ? line('Likely dealer price', money(r.value * (1 - S.settings.goldDiscount / 100))) : '')}
    <div class="two">${acts.map(([k, n], i) => `<button class="btn ${i ? 'quiet' : ''}" data-act="quick" data-id="${id}" data-v="${k}">${n}</button>`).join('')}</div>
    ${['stock', 'coin', 'token'].includes(x.kind) ? `<button class="btn quiet" data-act="about" data-from="hold" data-v="${id}" style="margin-top:10px">About ${h(x.name)}</button>` : ''}
    <div class="group"><h3 style="margin-bottom:6px">Entries</h3>${list.map(entryHTML).join('')}</div>`);
}

/* ---------- settings ---------- */
function settingsSheet(focus) {
  ui.setTargets = focus === 'targets';
  const s = S.settings, m = iso().slice(0, 7);
  const key = (id, n, hint) => `<label for="${id}">${n}</label><input id="${id}" name="${id}" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" value="${h(s[id])}"><p class="hint">${hint}</p>`;
  openSheet('Settings', `<div id="set">
    <h3>Keys</h3>
    ${key('finnhub', 'Finnhub key', 'Stock prices and headlines. Free at finnhub.io.')}
    ${key('coingecko', 'CoinGecko demo key (optional)', 'Higher limits for crypto and gold. Prices work without it.')}
    ${key('claude', 'Claude API key (optional)', 'Writes your briefs. When one is written, your holdings and their values are sent to Anthropic. Everything else stays on this phone.')}
    <button class="btn quiet" data-act="checkKeys">Check keys</button><div id="keyres" role="status"></div>
    <div class="group" id="g-targets"><h3>Target split</h3>
      ${BUCKETS.map((b) => `<div class="row" style="align-items:center;grid-template-columns:1fr 96px;padding:5px 0"><label for="t-${b.id}" class="key" style="--c:var(--${b.id});margin:0">${b.name}</label><input id="t-${b.id}" data-target="${b.id}" inputmode="decimal" value="${s.targets[b.id]}" style="text-align:right" aria-label="${b.name} target percent"></div>`).join('')}
      <p class="hint num" id="tsum"></p></div>
    <div class="group"><h3>Plan</h3>
      <div class="two"><div><label for="monthly">Monthly amount (USD)</label><input id="monthly" inputmode="decimal" value="${s.monthly}"></div>
      <div><label for="currency">Show amounts in</label><select id="currency"><option value="USD">US dollars</option><option value="SAR" ${s.currency === 'SAR' ? 'selected' : ''}>Saudi riyals</option></select></div></div>
      <div class="two"><div><label for="goldDiscount">Gold dealer discount (%)</label><input id="goldDiscount" inputmode="decimal" value="${s.goldDiscount}"></div>
      <div style="align-self:end"><label for="moonCap">Limit per moonshot (%)</label><input id="moonCap" inputmode="decimal" value="${s.moonCap}"></div></div></div>
    <div class="group"><h3>Briefs</h3>
      ${Object.entries(KINDS).map(([k, x]) => `<label class="line"><input type="checkbox" id="a-${k}" ${s.auto[k] ? 'checked' : ''}>${{ daily: 'Write the daily when I open the app', weekly: 'Write the weekly on Saturdays', monthly: 'Write the month guide on the last Saturday' }[k]}</label>
        <select id="m-${k}" aria-label="Model for ${x.name}">${Object.entries(MODELS).map(([id, y]) => `<option value="${id}" ${s.models[k] === id ? 'selected' : ''}>${y.name}${id === x.model ? ' (suggested)' : ''}</option>`).join('')}</select>`).join('')}
      <p class="hint num">Spent this month: about $${(S.spend[m] || 0).toFixed(2)}, by Sanfour's own count. Set a hard limit in the Claude Console.</p></div>
    <p class="err" id="seterr" role="alert" hidden></p>
    <button class="btn" data-act="saveSettings">Save settings</button>
    <div class="group"><h3>Backup</h3><p class="hint">Your log lives only on this phone. Export a copy now and then, and before changing phones.</p>
      <label class="line"><input type="checkbox" id="withKeys">Include my keys (then keep the file private)</label>
      <button class="btn quiet" data-act="export" style="margin-top:6px">Export backup</button>
      <button class="btn quiet" data-act="import" style="margin-top:10px">Import backup</button><input type="file" id="file" accept=".json,application/json" hidden></div></div>`);
  sumTargets();
  if (focus === 'targets') $('#g-targets').scrollIntoView();
}
function sumTargets() {
  const sum = [...document.querySelectorAll('[data-target]')].reduce((t, i) => t + (parseNum(i.value) || 0), 0);
  const el = $('#tsum'); if (el) { el.textContent = `Adds up to ${+sum.toFixed(1)}%${Math.abs(sum - 100) < 0.01 ? '' : '. It needs to be 100%.'}`; el.className = `hint num ${Math.abs(sum - 100) < 0.01 ? '' : 'down'}`; }
  return sum;
}
function readKeys() { const o = {}; for (const k of ['finnhub', 'coingecko', 'claude']) o[k] = $('#' + k).value.trim(); return o; }
function saveSettings() {
  const s = S.settings, bad = (m) => { const e = $('#seterr'); e.textContent = m; e.hidden = false; e.scrollIntoView({ block: 'center' }); };
  const targets = {};
  for (const i of document.querySelectorAll('[data-target]')) { const n = parseNum(i.value); if (!(n >= 0)) return bad('Each target needs to be a number, 0 or more.'); targets[i.dataset.target] = n; }
  if (Math.abs(sumTargets() - 100) > 0.01) return bad('The targets need to add up to 100%.');
  const monthly = parseNum($('#monthly').value), gd = parseNum($('#goldDiscount').value), mc = parseNum($('#moonCap').value);
  if (!(monthly > 0)) return bad('The monthly amount needs to be above zero.');
  if (!(gd >= 0 && gd < 100)) return bad('The gold discount needs to be between 0 and 100.');
  if (!(mc > 0 && mc <= 100)) return bad('The moonshot limit needs to be between 0 and 100.');
  const chose = ui.setTargets || BUCKETS.some((b) => targets[b.id] !== s.targets[b.id]);
  const keys = readKeys(), newData = keys.finnhub !== s.finnhub || keys.coingecko !== s.coingecko;
  if (keys.claude && !s.claude) s.briefStart = iso();
  Object.assign(s, keys, { targets, monthly, goldDiscount: gd, moonCap: mc, currency: $('#currency').value, targetsSet: s.targetsSet || chose });
  for (const k of Object.keys(KINDS)) { s.auto[k] = $('#a-' + k).checked; s.models[k] = $('#m-' + k).value; }
  ui.amount = null; ui.f = null;
  if (newData) ui.news = null;
  const ok = save(); closeSheet(); render();
  if (ok) toast('Settings saved');
  if (newData) refresh();
}

/* ---------- backup ---------- */
async function exportBackup() {
  const copy = JSON.parse(JSON.stringify(S));
  if (!$('#withKeys').checked) for (const k of ['finnhub', 'coingecko', 'claude']) copy.settings[k] = '';
  const name = `sanfour-backup-${iso()}.json`;
  const file = new File([JSON.stringify({ app: 'sanfour', saved: new Date().toISOString(), data: copy })], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast('The backup could not be shared. Try again.'); }
    return;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Backup exported');
}
function readBackup(text) {
  const j = JSON.parse(text);
  const d = j?.app === 'sanfour' ? j.data : null;
  if (!d || !Array.isArray(d.holdings) || !Array.isArray(d.entries) || typeof d.settings !== 'object') throw 0;
  const ids = new Set(d.holdings.map((x) => x.id));
  const okH = d.holdings.every((x) => typeof x.id === 'string' && /^[a-z0-9]+$/i.test(x.id) && BUCKETS.some((b) => b.id === x.bucket) && ['stock', 'coin', 'token', 'gold', 'private', 'agent'].includes(x.kind) && typeof x.name === 'string');
  const okE = d.entries.every((e) => typeof e.id === 'string' && /^[a-z0-9]+$/i.test(e.id) && ids.has(e.hid) && ['in', 'out', 'mark'].includes(e.type) && /^\d{4}-\d\d-\d\d$/.test(e.date) && Number.isFinite(e.usd) && (e.qty == null || Number.isFinite(e.qty)));
  if (!okH || !okE) throw 0;
  return shape(d);
}

/* ---------- watchlist picker (reuses the search form) ---------- */
function watchSheet(over = {}) {
  ui.watchPick = newForm('moon', over);
  openSheet('Add to watchlist', ''); drawWatch();
}
function drawWatch() {
  const f = ui.watchPick;
  $('#sheetbody').innerHTML = newPick(f).replace(/<button class="chip" data-act="kind" data-v="private"[^>]*>[^<]*<\/button>/, '')
    + (f.err ? `<p class="err">${h(f.err)}</p>` : '') + (f.pick ? '<button class="btn" data-act="watchSave">Add to watchlist</button>' : '');
}
const activeForm = () => ui.watchPick || ui.f;

/* ---------- about a coin, stock or fund ---------- */
function assetFrom(from, v) {
  if (from === 'watch') return S.watch.find((w) => priceKey(w) === v);
  if (from === 'idea') return S.ideas.find((i) => i.id === v);
  if (from === 'hold') return S.holdings.find((x) => x.id === v);
  if (from === 'sector') return ui.sectors[ui.sector]?.rows[v];
  return ui.news?.[from]?.[v];
}
function spend(n) { const m = iso().slice(0, 7); S.spend[m] = (S.spend[m] || 0) + (n || 0); }
function pruneAbout() {
  const keep = Object.entries(S.about).sort((a, b) => Math.max(b[1].t || 0, b[1].factsT || 0) - Math.max(a[1].t || 0, a[1].factsT || 0)).slice(0, 60);
  S.about = Object.fromEntries(keep);
}
async function openAbout(x) {
  if (!x || !['stock', 'coin', 'token'].includes(x.kind)) return;
  const asset = { kind: x.kind, name: x.name, symbol: x.symbol, ...(x.cgId ? { cgId: x.cgId } : {}), ...(x.address ? { network: x.network, address: x.address } : {}) };
  if (!asset.cgId && asset.kind === 'coin' && x.key?.startsWith('c:')) asset.cgId = x.key.slice(2);
  const a = { asset, key: asset.kind === 'coin' && !asset.cgId ? `q:${asset.symbol}:${asset.name}`.toLowerCase() : priceKey(asset) };
  ui.about = a;
  openSheet(asset.name, '<div id="aboutbox"></div>');
  a.facts = S.about[a.key]?.facts;
  drawAbout(a);
  if (!a.facts || Date.now() - (S.about[a.key]?.factsT || 0) > 6 * 36e5) {
    try {
      if (asset.kind === 'coin' && !asset.cgId) {
        const hit = (await searchCoins(S.settings, asset.name)).find((c) => c.symbol === asset.symbol && (c.name.toLowerCase() === asset.name.toLowerCase() || (c.rank && c.rank <= 300)));
        if (!hit) throw new Error("Couldn't tell which coin this is, because many coins share a ticker. Search for it on the Add tab instead.");
        asset.cgId = hit.cgId; a.key = 'c:' + hit.cgId; a.facts = S.about[a.key]?.facts;
      }
      if (asset.kind === 'stock' && !S.settings.finnhub) throw new Error('Facts about stocks need a Finnhub key. Add it in Settings.');
      const f = asset.kind === 'coin' ? await coinInfo(S.settings, asset.cgId) : asset.kind === 'stock' ? await stockInfo(S.settings, asset.symbol) : await tokenInfo(asset.network, asset.address);
      a.facts = f; a.err = null;
      S.about[a.key] = { ...(S.about[a.key] || {}), facts: f, factsT: Date.now() };
      pruneAbout(); save();
    } catch (e) { a.err = e.message; }
    drawAbout(a);
  }
  const c = S.about[a.key] || {};
  const stale = !c.text || Date.now() - (c.t || 0) > 30 * 864e5;
  const rested = !c.err || Date.now() - (c.errT || 0) > 36e5;
  if (S.settings.claude && !S.sample && stale && rested && ui.about === a) writeAboutFor(a);
}
async function writeAboutFor(a) {
  const key = a.key;
  if (ui.aboutBusy[key] || !S.settings.claude || S.sample) return;
  ui.aboutBusy[key] = 'Starting';
  drawAbout(a);
  const run = S;
  try {
    const r = await writeAbout(S, a.asset, factsText(a.facts || { kind: a.asset.kind, name: a.asset.name, symbol: a.asset.symbol }), (t) => {
      ui.aboutBusy[key] = t;
      const el = $('#aboutstat'); if (el && ui.about === a) el.textContent = t;
    });
    if (run !== S) return;
    S.about[key] = { ...(S.about[key] || {}), ...r, err: null, errT: 0 };
    spend(r.cost);
  } catch (e) {
    if (run !== S) return;
    S.about[key] = { ...(S.about[key] || {}), err: e.message, errT: Date.now() };
    spend(e.cost);
  } finally {
    delete ui.aboutBusy[key];
    pruneAbout(); save(); drawAbout(a);
  }
}
function drawAbout(a) {
  const box = $('#aboutbox');
  if (box && ui.about === a) box.innerHTML = aboutView(a);
}
function bigMoney(usd) {
  const n = usd * rate(), x = Math.abs(n), p = cur() === 'SAR' ? 'SAR ' : '$';
  const [d, u] = x >= 1e12 ? [1e12, 'T'] : x >= 1e9 ? [1e9, 'B'] : x >= 1e6 ? [1e6, 'M'] : x >= 1e3 ? [1e3, 'K'] : [1, ''];
  return p + (x / d).toLocaleString('en-US', { maximumFractionDigits: x / d >= 100 ? 0 : x / d >= 10 ? 1 : 2 }) + u;
}
const bigNum = (n) => { const [d, u] = n >= 1e12 ? [1e12, 'T'] : n >= 1e9 ? [1e9, 'B'] : n >= 1e6 ? [1e6, 'M'] : n >= 1e3 ? [1e3, 'K'] : [1, '']; return (n / d).toLocaleString('en-US', { maximumFractionDigits: n / d >= 100 ? 0 : 2 }) + u; };
const monthYear = (d) => new Date(d).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const nice = (t) => String(t).replace(/[-_]/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
function aboutView(a) {
  const x = a.asset, f = a.facts, c = S.about[a.key] || {};
  const row = (k, v, cl = '') => (v == null || v === '' ? '' : `<div class="fact"><span class="soft">${k}</span><span class="num ${cl}">${v}</span></div>`);
  const ch = (k, n) => (n == null ? '' : row(k, pct(n), tone(n)));
  const net = x.network ? (NETWORKS.find((n) => n[0] === x.network) || [, x.network])[1] : '';
  const sub = x.kind === 'stock' ? `${f?.fund ? 'Fund' : 'Stock'}, ${h(x.symbol)}` : x.kind === 'token' ? `Token, ${h(x.symbol)}, ${h(net)}` : `Crypto, ${h(x.symbol)}${f?.rank ? `, rank ${f.rank}` : ''}`;
  let out = `<p class="soft" style="margin-top:-4px">${sub}</p>`;
  if (!f && !a.err) out += '<p class="status" style="margin-top:16px">Loading facts</p>';
  if (a.err) out += `<p class="err">${h(a.err)}</p>`;
  if (f) {
    let rows = row('Price', f.price != null ? price(f.price) : null) + ch('Past day', f.d1);
    if (x.kind === 'stock') {
      rows += ch('Past year', f.y1) + row('52-week range', f.lo52 != null && f.hi52 != null ? `${price(f.lo52)} to ${price(f.hi52)}` : null)
        + row('Market value', f.cap ? bigMoney(f.cap) : null) + row('Industry', f.industry && h(f.industry)) + row('Country', f.country && h(f.country))
        + row('Exchange', f.exchange && h(f.exchange)) + row('Listed since', f.ipo && h(f.ipo.slice(0, 4))) + row('P/E', f.pe != null ? f.pe.toFixed(1) : null)
        + row('Beta', f.beta != null ? f.beta.toFixed(2) : null) + row('Dividend yield', f.div ? `${f.div.toFixed(2)}%` : null)
        + row('Revenue growth, past year', f.growth != null ? pct(f.growth) : null) + row('Profit margin', f.margin != null ? `${f.margin.toFixed(1)}%` : null);
    } else {
      rows += ch('Past week', f.d7) + ch('Past month', f.d30) + ch('Past year', f.y1) + row('Market value', f.cap ? bigMoney(f.cap) : null)
        + (f.fdv && (!f.cap || f.fdv > f.cap * 1.15) ? row('Value if every coin existed', bigMoney(f.fdv)) : '')
        + row('Coins in circulation', f.circ ? `${bigNum(f.circ)}${f.max ? ` of ${bigNum(f.max)} (${Math.round((f.circ / f.max) * 100)}%)` : ', no cap'}` : null)
        + row('Traded in 24 hours', f.vol ? bigMoney(f.vol) : null) + row('In trading pools', f.pool ? bigMoney(f.pool) : null)
        + row('All-time high', f.ath ? `${price(f.ath)}${f.athDate ? `, ${monthYear(f.athDate)}` : ''}` : null)
        + (f.athPct != null && f.athPct < -1 ? row('Below that high', `${Math.round(-f.athPct)}%`) : '')
        + row('Category', f.cats?.length ? h(f.cats.join(', ')) : null) + row('Runs on', f.chain && h(nice(f.chain)))
        + row('Launched', f.born ? dateText(f.born) : null) + row('Contract', f.address && h(f.address.length > 16 ? `${f.address.slice(0, 8)}…${f.address.slice(-6)}` : f.address));
    }
    out += `<div style="margin-top:12px">${rows}</div>`;
    const fl = assetFlags(f);
    if (fl.length) out += `<h3 class="ahead">Things to check</h3><ul class="checks">${fl.map((t) => `<li>${h(t)}</li>`).join('')}</ul>`;
  }
  const busy = ui.aboutBusy[a.key];
  out += c.text && !busy ? '<div style="height:8px"></div>' : '<h3 class="ahead">Summary</h3>';
  if (busy) out += `<p class="status" id="aboutstat">${h(busy)}</p><p class="hint">Takes about 20 seconds. The facts above are ready to read.</p>`;
  else if (c.text) {
    out += `<div class="prose">${markdown(c.text)}</div>${c.cut ? '<p class="err">This summary reached its length limit and stops early.</p>' : ''}`
      + (c.sources?.length ? `<details><summary>${c.sources.length} ${c.sources.length === 1 ? 'source' : 'sources'}</summary><ol class="small" style="padding-left:22px">${c.sources.map((s) => `<li style="margin-bottom:6px"><a href="${h(safeUrl(s.url))}" target="_blank" rel="noopener">${h(s.title)}</a></li>`).join('')}</ol></details>` : '')
      + `<p class="small soft" style="margin-top:6px">${MODELS[c.model]?.name || h(c.model)}, written ${dateText(iso(new Date(c.t)))}, about $${(c.cost || 0).toFixed(3)}. Information, not advice.</p>`
      + (S.settings.claude && !S.sample ? '<button class="link" data-act="aboutWrite">Write it again</button>' : '');
  } else if (c.err) out += `<p class="err">${h(c.err)}</p><button class="btn quiet" data-act="aboutWrite">Try again</button>`;
  else if (S.sample) out += '<p class="soft">Summaries are off while you use sample data.</p>';
  else if (!S.settings.claude) out += '<p class="soft">Add a Claude key in Settings to get a written summary: what it is, who is behind it, recent news and the main risks.</p>';
  if (f?.about) out += `<details ${c.text || busy ? '' : 'open'}><summary>Description from CoinGecko</summary><p class="small" style="white-space:pre-line;margin-bottom:8px">${h(f.about)}</p></details>`;
  const canWatch = x.kind === 'stock' || x.cgId || x.address;
  const links = [canWatch && !isWatched(x) ? '<button class="link" data-act="aboutWatch">Add to watchlist</button>' : '',
    f?.web ? `<a class="link" href="${h(safeUrl(f.web))}" target="_blank" rel="noopener">Website</a>` : '',
    f?.paper ? `<a class="link" href="${h(safeUrl(f.paper))}" target="_blank" rel="noopener">Whitepaper</a>` : ''].filter(Boolean);
  if (links.length) out += `<div class="acts left" style="flex-wrap:wrap;gap:4px 22px;margin-top:6px">${links.join('')}</div>`;
  return out;
}

/* ================= refreshing ================= */
function snapshot() {
  if (S.sample || !S.entries.length) return;
  const c = calcAll(S);
  if (c.rows.some((r) => r.atCost) && S.pricedAt === 0) return;
  S.history = addPoint(S.history, iso(), c.total.value, c.net);
}
async function refresh() {
  if (ui.refreshing) return;
  if (S.sample) return toast('Sample prices don\'t update');
  ui.refreshing = true;
  $('[data-act=refresh]')?.classList.add('busy');
  const run = S;
  try {
    const r = await refreshPrices(S);
    if (run !== S) return;
    Object.assign(S.prices, r.prices);
    if (r.got) S.pricedAt = Date.now();
    ui.errors = r.errors;
    if (r.got || !r.asked) snapshot();
    save();
  } catch { ui.errors = ['Prices could not be refreshed. Try again in a minute.']; }
  finally { ui.refreshing = false; softRender(); }
}
async function getNews(force) {
  if (ui.newsBusy || S.sample || (!force && ui.news && Date.now() - ui.news.t < 30 * 6e4)) return;
  ui.newsBusy = true; softRender();
  ui.news = await loadNews(S);
  ui.newsBusy = false; softRender();
}
/* Redraws without wiping something the person is typing. */
function softRender() {
  const a = document.activeElement;
  if (ui.tab === 'add' || (a && $('#app').contains(a) && /INPUT|SELECT/.test(a.tagName))) { $('[data-act=refresh]')?.classList.toggle('busy', ui.refreshing); return; }
  render();
}

/* ---------- briefs ---------- */
async function write(kind, anchor) {
  if (ui.writing) return;
  const today = iso(), run = S;
  ui.writing = { kind, status: 'Starting' };
  S.tries[kind] = { t: Date.now() }; save(); softRender();
  let lock; try { lock = await navigator.wakeLock?.request('screen'); } catch { /* fine without it */ }
  const addCost = (n) => { const m = today.slice(0, 7); S.spend[m] = (S.spend[m] || 0) + (n || 0); };
  try {
    const b = await writeBrief(kind, S, today, anchor || (kind === 'monthly' ? latestLastSaturday(addDays(today, 6)) : today), (t) => {
      if (ui.writing) ui.writing.status = t;
      const el = $('#wstat'); if (el) el.textContent = t;
    });
    if (run !== S) return;
    const id = uid(), { ideas, ...rest } = b;
    S.briefs.push({ id, ...rest });
    const keep = { daily: 30, weekly: 26, monthly: 24 };
    S.briefs = Object.entries(keep).flatMap(([k, n]) => S.briefs.filter((x) => x.kind === k).sort((a, c) => (a.date < c.date ? -1 : 1)).slice(-n));
    addCost(b.cost);
    const added = ideas.map((i) => ({ id: uid(), brief: id, date: today, ...i }));
    S.ideas = [...S.ideas, ...added].slice(-120);
    delete S.tries[kind].err; save();
    trackIdeas(added);
  } catch (e) {
    if (run !== S) return;
    addCost(e.cost); S.tries[kind] = { t: Date.now(), err: e.message }; save();
  } finally { ui.writing = null; lock?.release?.(); softRender(); }
}
/* Records each idea's price on the day it was named, so later briefs can check the result. */
async function trackIdeas(list) {
  for (const i of list) {
    try {
      if (i.kind === 'stock') { const q = await quoteStock(S.settings, i.symbol); Object.assign(i, { key: 's:' + i.symbol, p0: q.p }); S.prices[i.key] = q; }
      else {
        const hit = (await searchCoins(S.settings, i.name)).find((c) => c.symbol === i.symbol && (c.name.toLowerCase() === i.name.toLowerCase() || (c.rank && c.rank <= 300)));
        if (!hit) continue;
        const q = (await quoteCoins(S.settings, [hit.cgId]))['c:' + hit.cgId];
        if (q) { Object.assign(i, { key: 'c:' + hit.cgId, p0: q.p }); S.prices[i.key] = q; }
      }
    } catch { /* left untracked, and shown that way */ }
  }
  save(); softRender();
}
function autoBrief() {
  const s = S.settings;
  if (S.sample || !s.claude || ui.writing || !S.entries.length || loadError || !navigator.onLine) return;
  const due = dueBrief(iso(), S.briefs, s.briefStart, s.auto);
  if (!due || Date.now() - (S.tries[due.kind]?.t || 0) < 36e5) return; // after a failure, wait an hour
  write(due.kind, due.kind === 'monthly' ? due.anchor : undefined);
}
async function wake() {
  if (S.entries.length || S.watch.length) if (Date.now() - S.pricedAt > 15 * 6e4) await refresh();
  if (ui.tab === 'feed' && ui.feed === 'news') { getNews(); if (newsTab() === 'stocks') getSector(); }
  autoBrief();
}

/* ---------- sample data ---------- */
function loadSample() {
  const s = S.settings, today = iso(), ago_ = (n) => addDays(today, -n);
  const n = blank(); n.settings = s; n.sample = true; n.emergency = true;
  const H = (id, bucket, kind, name, symbol, x = {}) => n.holdings.push({ id, bucket, kind, name, symbol, ...x });
  H('h1', 'index', 'stock', 'S&P 500 fund', 'SAMPLE'); H('h2', 'core', 'coin', 'Bitcoin', 'BTC', { cgId: 'bitcoin' }); H('h3', 'core', 'coin', 'Ether', 'ETH', { cgId: 'ethereum' });
  H('h4', 'moon', 'coin', 'Example Coin', 'EXMP', { cgId: 'example-coin' }); H('h5', 'moon', 'private', 'Example Startup', ''); H('h6', 'gold', 'gold', 'Gold', 'XAU'); H('h7', 'agent', 'agent', 'Trading agent', '');
  let k = 0;
  const E = (hid, type, date, usd, qty, x = {}) => n.entries.push({ id: 'e' + ++k, hid, type, date, at: k, usd, ...(qty ? { qty } : {}), ...x });
  for (let i = 5; i >= 0; i--) {
    const d = ago_(i * 30 + 3);
    E('h1', 'in', d, 200, 200 / (560 + (5 - i) * 9)); E('h2', 'in', d, 50, 50 / (62000 - i * 1500)); E('h3', 'in', d, 25, 25 / 2100);
    if (i % 2) E('h4', 'in', d, 60, 60 / (0.021 + i * 0.002));
    E('h7', 'in', d, 100);
  }
  E('h5', 'in', ago_(70), 150); E('h5', 'mark', ago_(10), 190);
  E('h6', 'in', ago_(95), 330, 3 / OZ_GRAMS, { w: 3, unit: 'g', karat: '24' });
  E('h7', 'mark', ago_(2), 574);
  const t = Date.now();
  n.prices = { 's:SAMPLE': { p: 618.4, chg: 0.6, t }, 'c:bitcoin': { p: 66200, chg: -1.4, t }, 'c:ethereum': { p: 2240, chg: 2.1, t }, 'c:example-coin': { p: 0.047, chg: 8.3, t }, 'c:pax-gold': { p: 3650, chg: 0.3, t } };
  n.pricedAt = t;
  const end = calcAll(n).total.value;
  for (let i = 150; i >= 0; i -= 2) {
    const d = ago_(i), net = n.entries.filter((e) => e.date <= d).reduce((a, e) => a + (e.type === 'in' ? e.usd : 0), 0);
    const g = 1 + (end / 2840 - 1) * (1 - i / 150) + Math.sin(i / 9) * 0.025 * Math.min(1, i / 20);
    n.history.push({ d, v: i ? net * g : end, n: net });
  }
  S = n; save(); render(false);
}

/* ================= taps and typing ================= */
const acts = {
  tab: (v) => { ui.tab = v; if (v === 'add' && !ui.f) ui.f = newForm(); render(false); if (v === 'feed' && ui.feed === 'news') getNews(); },
  refresh: async () => { if (ui.tab === 'feed' && ui.feed === 'news') { getNews(true); if (newsTab() === 'stocks') getSector(true); } await refresh(); if (!ui.errors.length && !S.sample) toast('Prices updated'); else if (!S.sample && ui.tab !== 'portfolio') toast(ui.errors[0]); },
  settings: (v) => settingsSheet(v), close: () => { closeSheet(); }, range: (v) => { ui.range = v; drawChart(); },
  holding: (v) => holdingSheet(v), more: (v) => { ui.older[v] = true; render(); },
  sample: loadSample, clearSample: () => { const s = S.settings; S = blank(); S.settings = s; ui.f = null; save(); render(false); },
  bucket: (v) => { ui.f = newForm(v); render(); },
  kind: (v) => { const f = activeForm(); Object.assign(f, { kind: v, pick: null, hits: null, q: '', byAddress: false, err: '' }); redrawForm(); },
  action: (v) => { ui.f.action = v; ui.f.err = ''; redrawForm(); },
  pickCore: (_, d) => { Object.assign(ui.f, { hid: '', pick: { kind: 'coin', cgId: d.id, name: d.n, symbol: d.s }, err: '' }); render(); },
  unpick: () => { activeForm().pick = null; redrawForm(); },
  byAddress: (v) => { Object.assign(activeForm(), { byAddress: !!v, err: '' }); redrawForm(); },
  search: async () => {
    const f = activeForm(); if (!f.q.trim() || f.busy) return;
    f.err = ''; f.busy = true; redrawForm();
    try { f.hits = f.kind === 'coin' ? await searchCoins(S.settings, f.q.trim()) : await searchStocks(S.settings, f.q.trim()); }
    catch (e) { f.err = f.kind === 'stock' && !S.settings.finnhub ? 'Search needs a Finnhub key. Add it in Settings.' : e.message; }
    f.busy = false; if (f === activeForm()) redrawForm();
  },
  pick: (v) => { const f = activeForm(); f.pick = f.hits[v]; f.hits = null; redrawForm(); },
  typedTicker: () => { const f = activeForm(), t = f.q.trim().toUpperCase(); if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(t)) f.err = 'Type the US ticker, such as a few letters.'; else { f.err = ''; f.pick = { kind: 'stock', symbol: t, name: t }; } redrawForm(); },
  findToken: async () => {
    const f = activeForm(), a = f.address.trim(); if (!a || f.busy) return;
    f.err = ''; f.busy = true; redrawForm();
    try {
      const r = await lookupToken(f.network, a);
      f.pick = r.cgId ? { kind: 'coin', cgId: r.cgId, name: r.name, symbol: r.symbol } : { kind: 'token', network: f.network, address: a, name: r.name, symbol: r.symbol };
      if (r.pool < 50000) toast('Very little money trades in this token. It may be hard to sell.');
    } catch (e) { f.err = e.message; }
    f.busy = false; if (f === activeForm()) redrawForm();
  },
  saveEntry: submitForm,
  quick: (v, d) => { const x = S.holdings.find((y) => y.id === d.id); closeSheet(); ui.tab = 'add'; ui.f = newForm(x.bucket, { hid: x.id, action: v, pick: x.bucket === 'core' ? x : null, kind: x.kind === 'token' ? 'coin' : x.kind }); render(false); },
  edit: (v) => {
    const e = S.entries.find((x) => x.id === v), x = S.holdings.find((y) => y.id === e.hid);
    const num = (n) => String(+(n * rate()).toFixed(2));
    closeSheet();
    ui.f = newForm(x.bucket, { editId: v, hid: x.id, action: e.type, qty: x.kind === 'gold' ? String(e.w) : e.qty == null ? '' : String(e.qty), unit: e.unit || 'g', karat: e.karat || '24', total: num(e.usd), date: e.date });
    openSheet(`Edit ${x.name}`, formHTML(ui.f));
  },
  del: (v) => { const e = S.entries.find((x) => x.id === v), x = S.holdings.find((y) => y.id === e.hid); ask('Delete this entry?', `${x.name}, ${money(e.usd)} on ${dateText(e.date)}. This can't be undone.`, 'Delete entry', 'delYes', v); },
  delYes: (v) => {
    const e = S.entries.find((x) => x.id === v), next = S.entries.filter((x) => x.id !== v), x = S.holdings.find((y) => y.id === e.hid);
    const bad = checkLog(x, next);
    closeSheet();
    if (bad) return toast('A later sale depends on this buy. Delete the sale first.');
    S.entries = next;
    if (!next.some((y) => y.hid === x.id)) S.holdings = S.holdings.filter((y) => y.id !== x.id);
    snapshot(); save(); render(); toast('Entry deleted');
  },
  openGuide: () => { ui.tab = 'feed'; ui.feed = 'month'; ui.older.monthly = null; render(false); },
  feed: (v) => { ui.feed = v; render(false); if (v === 'news') { getNews(); if (newsTab() === 'stocks') getSector(); } },
  newsTab: (v) => { ui.newsTab = v; render(false); if (v === 'stocks') getSector(); else getNews(); },
  cryptoTab: (v) => { ui.cryptoTab = v; render(); },
  sector: (v) => { ui.sector = v; render(); getSector(); },
  watchStock: (v) => { addWatch(ui.sectors[ui.sector].rows[v]); render(); refresh(); },
  write: (v) => write(v),
  checkKeys: async () => {
    const box = $('#keyres'); box.innerHTML = '<p class="hint">Checking</p>';
    const r = await checkKeys({ ...S.settings, ...readKeys() });
    if (box.isConnected) box.innerHTML = r.map((x) => `<p class="hint ${x.ok ? 'up' : 'down'}">${x.ok ? `${x.name} works` : h(x.msg)}</p>`).join('');
  },
  saveSettings, export: exportBackup, import: () => $('#file').click(),
  importYes: () => { S = ui.incoming; ui.incoming = null; loadError = false; ui.f = null; ui.news = null; save(); closeSheet(); ui.tab = 'portfolio'; render(false); toast('Backup restored'); refresh(); },
  watchAdd: () => watchSheet(),
  watchSave: () => { addWatch(ui.watchPick.pick); closeSheet(); render(); refresh(); },
  watchCoin: (v, d) => { addWatch(ui.news[d.from][v]); render(); refresh(); },
  unwatch: (v) => { S.watch = S.watch.filter((w) => priceKey(w) !== v); save(); render(); toast('Removed from watchlist'); },
  ideaWatch: (v) => ideaTo(v, 'watch'), ideaBuy: (v) => ideaTo(v, 'buy'),
  about: (v, d) => openAbout(assetFrom(d.from, v)),
  aboutWrite: () => ui.about && writeAboutFor(ui.about),
  aboutWatch: () => { if (!ui.about) return; addWatch(ui.about.asset); drawAbout(ui.about); refresh(); },
};
function addWatch({ kind, symbol, name, cgId, network, address }) {
  const w = { kind, symbol, name, ...(cgId ? { cgId } : {}), ...(address ? { network, address } : {}) };
  if (isWatched(w)) return toast('Already on your watchlist');
  S.watch.push(w); save(); toast('Added to watchlist');
}
/* Coins share tickers, so an idea always goes through a search where the person confirms which coin it is. */
function ideaTo(id, where) {
  const i = S.ideas.find((x) => x.id === id), pick = i.kind === 'stock' ? { kind: 'stock', symbol: i.symbol, name: i.name } : null;
  if (where === 'watch' && pick) { addWatch(pick); render(); refresh(); return; }
  const over = { kind: i.kind, pick, q: pick ? '' : i.name };
  if (where === 'watch') watchSheet(over);
  else {
    const bucket = i.kind === 'stock' && i.bucket === 'core' ? 'moon' : i.bucket === 'index' && i.kind === 'coin' ? 'moon' : i.bucket;
    const core = bucket === 'core' ? { BTC: ['bitcoin', 'Bitcoin'], ETH: ['ethereum', 'Ether'] }[i.symbol] : null;
    ui.tab = 'add'; ui.f = newForm(bucket === 'core' && !core ? 'moon' : bucket, core ? { pick: { kind: 'coin', cgId: core[0], name: core[1], symbol: i.symbol } } : over); render(false);
    if (core) return;
  }
  if (!pick) acts.search();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) acts[b.dataset.act]?.(b.dataset.v, b.dataset);
});
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.f) { const f = activeForm(); f[t.dataset.f] = t.value; const el = $('#each'); if (el && f === ui.f) el.textContent = eachText(f); }
  if (t.dataset.target) sumTargets();
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if ('re' in t.dataset) { const f = activeForm(); Object.assign(f, { pick: null, action: 'in', err: '' }); redrawForm(); }
  if ('amount' in t.dataset) { const n = parseNum(t.value); ui.amount = n > 0 ? n / rate() : null; render(); }
  if ('emergency' in t.dataset) { S.emergency = t.checked; save(); render(); }
  if (t.dataset.past) { ui.older[t.dataset.past] = t.value; render(false); }
  if (t.id === 'file' && t.files[0]) t.files[0].text().then((x) => {
    ui.incoming = readBackup(x);
    const keep = S.settings; for (const k of ['finnhub', 'coingecko', 'claude']) if (!ui.incoming.settings[k]) ui.incoming.settings[k] = keep[k];
    ask('Replace what\'s here?', `The backup has ${ui.incoming.entries.length} log entries. It replaces the ${S.entries.length} on this phone.`, 'Restore backup', 'importYes');
  }).catch(() => { closeSheet(); toast('That file isn\'t a Sanfour backup, or it\'s damaged.'); });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.sheet) closeSheet();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role=button][data-act]')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Enter' && e.target.id === 'q') { e.target.blur(); acts.search(); }
});
let w0 = innerWidth;
addEventListener('resize', () => { if (innerWidth !== w0) { w0 = innerWidth; if (ui.tab === 'portfolio') drawChart(); } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { softRender(); wake(); } });

render(false);
wake();
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
