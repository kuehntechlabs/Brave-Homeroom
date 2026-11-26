"use strict";
/* News + markets rows: topic rows merged from RSS/Atom/JSON feeds, plus ETF chart tiles.
   Loaded before newtab.js; uses its helpers (card, ago, hue, empty, cached) at call time. */
/* global el, hasChrome, favicon, hostOf, store, card, ago, hue, empty, cached, orQuery */

const NEWS_TTL = 15 * 60 * 1000, MARKET_TTL = 30 * 60 * 1000;
const PER_SOURCE = 5, NEWS_MAX = 20;

const gnews = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=de&gl=DE&ceid=DE:de`;
const tsSearch = (q) => `https://www.tagesschau.de/api2u/search/?searchText=${encodeURIComponent(q)}&pageSize=8`;

/* ---------- topic definitions (feeds per row) ---------- */
const TOPICS = {
  re: (c) => (c.tags.length ? [
    { name: "Google News", url: gnews(orQuery(c.tags)), kind: "rss", max: 12 },
    ...c.tags.slice(0, 2).map((t) => ({ name: "tagesschau", url: tsSearch(t), kind: "ts", max: 4 }))
  ] : []),
  ai: () => [
    { name: "The Decoder", url: "https://the-decoder.de/feed/", kind: "rss" },
    { name: "Simon Willison", url: "https://simonwillison.net/atom/everything/", kind: "rss" },
    { name: "Hacker News", url: "https://hnrss.org/frontpage?points=150&q=AI", kind: "rss" },
    { name: "OpenAI", url: "https://openai.com/news/rss.xml", kind: "rss", max: 3 },
    { name: "Anthropic", url: gnews("Anthropic Claude"), kind: "rss", max: 3 },
    { name: "HF Papers", url: "https://huggingface.co/api/daily_papers", kind: "hf", max: 3 }
  ],
  mk: (c) => (c.tags.length ? [{ name: "Google News", url: gnews(orQuery(c.tags)), kind: "rss", max: NEWS_MAX }] : []),
  cu: (c) => (c.url ? [{ name: hostOf(c.url), url: c.url, kind: "rss", max: NEWS_MAX }]
    : c.tags.length ? [{ name: "Google News", url: gnews(orQuery(c.tags)), kind: "rss", max: NEWS_MAX }] : [])
};

