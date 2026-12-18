// Sanfour: prices, news and search. Every outside address the app talks to, except Claude, is here.
import { priceKey, iso, addDays } from './core.js';

const FH = 'https://finnhub.io/api/v1';
const CG = 'https://api.coingecko.com/api/v3';
const GT = 'https://api.geckoterminal.com/api/v2';

export const NETWORKS = [
  ['eth', 'Ethereum'], ['solana', 'Solana'], ['base', 'Base'], ['bsc', 'BNB Chain'], ['arbitrum', 'Arbitrum'],
  ['polygon_pos', 'Polygon'], ['avax', 'Avalanche'], ['sui-network', 'Sui'], ['ton', 'TON'], ['tron', 'Tron'],
];

async function getJSON(url, service) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  let res;
  try {
    res = await fetch(url, { signal: ctl.signal });
  } catch {
    throw new Error(`${service} could not be reached. Check your connection and refresh.`);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) throw new Error(`${service} refused the request. Check its key in Settings.`);
  if (res.status === 429) throw new Error(`${service}'s limit was reached. Wait a minute, then refresh.`);
  if (!res.ok) throw new Error(`${service} returned an error (${res.status}).`);
  try { return await res.json(); } catch { throw new Error(`${service} sent something unreadable.`); }
}

const fh = (s, path) => getJSON(`${FH}${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(s.finnhub)}`, 'Finnhub');
const cg = (s, path) =>
  getJSON(`${CG}${path}${s.coingecko ? (path.includes('?') ? '&' : '?') + 'x_cg_demo_api_key=' + encodeURIComponent(s.coingecko) : ''}`, 'CoinGecko');

/* ---------- prices ---------- */
export async function quoteStock(s, symbol) {
  const q = await fh(s, `/quote?symbol=${encodeURIComponent(symbol)}`);
  if (!q || !q.c) throw new Error(`No US price found for ${symbol}.`);
  return { p: q.c, chg: q.dp ?? null, t: q.t ? q.t * 1000 : Date.now() };
}
export async function quoteCoins(s, ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 200) {
    const list = await cg(s, `/coins/markets?vs_currency=usd&per_page=250&ids=${encodeURIComponent(ids.slice(i, i + 200).join(','))}`);
    for (const c of list) if (c.current_price) out['c:' + c.id] = { p: c.current_price, chg: c.price_change_percentage_24h ?? null, t: Date.now() };
  }
  return out;
}
export async function lookupToken(network, address) {
  const j = await getJSON(`${GT}/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(address)}`, 'GeckoTerminal');
  const a = j?.data?.attributes;
  if (!a) throw new Error('No token found at that address on that network.');
  return { name: a.name, symbol: (a.symbol || '').toUpperCase(), cgId: a.coingecko_coin_id || null, p: Number(a.price_usd) || 0, pool: Number(a.total_reserve_in_usd) || 0,
    cap: Number(a.market_cap_usd) || null, fdv: Number(a.fdv_usd) || null, vol: Number(a.volume_usd?.h24) || null };
}

/* Prices everything held, watched or named as an idea. Keeps the last known price when a service fails. */
export async function refreshPrices(state) {
  const s = state.settings;
  const keys = new Set();
  for (const h of state.holdings) { const k = priceKey(h); if (k) keys.add(k); }
  for (const w of state.watch) keys.add(priceKey(w));
  const cutoff = addDays(iso(), -120);
  for (const i of state.ideas.filter((x) => x.key && x.date >= cutoff).slice(-25)) keys.add(i.key);

  const prices = {}, errors = new Set();
  const stocks = [...keys].filter((k) => k.startsWith('s:'));
  const coins = [...keys].filter((k) => k.startsWith('c:'));
  const tokens = [...keys].filter((k) => k.startsWith('t:'));
  const jobs = [];
  if (coins.length) jobs.push(quoteCoins(s, coins.map((k) => k.slice(2))).then((r) => Object.assign(prices, r)));
  if (stocks.length && !s.finnhub) errors.add('Stocks need a Finnhub key to get prices. Add it in Settings.');
  else for (const k of stocks) jobs.push(quoteStock(s, k.slice(2)).then((q) => { prices[k] = q; }));
  for (const k of tokens) {
    const [, net, ...addr] = k.split(':');
    jobs.push(lookupToken(net, addr.join(':')).then((q) => { if (q.p) prices[k] = { p: q.p, chg: null, t: Date.now() }; }));
  }
  for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') errors.add(r.reason.message);
  return { prices, errors: [...errors], asked: keys.size, got: Object.keys(prices).length };
}

