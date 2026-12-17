// Sanfour: the arithmetic. No screen or network code in here.

export const SAR = 3.75;
export const OZ_GRAMS = 31.1034768;

// Order is fixed: each bucket keeps its colour everywhere.
export const BUCKETS = [
  { id: 'index', name: 'Index fund', short: 'Index' },
  { id: 'core', name: 'Bitcoin and Ether', short: 'BTC/ETH' },
  { id: 'moon', name: 'Moonshots', short: 'Moonshots' },
  { id: 'gold', name: 'Gold', short: 'Gold' },
  { id: 'agent', name: 'Trading agent', short: 'Agent' },
];
export const bucketName = (id) => (BUCKETS.find((b) => b.id === id) || {}).name || id;

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- dates (always the phone's local day) ---------- */
export const iso = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromIso = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (s, n) => {
  const d = fromIso(s);
  d.setDate(d.getDate() + n);
  return iso(d);
};
const daysInMonth = (d) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
export const isLastSaturday = (s) => {
  const d = fromIso(s);
  return d.getDay() === 6 && d.getDate() + 7 > daysInMonth(d);
};
export const latestSaturday = (s) => addDays(s, -((fromIso(s).getDay() + 1) % 7));
export const latestLastSaturday = (s) => {
  let x = latestSaturday(s);
  while (!isLastSaturday(x)) x = addDays(x, -7);
  return x;
};
export const monthAfter = (s) => {
  const d = fromIso(s);
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
};

/* Which brief is due today, if any. Bigger replaces smaller; missed ones catch up. */
export function dueBrief(today, briefs, start, on = { daily: true, weekly: true, monthly: true }) {
  if (!start) return null;
  const has = (kinds, since) => briefs.some((b) => kinds.includes(b.kind) && b.date >= since);
  const lastSat = latestLastSaturday(today);
  if (on.monthly && lastSat >= start && !has(['monthly'], lastSat)) return { kind: 'monthly', anchor: lastSat };
  const sat = latestSaturday(today);
  if (on.weekly && sat >= start && !has(['weekly', 'monthly'], sat)) return { kind: 'weekly', anchor: sat };
  if (on.daily && !has(['daily', 'weekly', 'monthly'], today)) return { kind: 'daily', anchor: today };
  return null;
}

/* ---------- numbers typed on any keyboard ---------- */
export function parseNum(raw) {
  if (typeof raw === 'number') return raw;
  let s = String(raw ?? '').trim();
  s = s.replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, (c) => c.charCodeAt(0) - 0x6f0);
  s = s.replace(/٫/g, '.').replace(/[٬\s$]/g, '');
  if (s.includes(',')) {
    const one = s.split(',').length === 2 && !s.includes('.');
    const tail = s.split(',')[1] || '';
    const head = s.split(',')[0];
    s = one && (tail.length !== 3 || head === '0' || head === '') ? s.replace(',', '.') : s.replace(/,/g, '');
  }
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}

/* ---------- holdings ---------- */
export const isMarked = (h) => h.kind === 'private' || h.kind === 'agent'; // value entered by hand
export function priceKey(h) {
  if (h.kind === 'stock') return 's:' + h.symbol;
  if (h.kind === 'coin') return 'c:' + h.cgId;
  if (h.kind === 'token') return `t:${h.network}:${h.address}`;
  if (h.kind === 'gold') return 'c:pax-gold';
  return null;
}
export const sortEntries = (list) =>
  [...list].sort((a, b) => (a.date === b.date ? (a.at || 0) - (b.at || 0) : a.date < b.date ? -1 : 1));

const DAY = 864e5;

