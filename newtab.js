"use strict";
/* global parseYouTube */

/* ---------- config ---------- */
const DEFAULT_CFG = {
  yt: { on: true, src: "subs" },     // subs | recs
  nf: { on: true, src: "continue" }, // continue | mylist | series | movies
  ts: { on: true },
  pages: []
};
const CACHE_TTL = 10 * 60 * 1000;
const MAX_PAGES = 10, MAX_ITEMS = 20;

const YT_SRC = {
  subs: { url: "https://www.youtube.com/feed/subscriptions", label: "New from your subscriptions" },
  recs: { url: "https://www.youtube.com/", label: "Recommended for you" }
};
const NF_SRC = {
  continue: { url: "https://www.netflix.com/browse", label: "Continue watching" },
  mylist:   { url: "https://www.netflix.com/browse/my-list", label: "My List" },
  series:   { url: "https://www.netflix.com/browse/genre/83", label: "Series for you" },
  movies:   { url: "https://www.netflix.com/browse/genre/34399", label: "Movies for you" }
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

/* ---------- DOM helpers ---------- */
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
const bgImg = (url) => (url ? `background-image:url("${String(url).replace(/"/g, "%22")}")` : "");
const capitalize = (w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w);
function hue(str) { let h = 0; for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function ago(date) {
  const m = Math.round((Date.now() - new Date(date)) / 60000);
  if (m < 1) return "gerade eben";
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  if (h < 24) return `vor ${h} Std.`;
  const d = Math.round(h / 24);
  return d === 1 ? "gestern" : `vor ${d} Tagen`;
}
function favicon(url) {
  if (hasChrome && chrome.runtime?.getURL) {
    const u = new URL(chrome.runtime.getURL("/_favicon/"));
    u.searchParams.set("pageUrl", url);
    u.searchParams.set("size", "64");
    return u.toString();
  }
  return "";
}
function empty(strip, text, linkText, href) {
  strip.replaceChildren(el("div", { class: "empty" }, text, href ? el("a", { href }, linkText) : null));
}

/* unified 16:9 card used by YouTube, Netflix and tagesschau */
function card({ url, img, title, over, sub, badge, progress }) {
  const frame = el("div", {
      class: `frame${img ? "" : " noimg"}`,
      style: img ? bgImg(img) : `background-color:hsl(${hue(title)} 40% 24%)`
    },
    img ? null : title,
    badge ? el("span", { class: "badge" }, badge) : null,
    progress != null ? el("div", { class: "progress" }, el("i", { style: `width:${Math.round(progress * 100)}%` })) : null
  );
  return el("a", { class: "tile card", href: url, "aria-label": title },
    frame,
    el("div", { class: "meta" },
      over ? el("div", { class: "over" }, over) : null,
      el("div", { class: "t" }, title),
      sub ? el("div", { class: "s" }, sub) : null));
}

/* ---------- clock ---------- */
function tick() {
  const now = new Date();
  $("#clock").textContent = now.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  $("#date").textContent = now.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });
}

/* ---------- search (autocomplete lives in autocomplete.js) ---------- */
function looksLikeUrl(s) {
  return /^[a-z]+:\/\//i.test(s) || (/^[^\s]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(s) && !s.includes(" ")) || /^localhost(:\d+)?(\/.*)?$/i.test(s);
}
function go(q) {
  q = (q || "").trim();
  if (!q) return;
  if (looksLikeUrl(q)) location.href = /^[a-z]+:\/\//i.test(q) ? q : `https://${q}`;
  else if (hasChrome && chrome.search?.query) chrome.search.query({ text: q, disposition: "CURRENT_TAB" });
  else location.href = `https://search.brave.com/search?q=${encodeURIComponent(q)}`;
}