/* ---------- search ---------- */
export async function searchStocks(s, q) {
  const j = await fh(s, `/search?exchange=US&q=${encodeURIComponent(q)}`);
  return (j.result || []).slice(0, 8).map((r) => ({ kind: 'stock', symbol: r.symbol, name: titleCase(r.description || r.symbol), type: r.type }));
}
export async function searchCoins(s, q) {
  const j = await cg(s, `/search?query=${encodeURIComponent(q)}`);
  return (j.coins || []).slice(0, 8).map((c) => ({ kind: 'coin', cgId: c.id, symbol: (c.symbol || '').toUpperCase(), name: c.name, rank: c.market_cap_rank }));
}
const titleCase = (t) => (t === t.toUpperCase() ? t.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Etf|Usd|Adr|Reit|Us|Ai|Msci|Ftse|Nyse|Spdr|Plc|Ii|Iii)\b/g, (w) => w.toUpperCase()) : t);

/* ---------- news ---------- */
const tidyNews = (list, tag) =>
  (Array.isArray(list) ? list : [])
    .filter((n) => n.headline && /^https?:/.test(n.url))
    .map((n) => ({ id: String(n.id || n.url), head: n.headline, src: n.source || '', url: n.url, t: (n.datetime || 0) * 1000, tag }));