export function calcHolding(h, allEntries, prices, now = Date.now()) {
  const today = iso(new Date(now));
  const list = sortEntries(allEntries.filter((e) => e.hid === h.id));
  const r = { h, qty: 0, ins: 0, outs: 0, value: 0, move: 0, price: null, atCost: false, markDate: null, count: list.length };

  if (isMarked(h)) {
    for (const e of list) {
      if (e.type === 'in') { r.ins += e.usd; r.value += e.usd; }
      else if (e.type === 'out') { r.outs += e.usd; r.value = Math.max(0, r.value - e.usd); }
      else if (e.type === 'mark') { r.value = e.usd; r.markDate = e.date; }
    }
  } else {
    let inToday = 0, outToday = 0, qtyStart = 0;
    for (const e of list) {
      const sign = e.type === 'in' ? 1 : -1;
      r.qty += sign * e.qty;
      if (sign > 0) r.ins += e.usd; else r.outs += e.usd;
      if (e.date >= today) { if (sign > 0) inToday += e.usd; else outToday += e.usd; }
      else qtyStart += sign * e.qty;
    }
    if (Math.abs(r.qty) < 1e-10) r.qty = 0;
    const p = prices[priceKey(h)];
    if (p && p.p > 0) {
      r.price = p.p;
      r.value = r.qty * p.p;
      // Past-day move. A stock quote older than a day (weekend, holiday) counts as no move.
      if (p.chg != null && now - p.t < DAY) {
        const prev = p.p / (1 + p.chg / 100);
        r.move = r.value - qtyStart * prev - inToday + outToday;
        r.chg = p.chg;
      }
    } else if (r.qty > 0) {
      r.atCost = true;
      r.value = Math.max(0, r.ins - r.outs);
    }
  }
  r.gain = r.value + r.outs - r.ins;
  r.pct = r.ins > 0 ? (r.gain / r.ins) * 100 : 0;
  return r;
}

export function calcAll(state, now = Date.now()) {
  const rows = state.holdings.map((h) => calcHolding(h, state.entries, state.prices, now));
  const sum = (list) => {
    const t = { value: 0, ins: 0, outs: 0, move: 0 };
    for (const r of list) for (const k of Object.keys(t)) t[k] += r[k];
    t.gain = t.value + t.outs - t.ins;
    t.pct = t.ins > 0 ? (t.gain / t.ins) * 100 : 0;
    return t;
  };
  const total = sum(rows);
  const buckets = BUCKETS.map((b) => {
    const list = rows.filter((r) => r.h.bucket === b.id);
    const t = sum(list);
    const target = Number(state.settings.targets[b.id]) || 0;
    const share = total.value > 0 ? (t.value / total.value) * 100 : 0;
    return { ...b, rows: list, ...t, target, share, gap: share - target };
  });
  const goldValue = buckets.find((b) => b.id === 'gold').value;
  return { rows, buckets, total, net: total.ins - total.outs, goldSellBack: goldValue * (1 - state.settings.goldDiscount / 100), goldValue };
}

/* A log can't sell more than was held at any point. Returns an error or null. */
export function checkLog(h, entries) {
  if (isMarked(h)) return null;
  let q = 0;
  for (const e of sortEntries(entries.filter((x) => x.hid === h.id))) {
    q += e.type === 'in' ? e.qty : -e.qty;
    if (q < -1e-9) return `That would sell more ${h.symbol || h.name} than you held on ${e.date}.`;
  }
  return null;
}

/* ---------- next deposit ---------- */
/* Half follows the target split. The other half goes to the buckets below target,
   in proportion to how far below they still are. Nothing is sold. */
export function splitDeposit(amount, buckets) {
  const sumT = buckets.reduce((s, b) => s + b.target, 0) || 1;
  const value = buckets.reduce((s, b) => s + b.value, 0);
  const after = value + amount;
  const raw = buckets.map((b) => {
    const t = b.target / sumT;
    const base = (amount / 2) * t;
    return { id: b.id, base, short: Math.max(0, t * after - b.value - base) };
  });
  const shortSum = raw.reduce((s, r) => s + r.short, 0);
  const step = amount >= 100 && amount % 5 === 0 ? 5 : 1;
  const exact = raw.map((r) => r.base + (shortSum > 0 ? (amount / 2) * (r.short / shortSum) : r.base));
  // Round to whole steps and keep the sum exact (largest remainder).
  const units = Math.round(amount / step);
  const floors = exact.map((x) => Math.floor(x / step + 1e-9));
  let left = units - floors.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x / step - floors[i], i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; left > 0 && i < order.length; i++, left--) floors[order[i][1]]++;
  return raw.map((r, i) => ({ id: r.id, amount: floors[i] * step, usual: amount * (buckets[i].target / sumT) }));
}

