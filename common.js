"use strict";
/* Shared by the new tab page and the side panel: settings, storage, DOM + URL helpers, pinned pages. */

/* ---------- config ---------- */
const DEFAULT_CFG = {
  yt: { on: true, src: "subs" },     // subs | recs
  nf: { on: true, src: "continue" }, // continue | mylist | series | movies
  ts: { on: true },
  re: { on: true, tags: ["Mietrecht", "Vermieter", "Mietpreisbremse", "Grundsteuer", "Heizungsgesetz", "Bauzinsen"] },
  ai: { on: true },
  mk: {
    on: true, range: "1y",
    tickers: [{ sym: "EUNL.DE", name: "iShares Core MSCI World UCITS ETF" }, { sym: "IS3N.DE", name: "iShares Core MSCI EM IMI UCITS ETF" }],
    tags: ["MSCI World", "Emerging Markets", "Schwellenländer"]
  },
  cu: { on: false, name: "", url: "", tags: [] }, // custom: RSS/Atom URL, else Google News on the tags
  order: ["pages", "yt", "nf", "ts", "mk", "re", "ai", "cu"],
  pages: []
};

/* row ids → names (Layout tab) */
const ROW_NAMES = { pages: "Pages", yt: "YouTube", nf: "Netflix", ts: "Tagesschau", mk: "Markets", re: "Real Estate", ai: "AI Tech", cu: "Custom" };

/* "Mietrecht OR \"Emerging Markets\"" → ["Mietrecht", "Emerging Markets"] (migrates old string settings) */
const splitTerms = (q) => String(q || "").split(/\s+OR\s+|,/i).map((t) => t.replace(/"/g, "").trim()).filter(Boolean);
/* tags → Google News query: multi-word tags quoted, joined with OR */
const orQuery = (tags) => tags.map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(" OR ");

const hasChrome = typeof chrome !== "undefined" && chrome.storage;
const $ = (s) => document.querySelector(s);

/* ---------- storage ---------- */
const store = {
  async get(area, key, fallback) {
    if (!hasChrome) return fallback;
    const r = await chrome.storage[area].get(key);
    return r[key] ?? fallback;
  },
  async set(area, key, value) { if (hasChrome) await chrome.storage[area].set({ [key]: value }); },
  async remove(area, keys) { if (hasChrome) await chrome.storage[area].remove(keys); }
};
async function getCfg() {
  const c = await store.get("sync", "cfg", {});
  return {
    yt: { ...DEFAULT_CFG.yt, ...c.yt },
    nf: { ...DEFAULT_CFG.nf, ...c.nf },
    ts: { ...DEFAULT_CFG.ts, ...c.ts },
    re: migrateTags({ ...DEFAULT_CFG.re, ...c.re }, c.re?.tags ? null : c.re?.q),
    ai: { ...DEFAULT_CFG.ai, ...c.ai },
    mk: migrateMarkets({ ...DEFAULT_CFG.mk, ...c.mk }, c.mk),
    cu: migrateCustom({ ...DEFAULT_CFG.cu, ...c.cu }, c.cu),
    order: normalizeOrder(c.order),
    pages: c.pages ?? DEFAULT_CFG.pages,
    hidden: c.hidden ?? []
  };
}

/* ---------- settings migration (v0.10 stored keywords/tickers as strings) ---------- */
function migrateTags(o, oldQ) {
  // o already has the default tags merged in; an old saved query string wins over them
  if (oldQ != null && typeof oldQ === "string") o.tags = splitTerms(oldQ);
  if (!Array.isArray(o.tags)) o.tags = [];
  delete o.q;
  return o;
}
function migrateMarkets(o, old) {
  if (typeof o.tickers === "string") {
    o.tickers = [...new Set(o.tickers.split(/[\s,;]+/).map((t) => t.trim().toUpperCase()).filter(Boolean))].map((sym) => ({ sym, name: "" }));
  }
  return migrateTags(o, old?.tags ? null : old?.q);
}
function migrateCustom(o, old) {
  if (old?.src != null && o.url === "" && !Array.isArray(old?.tags)) {
    if (/^https?:\/\//i.test(old.src)) { o.url = old.src; o.tags = []; } else o.tags = splitTerms(old.src);
  }
  delete o.src;
  if (!Array.isArray(o.tags)) o.tags = [];
  return o;
}
function normalizeOrder(order) {
  const ids = Object.keys(ROW_NAMES);
  const kept = (Array.isArray(order) ? order : []).filter((id, i, a) => ids.includes(id) && a.indexOf(id) === i);
  return [...kept, ...DEFAULT_CFG.order.filter((id) => !kept.includes(id))];
}

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "style") n.style.cssText = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids) if (k != null && k !== "") n.append(k);
  return n;
}

const capitalize = (w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w);

function favicon(url) {
  if (hasChrome && chrome.runtime?.getURL) {
    const u = new URL(chrome.runtime.getURL("/_favicon/"));
    u.searchParams.set("pageUrl", url);
    u.searchParams.set("size", "64");
    return u.toString();
  }
  return "";
}

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

function shortName(name, host) {
  const n = (name || "").split(/[\s·|–-]/)[0];
  return n.length >= 2 && n.length <= 14 ? n : host.split(".").slice(-2, -1)[0] || host;
}

function normalizeUrl(raw) {
  let u = (raw || "").trim();
  if (!u) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = `https://${u}`;
  try {
    const url = new URL(u);
    if (!/^https?:$/.test(url.protocol) || !(url.hostname.includes(".") || url.hostname === "localhost")) return null;
    return url.toString();
  } catch { return null; }
}
async function savePinned(pages) {
  const cfg = await getCfg();
  await store.set("sync", "cfg", { ...cfg, pages });
}
async function addPinned(name, rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url) return "Enter a valid address, like github.com";
  const host = new URL(url).hostname.replace(/^www\./, "");
  const cfg = await getCfg();
  if (cfg.pages.some((p) => p.url === url)) return "That page is already pinned";
  cfg.hidden = (cfg.hidden || []).filter((h) => h !== host);
  await store.set("sync", "cfg", cfg);
  await savePinned([...cfg.pages, { name: (name || "").trim() || capitalize(shortName("", host)), url }]);
  return null;
}