export async function loadNews(state) {
  const s = state.settings;
  const out = { t: Date.now(), mine: [], crypto: [], trending: [], moonTrend: [], small: [], week: [], drops: [], errors: [] };
  const errors = new Set();
  const run = (p) => p.catch((e) => { errors.add(e.message); });
  const jobs = [];
  if (s.finnhub) {
    const symbols = [...new Set([...state.holdings, ...state.watch].filter((h) => h.kind === 'stock').map((h) => h.symbol))].slice(0, 12);
    const to = iso(), from = addDays(to, -5);
    for (const sym of symbols)
      jobs.push(run(fh(s, `/company-news?symbol=${encodeURIComponent(sym)}&from=${from}&to=${to}`).then((l) => out.mine.push(...tidyNews(l, sym).slice(0, 4)))));
    jobs.push(run(fh(s, '/news?category=crypto').then((l) => { out.crypto = tidyNews(l).slice(0, 8); })));
  } else errors.add('Headlines need a Finnhub key. Add it in Settings.');

  // CoinGecko's free limit is tight, so these go one after the other.
  jobs.push(run((async () => {
    const t = await cg(s, '/search/trending');
    out.trending = (t.coins || []).slice(0, 8).map(({ item: c }) => ({
      kind: 'coin', cgId: c.id, symbol: (c.symbol || '').toUpperCase(), name: c.name, rank: c.market_cap_rank,
      p: c.data?.price, chg: c.data?.price_change_percentage_24h?.usd ?? null,
    }));
    out.moonTrend = out.trending.filter((c) => !c.rank || c.rank > 150);
    const m = await cg(s, '/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=2&price_change_percentage=7d');
    const small = m
      .filter((c) => c.market_cap >= 1e7 && c.market_cap <= 3e8 && c.total_volume >= 5e5 && c.price_change_percentage_24h != null)
      .map((c) => ({ kind: 'coin', cgId: c.id, symbol: c.symbol.toUpperCase(), name: c.name, rank: c.market_cap_rank, p: c.current_price, chg: c.price_change_percentage_24h, w: c.price_change_percentage_7d_in_currency ?? null, cap: c.market_cap }));
    out.small = [...small].sort((a, b) => b.chg - a.chg).filter((c) => c.chg > 0).slice(0, 8);
    out.week = small.filter((c) => c.w > 0).sort((a, b) => b.w - a.w).slice(0, 6);
    out.drops = [...small].sort((a, b) => a.chg - b.chg).filter((c) => c.chg < 0).slice(0, 5);
  })()));
  await Promise.all(jobs);

  const held = state.holdings.filter((h) => h.kind === 'coin').map((h) => [h.name, h.symbol]);
  for (const n of out.crypto) {
    const hit = held.find(([name, sym]) => new RegExp(`\\b(${esc(name)}|${esc(sym)})\\b`, 'i').test(n.head));
    if (hit) out.mine.push({ ...n, tag: hit[1] });
  }
  const seen = new Set();
  out.mine = out.mine.sort((a, b) => b.t - a.t).filter((n) => !seen.has(n.url) && seen.add(n.url)).slice(0, 12);
  out.errors = [...errors];
  return out;
}
const esc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* ---------- key check (Settings) ---------- */
export async function checkKeys(s) {
  const tests = [];
  if (s.finnhub) tests.push(['Finnhub', quoteStock(s, 'AAPL')]);
  tests.push(['CoinGecko', cg(s, '/ping')]);
  if (s.claude)
    tests.push(['Claude', fetch('https://api.anthropic.com/v1/models?limit=1', {
      headers: { 'x-api-key': s.claude, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    }).catch(() => { throw new Error('Claude could not be reached.'); }).then((r) => { if (!r.ok) throw new Error(r.status === 401 ? 'Claude did not accept the key.' : `Claude returned an error (${r.status}).`); })]);
  const done = await Promise.allSettled(tests.map((t) => t[1]));
  return tests.map(([name], i) => ({ name, ok: done[i].status === 'fulfilled', msg: done[i].reason?.message }));
}

/* ---------- facts for the "about" panel ---------- */
const plain = (html) => {
  if (!html) return '';
  const t = new DOMParser().parseFromString(String(html), 'text/html').body.textContent || '';
  const s = t.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return s.length > 1500 ? s.slice(0, 1500).replace(/\s+\S*$/, '') + '…' : s;
};
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const noise = /Ecosystem|Portfolio|Index|Native$|Holdings|Launchpad|Binance|Coinbase|Alpha/i;

export async function coinInfo(s, id) {
  const j = await cg(s, `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`);
  const m = j.market_data || {}, u = (o) => num(o?.usd);
  const web = (j.links?.homepage || []).find((x) => /^https?:/.test(x || ''));
  return {
    kind: 'coin', name: j.name, symbol: (j.symbol || '').toUpperCase(), rank: num(j.market_cap_rank),
    cats: (j.categories || []).filter((c) => c && !noise.test(c)).slice(0, 4), about: plain(j.description?.en),
    web: web || null, paper: /^https?:/.test(j.links?.whitepaper || '') ? j.links.whitepaper : null, born: j.genesis_date || null, chain: j.asset_platform_id || null,
    price: u(m.current_price), cap: u(m.market_cap), fdv: u(m.fully_diluted_valuation), vol: u(m.total_volume),
    circ: num(m.circulating_supply), max: num(m.max_supply), ath: u(m.ath), athPct: u(m.ath_change_percentage), athDate: m.ath_date?.usd || null,
    d1: num(m.price_change_percentage_24h), d7: num(m.price_change_percentage_7d), d30: num(m.price_change_percentage_30d), y1: num(m.price_change_percentage_1y),
  };
}
export async function stockInfo(s, symbol) {
  const sym = encodeURIComponent(symbol);
  const [p, m, q] = await Promise.all([fh(s, `/stock/profile2?symbol=${sym}`), fh(s, `/stock/metric?symbol=${sym}&metric=all`).catch(() => ({})), quoteStock(s, symbol).catch(() => null)]);
  const x = m?.metric || {};
  if (!p?.name && !q) throw new Error(`No US listing found for ${symbol}.`);
  return {
    kind: 'stock', symbol, name: p?.name || symbol, fund: !p?.name, industry: p?.finnhubIndustry && p.finnhubIndustry !== 'N/A' ? p.finnhubIndustry : null, country: p?.country || null, exchange: p?.exchange || null,
    ipo: p?.ipo || null, cap: num(p?.marketCapitalization) ? p.marketCapitalization * 1e6 : null, web: /^https?:/.test(p?.weburl || '') ? p.weburl : null,
    price: q?.p ?? null, d1: q?.chg ?? null, hi52: num(x['52WeekHigh']), lo52: num(x['52WeekLow']), y1: num(x['52WeekPriceReturnDaily']),
    pe: num(x.peTTM) ?? num(x.peBasicExclExtraTTM), beta: num(x.beta), div: num(x.dividendYieldIndicatedAnnual), growth: num(x.revenueGrowthTTMYoy), margin: num(x.netProfitMarginTTM),
  };
}
export async function tokenInfo(network, address) {
  const r = await lookupToken(network, address);
  return { kind: 'token', name: r.name, symbol: r.symbol, network, address, price: r.p || null, cap: r.cap, fdv: r.fdv, vol: r.vol, pool: r.pool };
}

/* ---------- stocks by industry ---------- */
/* A handful of large US-listed names per area. A sample, not the whole industry. */
export const SECTORS = [
  { id: 'markets', chip: 'Markets', name: 'the main markets', list: [['SPY', 'S&P 500 fund'], ['QQQ', 'Nasdaq 100 fund'], ['DIA', 'Dow Jones fund'], ['IWM', 'Small US companies fund']] },
  { id: 'ai', chip: 'AI', name: 'AI', list: [['NVDA', 'Nvidia'], ['AMD', 'AMD'], ['AVGO', 'Broadcom'], ['TSM', 'TSMC'], ['PLTR', 'Palantir'], ['MSFT', 'Microsoft']] },
  { id: 'tech', chip: 'Tech', name: 'tech', list: [['AAPL', 'Apple'], ['GOOGL', 'Alphabet (Google)'], ['AMZN', 'Amazon'], ['META', 'Meta'], ['TSLA', 'Tesla'], ['ORCL', 'Oracle']] },
  { id: 'health', chip: 'Pharma', name: 'pharma and health', list: [['LLY', 'Eli Lilly'], ['NVO', 'Novo Nordisk'], ['UNH', 'UnitedHealth'], ['MRK', 'Merck'], ['ABBV', 'AbbVie'], ['AMGN', 'Amgen']] },
  { id: 'energy', chip: 'Energy', name: 'energy', list: [['XOM', 'Exxon Mobil'], ['CVX', 'Chevron'], ['COP', 'ConocoPhillips'], ['NEE', 'NextEra Energy'], ['FSLR', 'First Solar'], ['CCJ', 'Cameco (uranium)']] },
  { id: 'commod', chip: 'Commodities', name: 'commodities', list: [['GLD', 'Gold fund'], ['SLV', 'Silver fund'], ['GDX', 'Gold miners fund'], ['USO', 'Oil fund'], ['FCX', 'Freeport-McMoRan (copper)'], ['DBA', 'Farm goods fund']] },
  { id: 'finance', chip: 'Finance', name: 'finance', list: [['JPM', 'JPMorgan Chase'], ['GS', 'Goldman Sachs'], ['V', 'Visa'], ['MA', 'Mastercard'], ['BLK', 'BlackRock'], ['BRK.B', 'Berkshire Hathaway']] },
  { id: 'consumer', chip: 'Consumer', name: 'consumer brands', list: [['WMT', 'Walmart'], ['COST', 'Costco'], ['KO', 'Coca-Cola'], ['PG', 'Procter & Gamble'], ['MCD', "McDonald's"], ['NKE', 'Nike']] },
  { id: 'defense', chip: 'Defense and space', name: 'defense and space', list: [['LMT', 'Lockheed Martin'], ['RTX', 'RTX (Raytheon)'], ['NOC', 'Northrop Grumman'], ['GD', 'General Dynamics'], ['RKLB', 'Rocket Lab']] },
  { id: 'cryptostocks', chip: 'Crypto companies', name: 'crypto companies', list: [['COIN', 'Coinbase'], ['MSTR', 'Strategy (MicroStrategy)'], ['HOOD', 'Robinhood'], ['MARA', 'MARA Holdings'], ['IBIT', 'iShares Bitcoin fund']] },
];
export async function loadSector(state, id) {
  const s = state.settings, sec = SECTORS.find((x) => x.id === id) || SECTORS[0];
  const out = { t: Date.now(), rows: [], news: [], errors: [] };
  if (!s.finnhub) { out.errors.push('Stock prices and headlines need a Finnhub key. Add it in Settings.'); return out; }
  const errors = new Set(), keep = (e) => { if (!/^No US price/.test(e.message)) errors.add(e.message); };
  const to = iso(), from = addDays(to, -3);
  const quotes = sec.list.map(([symbol, name]) => quoteStock(s, symbol).then((q) => ({ kind: 'stock', symbol, name, p: q.p, chg: q.chg, t: q.t }), (e) => { keep(e); return { kind: 'stock', symbol, name }; }));
  const news = sec.id === 'markets'
    ? [fh(s, '/news?category=general').then((l) => tidyNews(l).slice(0, 15), (e) => { keep(e); return []; })]
    : sec.list.map(([sym]) => fh(s, `/company-news?symbol=${encodeURIComponent(sym)}&from=${from}&to=${to}`).then((l) => tidyNews(l, sym).slice(0, 3), (e) => { keep(e); return []; }));
  out.rows = await Promise.all(quotes);
  const seen = new Set();
  out.news = (await Promise.all(news)).flat().sort((a, b) => b.t - a.t)
    .filter((n) => { const k = n.head.toLowerCase().slice(0, 60); if (seen.has(n.url) || seen.has(k)) return false; seen.add(n.url); seen.add(k); return true; }).slice(0, 15);
  out.errors = [...errors];
  return out;
}