export function depositedIn(entries, holdings, month) {
  const out = { total: 0 };
  for (const b of BUCKETS) out[b.id] = 0;
  const by = Object.fromEntries(holdings.map((h) => [h.id, h.bucket]));
  for (const e of entries) {
    if (e.type === 'in' && e.date.startsWith(month) && by[e.hid]) { out[by[e.hid]] += e.usd; out.total += e.usd; }
  }
  return out;
}

/* ---------- history ---------- */
export function addPoint(history, day, value, net) {
  const rest = history.filter((p) => p.d !== day);
  rest.push({ d: day, v: Math.round(value * 100) / 100, n: Math.round(net * 100) / 100 });
  return rest.sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-4000);
}
/* Fall from the best gain level so far, ignoring money added or taken out. */
export function drawdown(history) {
  let peak = 0, dd = 0;
  for (const p of history) {
    if (p.n <= 0) continue;
    const idx = p.v / p.n;
    peak = Math.max(peak, idx);
    dd = peak > 0 ? 1 - idx / peak : 0;
  }
  return dd * 100;
}

/* ---------- about an asset ---------- */
/* Plain warnings worth reading before buying. f is the facts object from data.js. */
export function assetFlags(f) {
  const out = [], n = (x) => Math.abs(Math.round(x));
  if (!f) return out;
  if (f.kind === 'coin' || f.kind === 'token') {
    if (f.cap != null && f.cap < 1e8) out.push('Small: worth under $100M in total. Coins this size can halve in a week, and many end near zero.');
    else if (f.cap != null && f.cap < 1e9) out.push('Mid-sized: worth under $1B in total, so big swings are normal.');
    if (f.circ && f.max && f.circ / f.max < 0.6) out.push(`Only ${Math.round((f.circ / f.max) * 100)}% of its coins are in circulation. Coins released later (unlocks) can push the price down.`);
    if (f.kind === 'coin' && f.circ && !f.max) out.push('No maximum supply, so new coins can keep being created.');
    if (f.vol != null && f.cap && f.vol / f.cap < 0.01) out.push('Thin trading: under 1% of its value changes hands in a day. Selling could move the price against you.');
    if (f.pool != null && f.pool < 1e5) out.push(`Only about $${Math.max(1, Math.round(f.pool / 1e3))}K sits in its trading pools. It may be hard to sell.`);
    if (f.kind === 'token') out.push("Not listed on CoinGecko, so it has had less outside checking. Confirm the contract address on the project's official site.");
    if (f.athPct != null && f.athPct <= -80) out.push(`${n(f.athPct)}% below its all-time high. A past peak is no promise it gets back there.`);
  } else {
    if (f.fund) out.push('This looks like a fund. Check its yearly fee (expense ratio) and which index it follows before buying.');
    if (f.cap != null && f.cap < 2e9) out.push('A small company (under $2B), so expect bigger swings than the overall market.');
    if (f.beta != null && f.beta >= 1.5) out.push(`Beta of ${f.beta.toFixed(1)}: it has tended to move about ${f.beta.toFixed(1)} times as much as the market, both up and down.`);
    if (f.pe != null && f.pe <= 0) out.push('Not profitable over the past year.');
    else if (f.pe != null && f.pe > 60) out.push(`P/E of ${Math.round(f.pe)}: the price assumes a lot of future growth.`);
  }
  if (f.d30 != null && Math.abs(f.d30) >= 40) out.push(`${f.d30 > 0 ? 'Up' : 'Down'} ${n(f.d30)}% in the past month: very volatile.`);
  else if (f.y1 != null && Math.abs(f.y1) >= 70) out.push(`${f.y1 > 0 ? 'Up' : 'Down'} ${n(f.y1)}% in the past year: very volatile.`);
  return out;
}
