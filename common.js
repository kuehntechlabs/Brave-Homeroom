"use strict";
/* Shared by the new tab page and the side panel: settings, storage, DOM + URL helpers, pinned pages. */

/* ---------- config ---------- */
const DEFAULT_CFG = {
  yt: { on: true, src: "subs" },     // subs | recs
  nf: { on: true, src: "continue" }, // continue | mylist | series | movies
  ts: { on: true },
  pages: []
};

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
    pages: c.pages ?? DEFAULT_CFG.pages,
    hidden: c.hidden ?? []
  };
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