/* ---------- pages: pinned first, then Brave's most-visited (minus the ones you hid) ---------- */
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };
async function pageItems(cfg) {
  let top = [];
  if (hasChrome && chrome.topSites) top = await chrome.topSites.get();
  const hidden = new Set(cfg.hidden || []);
  const seen = new Set(), items = [];
  const all = [
    ...cfg.pages.map((p) => ({ ...p, pinned: true })),
    ...top.map((t) => ({ name: t.title, url: t.url, pinned: false }))
  ];
  for (const p of all) {
    const host = hostOf(p.url);
    if (!host || seen.has(host) || (!p.pinned && hidden.has(host))) continue;
    seen.add(host);
    items.push({ ...p, host, label: p.pinned ? p.name : capitalize(shortName(p.name, host)) });
    if (items.length >= MAX_PAGES) break;
  }
  return items;
}
async function removePage(item) {
  const cfg = await getCfg();
  if (item.pinned) cfg.pages = cfg.pages.filter((p) => p.url !== item.url);
  else cfg.hidden = [...new Set([...(cfg.hidden || []), item.host])];
  await store.set("sync", "cfg", cfg);
  renderPages(cfg);
  if ($("#settings").open) renderPinList();
}
async function renderPages(cfg) {
  const items = await pageItems(cfg);
  const add = el("a", { class: "tile app", href: "#", "aria-label": "Seite hinzufügen" },
    el("div", { class: "frame add" }, "+"), el("span", {}, "Add"));
  add.addEventListener("click", (e) => { e.preventDefault(); openAddPage(); });
  $("#pages").replaceChildren(
    ...items.map((p) => {
      const rm = el("button", { type: "button", class: "tile-rm", tabindex: "-1", "aria-label": `${p.label} entfernen` }, "×");
      rm.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); removePage(p); });
      return el("a", { class: "tile app", href: p.url, "aria-label": p.label },
        el("div", { class: "frame" }, el("img", { src: favicon(p.url), alt: "" }), rm),
        el("span", {}, p.label));
    }),
    add);
}
function shortName(name, host) {
  const n = (name || "").split(/[\s·|–-]/)[0];
  return n.length >= 2 && n.length <= 14 ? n : host.split(".").slice(-2, -1)[0] || host;
}

/* ---------- YouTube (your logged-in feed) ---------- */
async function loadYouTube(src) {
  const res = await fetch(YT_SRC[src].url, { credentials: "include" });
  const r = parseYouTube(await res.text());
  if (!r.loggedIn) return { state: "loggedout", items: [] };
  return { state: "ok", items: r.videos.slice(0, MAX_ITEMS) };
}
function renderYouTube(d) {
  const strip = $("#yt");
  if (d.state === "loggedout") return empty(strip, "Not signed in to YouTube.", "Sign in", "https://accounts.google.com/ServiceLogin?service=youtube&continue=https://www.youtube.com/");
  if (d.state === "error") return empty(strip, "Couldn't load YouTube right now.", "Open YouTube", "https://www.youtube.com/");
  if (!d.items.length) return empty(strip, "Nothing new here.", "Open YouTube", "https://www.youtube.com/");
  strip.replaceChildren(...d.items.map((v) =>
    card({ url: v.url, img: v.img, title: v.title, sub: [v.channel, v.meta].filter(Boolean).join(" · "), badge: v.len })));
}

/* ---------- Netflix ----------
   Netflix renders rows client-side (GraphQL), so the new tab can't fetch them directly.
   netflix-content.js snapshots the rows on netflix.com; background.js refreshes that
   snapshot invisibly (offscreen iframe) whenever it's older than NF_AUTO. */
const NF_AUTO = 30 * 60 * 1000;
let nfMode = "continue";
let nfRefreshing = false;

async function renderNetflix() {
  const strip = $("#nf");
  const { nf_snap = {} } = hasChrome ? await chrome.storage.local.get("nf_snap") : {};
  const snap = nf_snap[nfMode];
  if (snap?.items?.length) {
    return strip.replaceChildren(...snap.items.map((v) =>
      card({ url: v.url, img: v.img, title: v.title, progress: v.progress })));
  }
  if (nfRefreshing) return empty(strip, "Loading…");
  if (nf_snap._debug?.loggedOut) return empty(strip, "Not signed in to Netflix.", "Sign in", "https://www.netflix.com/login");
  empty(strip, "Nothing here yet.", "Open Netflix", NF_SRC[nfMode].url);
}

async function refreshNetflix() {
  if (!hasChrome || nfRefreshing) return;
  nfRefreshing = true;
  try { await chrome.runtime.sendMessage({ type: "nf-refresh", mode: nfMode }); } catch { /* ignore */ }
  nfRefreshing = false;
  renderNetflix();
}