/* ---------- RSS / Atom parsing (DOMParser; namespaced tags matched by local name) ---------- */
const kids = (n, ...names) => [...n.children].filter((k) => names.includes(k.localName) || names.includes(k.nodeName));
const txt = (n, ...names) => kids(n, ...names)[0]?.textContent.trim() ?? "";
const firstImg = (html) => (html.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || "";
const stripTags = (s) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

function feedImage(n) {
  for (const m of kids(n, "media:content", "media:thumbnail", "enclosure", "thumbnail")) {
    const url = m.getAttribute("url"), type = m.getAttribute("type") || "", medium = m.getAttribute("medium") || "";
    if (url && (m.localName === "thumbnail" || /^image\//.test(type) || medium === "image" || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(url))) return url;
  }
  const g = kids(n, "media:group")[0];
  if (g) { const img = feedImage(g); if (img) return img; }
  return firstImg(txt(n, "content:encoded", "description", "summary", "content"));
}

function parseFeed(text, feed) {
  const doc = new DOMParser().parseFromString(text, "text/xml");
  if (doc.querySelector("parsererror")) throw new Error(`bad feed ${feed.url}`);
  return [...doc.querySelectorAll("item, entry")].map((n) => {
    const atomLink = kids(n, "link").find((l) => l.getAttribute("href") && (l.getAttribute("rel") || "alternate") === "alternate");
    const url = atomLink?.getAttribute("href") || txt(n, "link") || txt(n, "guid");
    let title = stripTags(txt(n, "title"));
    let source = feed.name, site = url;
    const src = kids(n, "source")[0]; // Google News: <source url="https://www.faz.net">FAZ</source>
    if (src) {
      source = src.textContent.trim() || source;
      site = src.getAttribute("url") || site;
      if (title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    }
    const desc = txt(n, "description", "summary");
    const points = (desc.match(/Points:\s*(\d+)/) || [])[1]; // hnrss
    return {
      title, url, source, site,
      date: txt(n, "pubDate", "published", "updated", "dc:date", "date"),
      img: feedImage(n),
      extra: points ? `▲ ${points}` : ""
    };
  }).filter((i) => i.title && /^https?:/.test(i.url));
}

function parseTsSearch(data) {
  return (data.searchResults || [])
    .filter((n) => n.title && n.type !== "video" && (n.detailsweb || n.shareURL))
    .map((n) => ({
      title: n.title, url: n.detailsweb || n.shareURL, source: "tagesschau", site: "https://www.tagesschau.de/",
      date: n.date, img: n.teaserImage?.imageVariants?.["16x9-512"] || "", extra: n.topline || ""
    }));
}

function parseHfPapers(data) {
  return [...data].sort((a, b) => (b.paper?.upvotes || 0) - (a.paper?.upvotes || 0)).map((p) => ({
    title: p.title || p.paper?.title, url: `https://huggingface.co/papers/${p.paper?.id}`,
    source: "HF Papers", site: "https://huggingface.co/", date: p.publishedAt,
    img: p.thumbnail || "", extra: `▲ ${p.paper?.upvotes ?? 0}`
  }));
}

/* ---------- fetching + merging ---------- */
async function fetchFeed(feed) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(feed.url, { signal: ctrl.signal, credentials: "omit" });
    if (!res.ok) throw new Error(`${feed.url} ${res.status}`);
    const items = feed.kind === "ts" ? parseTsSearch(await res.json())
      : feed.kind === "hf" ? parseHfPapers(await res.json())
      : parseFeed(await res.text(), feed);
    return items.slice(0, feed.max ?? PER_SOURCE);
  } finally { clearTimeout(timer); }
}

const titleKey = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 60);

async function loadNews(feeds) {
  const results = await Promise.allSettled(feeds.map(fetchFeed));
  if (results.every((r) => r.status === "rejected")) throw new Error("all feeds failed");
  const seen = new Set();
  const items = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []))
    .filter((i) => { const k = titleKey(i.title); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    .slice(0, NEWS_MAX);
  return { state: "ok", items };
}

/* news card: article image, or the source's favicon + name on a tinted tile */
function newsCard(i) {
  const sub = [i.date ? ago(i.date) : "", i.extra].filter(Boolean).join(" · ");
  if (i.img) return card({ url: i.url, img: i.img, title: i.title, over: i.source, sub });
  const c = card({ url: i.url, img: "", title: i.title, over: i.source, sub });
  const frame = c.querySelector(".frame");
  frame.classList.add("src");
  frame.style.backgroundColor = `hsl(${hue(i.source)} 35% 22%)`;
  // Brave's favicon cache only knows sites you've visited, so ask DuckDuckGo's icon service instead
  const host = hostOf(i.site);
  frame.replaceChildren(el("img", { src: host ? `https://icons.duckduckgo.com/ip3/${host}.ico` : favicon(i.site), alt: "" }), el("span", {}, i.source));
  return c;
}

function renderNewsInto(strip, d, fallback) {
  const extras = strip._prefix || [];
  if (d.state !== "ok" || !d.items.length) {
    if (extras.length) return strip.replaceChildren(...extras);
    return empty(strip, "Couldn't load this feed right now.", fallback?.text, fallback?.href);
  }
  strip.replaceChildren(...extras, ...d.items.map(newsCard));
}

/* simple stable hash, so a changed query gets its own cache entry */
function hashStr(s) { let h = 5381; for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h.toString(36); }

function loadTopic(id, cfg, fallback) {
  const feeds = TOPICS[id](cfg[id]);
  const strip = document.getElementById(id);
  if (!feeds.length) return empty(strip, "Add keywords in ⚙ → News.");
  const key = `cache_news_${id}_${hashStr(feeds.map((f) => f.url).join("|"))}`;
  return cached(key, () => loadNews(feeds), (d) => renderNewsInto(strip, d, fallback), NEWS_TTL);
}

/* ---------- markets: ETF chart tiles (Yahoo Finance chart API, unofficial) ---------- */
const TICKER_NAMES = {
  "EUNL.DE": "MSCI World", "IWDA.AS": "MSCI World", "IWDA.L": "MSCI World", "URTH": "MSCI World",
  "IS3N.DE": "MSCI EM IMI", "EIMI.L": "MSCI EM IMI", "EIMI.AS": "MSCI EM IMI",
  "XMME.DE": "MSCI EM", "EEM": "MSCI EM", "VWCE.DE": "FTSE All-World", "^GSPC": "S&P 500", "^GDAXI": "DAX"
};
const RANGE = {
  "1mo": { interval: "1d", label: "1M" }, "6mo": { interval: "1d", label: "6M" },
  "1y": { interval: "1d", label: "1Y" }, "5y": { interval: "1wk", label: "5Y" }
};
/* Yahoo symbol search (name, ticker or ISIN) for the settings picker */
const QUOTE_TYPES = new Set(["ETF", "EQUITY", "INDEX", "MUTUALFUND", "CRYPTOCURRENCY", "CURRENCY", "FUTURE"]);
async function searchTickers(q) {
  const res = await fetch(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0&listsCount=0&lang=de-DE&region=DE`, { credentials: "omit" });
  if (!res.ok) throw new Error(`search ${res.status}`);
  return ((await res.json()).quotes || [])
    .filter((x) => x.symbol && QUOTE_TYPES.has(x.quoteType))
    .map((x) => ({ sym: x.symbol, name: x.longname || x.shortname || x.symbol, exch: x.exchDisp || "", type: x.typeDisp || x.quoteType }));
}

async function loadQuote({ sym, name }, range) {
  const r = RANGE[range] || RANGE["1y"];
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=${range}&interval=${r.interval}`, { credentials: "omit" });
  if (!res.ok) throw new Error(`${sym} ${res.status}`);
  const d = (await res.json())?.chart?.result?.[0];
  if (!d) throw new Error(`${sym} no data`);
  const closes = d.indicators?.quote?.[0]?.close || [];
  const pts = (d.timestamp || []).map((t, i) => [t, closes[i]]).filter(([, v]) => v != null);
  const m = d.meta;
  const price = m.regularMarketPrice ?? pts.at(-1)?.[1];
  return {
    sym, name: TICKER_NAMES[sym] || name || m.shortName || sym, longName: m.longName || name || m.shortName || sym,
    currency: m.currency, exchange: m.fullExchangeName || m.exchangeName || "",
    price, day: m.regularMarketChangePercent ?? null,
    period: pts.length ? (price / pts[0][1] - 1) * 100 : null,
    time: m.regularMarketTime, pts: pts.map(([, v]) => v), range
  };
}

async function loadMarkets(tickers, range) {
  const results = await Promise.allSettled(tickers.map((t) => loadQuote(t, range)));
  const quotes = results.map((r, i) => (r.status === "fulfilled" ? r.value : { sym: tickers[i].sym, error: true }));
  if (quotes.every((q) => q.error)) throw new Error("no quotes");
  return { state: "ok", quotes };
}

const pct = (v) => (v == null ? "–" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`);
const SVGNS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs) => { const n = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };

function sparkline(values, up) {
  const W = 232, H = 64, P = 2;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const xy = values.map((v, i) => [P + (i / Math.max(values.length - 1, 1)) * (W - 2 * P), P + (1 - (v - min) / span) * (H - 2 * P)]);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const color = up ? "var(--up)" : "var(--down)";
  const id = `g${Math.random().toString(36).slice(2, 8)}`;
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", class: "spark", "aria-hidden": "true" });
  const grad = svg("linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 });
  grad.append(svg("stop", { offset: "0", "stop-color": color, "stop-opacity": ".35" }), svg("stop", { offset: "1", "stop-color": color, "stop-opacity": "0" }));
  const defs = svg("defs", {}); defs.append(grad);
  s.append(defs,
    svg("path", { d: `${line}L${W - P},${H}L${P},${H}Z`, fill: `url(#${id})` }),
    svg("path", { d: line, fill: "none", stroke: color, "stroke-width": "1.8", "vector-effect": "non-scaling-stroke", "stroke-linejoin": "round" }));
  return s;
}

function quoteTile(q) {
  const href = `https://finance.yahoo.com/quote/${encodeURIComponent(q.sym)}`;
  if (q.error) {
    return el("a", { class: "tile card quote", href, "aria-label": q.sym },
      el("div", { class: "frame qframe" }, el("div", { class: "q-name" }, q.sym), el("div", { class: "q-na" }, "No data")),
      el("div", { class: "meta" }, el("div", { class: "t" }, q.sym), el("div", { class: "s" }, "Check the ticker symbol")));
  }
  const up = (q.period ?? 0) >= 0;
  const price = q.price.toLocaleString("de-DE", { style: "currency", currency: q.currency || "EUR" });
  const when = q.time ? new Date(q.time * 1000).toLocaleString("de-DE", { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "";
  return el("a", { class: "tile card quote", href, "aria-label": `${q.name} ${price}` },
    el("div", { class: "frame qframe" },
      el("div", { class: "q-head" },
        el("span", { class: "q-name" }, q.name),
        el("span", { class: `q-day ${(q.day ?? 0) >= 0 ? "up" : "down"}` }, pct(q.day))),
      el("div", { class: "q-price" }, price),
      q.pts.length > 1 ? sparkline(q.pts, up) : null),
    el("div", { class: "meta" },
      el("div", { class: "over" }, `${q.sym} · ${q.exchange}`),
      el("div", { class: "t" }, q.longName),
      el("div", { class: "s" }, el("span", { class: up ? "up" : "down" }, `${RANGE[q.range]?.label || ""} ${pct(q.period)}`), when ? ` · ${when}` : "")));
}

/* markets row = chart tiles first, then market news */
function loadMarketRow(c) {
  const strip = document.getElementById("mk");
  const tickers = c.tickers.slice(0, 8);
  strip._prefix = [];
  const renderQuotes = (d) => {
    strip._prefix = d.state === "ok" ? d.quotes.map(quoteTile) : [];
    const news = [...strip.querySelectorAll(".card:not(.quote)")];
    strip.replaceChildren(...strip._prefix, ...news);
  };
  // both renders keep each other's tiles: charts always first, news after them
  if (tickers.length) cached(`cache_mk_${hashStr(tickers.map((t) => t.sym).join(",") + c.range)}`, () => loadMarkets(tickers, c.range), renderQuotes, MARKET_TTL);
  if (c.tags.length) loadTopic("mk", { mk: c }, { text: "Open Google News", href: "https://news.google.com/" });
  else if (!tickers.length) empty(strip, "Add tickers or keywords in ⚙.");
}