/* live update when a snapshot arrives (hidden refresh or you browsing Netflix) */
if (hasChrome) chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.nf_snap) renderNetflix(); });

/* ---------- tagesschau ---------- */
async function loadTagesschau() {
  const res = await fetch("https://www.tagesschau.de/api2u/homepage/");
  if (!res.ok) throw new Error(`tagesschau ${res.status}`);
  const data = await res.json();
  const items = (data.news || [])
    .filter((n) => n.title && (n.detailsweb || n.shareURL))
    .slice(0, MAX_ITEMS)
    .map((n) => ({
      title: n.title, topline: n.topline || "", date: n.date,
      url: n.detailsweb || n.shareURL,
      img: n.teaserImage?.imageVariants?.["16x9-512"] || n.teaserImage?.imageVariants?.["16x9-384"] || ""
    }));
  return { state: "ok", items };
}
function renderTagesschau(d) {
  const strip = $("#ts");
  if (d.state !== "ok" || !d.items.length) return empty(strip, "Tagesschau isn't reachable right now.", "Open tagesschau.de", "https://www.tagesschau.de/");
  strip.replaceChildren(...d.items.map((n) =>
    card({ url: n.url, img: n.img, title: n.title, over: n.topline, sub: ago(n.date) })));
}

/* ---------- cache-then-refresh ---------- */
async function cached(key, loader, render) {
  const c = await store.get("local", key, null);
  if (c) render(c.data);
  if (c && Date.now() - c.at < CACHE_TTL) return;
  try {
    const data = await loader();
    render(data);
    if (data.state === "ok") await store.set("local", key, { at: Date.now(), data });
  } catch {
    if (!c) render({ state: "error", items: [] });
  }
}

/* ---------- pinned pages ---------- */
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

/* "+" tile → small add dialog */
const addDlg = $("#add-dlg");
function openAddPage() {
  $("#add-name").value = ""; $("#add-url").value = ""; $("#add-err").textContent = "";
  addDlg.showModal();
  $("#add-url").focus();
}
$("#add-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (e.submitter?.value === "cancel") return addDlg.close();
  const err = await addPinned($("#add-name").value, $("#add-url").value);
  if (err) { $("#add-err").textContent = err; return; }
  addDlg.close();
  renderPages(await getCfg());
});
$("#add-cancel").addEventListener("click", () => addDlg.close());
["#add-name", "#add-url"].forEach((s) => $(s).addEventListener("input", () => { $("#add-err").textContent = ""; }));

/* settings list: the whole Pages row, remove/add instantly */
async function renderPinList() {
  const cfg = await getCfg();
  const items = await pageItems(cfg);
  const list = $("#pin-list");
  const rows = items.map((p) => {
    const rm = el("button", { type: "button", class: "pin-rm", "aria-label": `${p.label} entfernen` }, "×");
    rm.addEventListener("click", () => removePage(p));
    return el("li", {},
      el("img", { src: favicon(p.url), alt: "" }),
      el("span", { class: "pin-name" }, p.label),
      el("span", { class: "pin-host" }, p.host),
      el("span", { class: `pin-tag${p.pinned ? " on" : ""}` }, p.pinned ? "pinned" : "most visited"),
      rm);
  });
  if (!rows.length) rows.push(el("li", { class: "pin-empty" }, "No pages yet."));
  if (cfg.hidden?.length) {
    const restore = el("button", { type: "button", class: "linkish" }, `Show ${cfg.hidden.length} hidden site${cfg.hidden.length > 1 ? "s" : ""} again`);
    restore.addEventListener("click", async () => {
      const c = await getCfg(); c.hidden = []; await store.set("sync", "cfg", c);
      renderPinList(); renderPages(c);
    });
    rows.push(el("li", { class: "pin-empty" }, restore));
  }
  list.replaceChildren(...rows);
}
$("#pin-add-btn").addEventListener("click", async () => {
  const err = await addPinned($("#pin-name").value, $("#pin-url").value);
  $("#pin-err").textContent = err || "";
  if (err) return;
  $("#pin-name").value = ""; $("#pin-url").value = "";
  renderPinList(); renderPages(await getCfg());
});
["#pin-name", "#pin-url"].forEach((s) => $(s).addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("#pin-add-btn").click(); }
}));

/* ---------- settings ---------- */
const dlg = $("#settings");
function syncDisabled() {
  $("#yt-src").disabled = !$("#yt-on").checked;
  $("#nf-src").disabled = !$("#nf-on").checked;
}
["#yt-on", "#nf-on"].forEach((s) => $(s).addEventListener("change", syncDisabled));

async function openSettings() {
  const c = await getCfg();
  $("#yt-on").checked = c.yt.on; $("#yt-src").value = c.yt.src;
  $("#nf-on").checked = c.nf.on; $("#nf-src").value = c.nf.src;
  $("#ts-on").checked = c.ts.on;
  $("#pin-name").value = ""; $("#pin-url").value = ""; $("#pin-err").textContent = "";
  renderPinList();
  syncDisabled();
  dlg.showModal();
}
$("#settings-btn").addEventListener("click", openSettings);
$("#set-cancel").addEventListener("click", () => dlg.close());
$("#set-save").addEventListener("click", async (e) => {
  e.preventDefault();
  const cfg = await getCfg(); // keeps pinned pages (they save instantly)
  await store.set("sync", "cfg", {
    ...cfg,
    yt: { on: $("#yt-on").checked, src: $("#yt-src").value },
    nf: { on: $("#nf-on").checked, src: $("#nf-src").value },
    ts: { on: $("#ts-on").checked }
  });
  dlg.close();
  boot();
});

/* ---------- keyboard navigation (Steam-style) ---------- */
function rows() {
  return [...document.querySelectorAll(".row:not([hidden]) .strip")]
    .map((s) => [...s.querySelectorAll(".tile")]).filter((r) => r.length);
}
function focusTile(t) {
  t.focus({ preventScroll: true });
  t.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
}
document.addEventListener("keydown", (e) => {
  if (dlg.open || addDlg.open) return;
  const q = $("#q");
  if (e.key === "/" && document.activeElement !== q) { e.preventDefault(); q.focus(); return; }
  if (document.activeElement === q) return; // handled by autocomplete.js
  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const r = rows();
  const ri = r.findIndex((row) => row.includes(document.activeElement));
  e.preventDefault();
  if (ri < 0) { if (r[0]) focusTile(r[0][0]); return; }
  const ci = r[ri].indexOf(document.activeElement);
  if (e.key === "ArrowLeft" && ci > 0) focusTile(r[ri][ci - 1]);
  if (e.key === "ArrowRight" && ci < r[ri].length - 1) focusTile(r[ri][ci + 1]);
  if (e.key === "ArrowUp") ri === 0 ? q.focus() : focusTile(r[ri - 1][Math.min(ci, r[ri - 1].length - 1)]);
  if (e.key === "ArrowDown" && ri < r.length - 1) focusTile(r[ri + 1][Math.min(ci, r[ri + 1].length - 1)]);
});
/* No wheel hijacking: vertical wheel scrolls the page, horizontal (trackpad / shift+wheel) scrolls a row. */

/* ---------- boot ---------- */
async function boot() {
  const cfg = await getCfg();
  $("#row-yt").hidden = !cfg.yt.on;
  $("#row-nf").hidden = !cfg.nf.on;
  $("#row-ts").hidden = !cfg.ts.on;
  $("#yt-title").textContent = `YouTube · ${YT_SRC[cfg.yt.src].label}`;
  $("#nf-title").textContent = `Netflix · ${NF_SRC[cfg.nf.src].label}`;

  renderPages(cfg);
  if (cfg.yt.on) cached(`cache_yt_${cfg.yt.src}`, () => loadYouTube(cfg.yt.src), renderYouTube);
  nfMode = cfg.nf.src;
  if (cfg.nf.on) {
    renderNetflix();
    const { nf_snap = {} } = hasChrome ? await chrome.storage.local.get("nf_snap") : {};
    if (!nf_snap[nfMode] || Date.now() - nf_snap[nfMode].at > NF_AUTO) refreshNetflix();
  }
  if (cfg.ts.on) cached("cache_ts", loadTagesschau, renderTagesschau);
}
tick();
setInterval(tick, 10_000);
boot();
