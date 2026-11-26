"use strict";
/* global parseYouTube, loadTopic, loadMarketRow, searchTickers, TICKER_NAMES, ROW_NAMES, splitTerms, DEFAULT_CFG, hasChrome, $, store, getCfg, el, capitalize, favicon, hostOf, shortName, normalizeUrl, addPinned, savePinned */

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

/* ---------- page helpers (shared helpers live in common.js) ---------- */
const bgImg = (url) => (url ? `background-image:url("${String(url).replace(/"/g, "%22")}")` : "");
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
/* ---------- YouTube (your logged-in feed) ---------- */
async function loadYouTube(src) {
  const res = await fetch(YT_SRC[src].url, { credentials: "include" });
  const r = parseYouTube(await res.text());
  if (!r.loggedIn) return { state: "loggedout", items: [] };
  return { state: "ok", items: r.videos.slice(0, MAX_ITEMS) };
}
function renderYouTube(d) {
  const strip = $("#yt");
  // signed out of YouTube → hide the row; it comes back by itself once you're signed in
  $("#row-yt").hidden = d.state === "loggedout";
  if (d.state === "loggedout") return;
  if (d.state === "error") return empty(strip, "Couldn't load YouTube right now.", "Open YouTube", "https://www.youtube.com/");
  if (!d.items.length) return empty(strip, "Nothing new here.", "Open YouTube", "https://www.youtube.com/");
  strip.replaceChildren(...d.items.map((v) =>
    card({ url: v.url, img: v.img, title: v.title, sub: [v.channel, v.meta].filter(Boolean).join(" · "), badge: v.len })));
}

/* ---------- Netflix ----------
   Netflix renders rows client-side (GraphQL), so the new tab can't fetch them directly.
   netflix-content.js snapshots the rows whenever you're on netflix.com (main source).
   Only if that snapshot is older than NF_AUTO (or missing) does background.js refresh it
   once invisibly via an offscreen iframe — kept rare on purpose. */
const NF_AUTO = 60 * 24 * 60 * 60 * 1000; // hidden refresh only if the snapshot is ~2 months old
let nfMode = "continue";
let nfRefreshing = false;

async function renderNetflix() {
  const strip = $("#nf");
  const { nf_snap = {} } = hasChrome ? await chrome.storage.local.get("nf_snap") : {};
  const snap = nf_snap[nfMode];
  // signed out of Netflix (seen after the last good snapshot) → hide the row until you sign in again
  const dbg = nf_snap._debug;
  const auth = await netflixSignedIn(); // true / false / null (unknown)
  const signedOut = auth === false || (auth === null && !!dbg?.loggedOut && (!snap || dbg.at > snap.at));
  $("#row-nf").hidden = signedOut;
  if (signedOut) return;
  if (snap?.items?.length) {
    return strip.replaceChildren(...snap.items.map((v) =>
      card({ url: v.url, img: v.img, title: v.title, progress: v.progress })));
  }
  if (nfRefreshing) return empty(strip, "Loading…");
  empty(strip, "Nothing here yet.", "Open Netflix", NF_SRC[nfMode].url);
}

/* YouTube sets LOGIN_INFO while you're signed in; null = can't tell */
async function youtubeSignedIn() {
  if (!hasChrome || !chrome.cookies) return null;
  try { return !!(await chrome.cookies.get({ url: "https://www.youtube.com/", name: "LOGIN_INFO" })); }
  catch { return null; }
}

/* Are you signed in to Netflix? Netflix keeps NetflixId as a guest cookie after logout, so
   cookies can't tell. Instead: /browse redirects to the login page when you're signed out.
   We request it without following redirects and abort after the headers (no page download).
   Cached for NF_AUTH_TTL; re-checked right away when Netflix rewrites its session cookies.
   Returns true / false / null (unknown, e.g. offline). */
const NF_AUTH_TTL = 10 * 60 * 1000;
let nfAuthInFlight = null;
async function netflixSignedIn({ fresh = false } = {}) {
  if (!hasChrome) return null;
  const c = await store.get("local", "nf_auth", null);
  if (!fresh && c && Date.now() - c.at < NF_AUTH_TTL) return c.signedIn;
  if (nfAuthInFlight) return nfAuthInFlight;
  nfAuthInFlight = (async () => {
    const ctrl = new AbortController();
    try {
      const res = await fetch("https://www.netflix.com/browse", {
        credentials: "include", redirect: "manual", cache: "no-store", signal: ctrl.signal
      });
      ctrl.abort(); // headers are all we need
      const signedIn = res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400) ? false
        : res.ok ? true : null;
      if (signedIn !== null) await store.set("local", "nf_auth", { at: Date.now(), signedIn });
      return signedIn ?? c?.signedIn ?? null;
    } catch {
      return c?.signedIn ?? null;
    } finally {
      nfAuthInFlight = null;
    }
  })();
  return nfAuthInFlight;
}
/* sign in/out in another tab rewrites Netflix's session cookies → re-check now */
let nfCookieTimer = null;
if (hasChrome && chrome.cookies) chrome.cookies.onChanged.addListener(({ cookie }) => {
  if (!/(^|\.)netflix\.com$/.test(cookie.domain) || !/NetflixId$/.test(cookie.name)) return;
  clearTimeout(nfCookieTimer);
  nfCookieTimer = setTimeout(async () => { await netflixSignedIn({ fresh: true }); renderNetflix(); }, 800);
});

/* backup for missed events: re-check sign-in state whenever you come back to this tab */
document.addEventListener("visibilitychange", async () => {
  if (document.hidden) return;
  const cfg = await getCfg();
  if (cfg.nf.on) renderNetflix();
  if (cfg.yt.on && await youtubeSignedIn() === false) renderYouTube({ state: "loggedout", items: [] });
});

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
async function cached(key, loader, render, ttl = CACHE_TTL) {
  const c = await store.get("local", key, null);
  if (c) render(c.data);
  if (c && Date.now() - c.at < ttl) return;
  try {
    const data = await loader();
    render(data);
    // also remember "signed out", so the next new tab starts hidden instead of flashing old tiles
    if (data.state === "ok" || data.state === "loggedout") await store.set("local", key, { at: Date.now(), data });
  } catch {
    if (!c) render({ state: "error", items: [] });
  }
}

/* ---------- pinned pages ---------- */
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

/* tabs: Pinned pages | Media | News | Layout */
function showTab(name) {
  for (const b of document.querySelectorAll(".tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const p of document.querySelectorAll(".pane")) p.hidden = p.dataset.pane !== name;
  if (name === "layout") renderOrder();
}
document.querySelectorAll(".tabs [data-tab]").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

/* tag input: Enter or comma adds, × or Backspace (in an empty field) removes; pasted "a OR b" splits */
function tagInput(root, placeholder) {
  let tags = [];
  const input = el("input", { type: "text", placeholder, spellcheck: "false", "aria-label": placeholder });
  const render = () => root.replaceChildren(...tags.map((t, i) => {
    const x = el("button", { type: "button", class: "tag-x", "aria-label": `${t} entfernen` }, "×");
    x.addEventListener("click", () => { tags.splice(i, 1); render(); input.focus(); });
    return el("span", { class: "tag" }, t, x);
  }), input);
  const add = () => {
    const fresh = splitTerms(input.value).filter((t) => !tags.some((x) => x.toLowerCase() === t.toLowerCase()));
    input.value = "";
    if (!fresh.length) return false;
    tags.push(...fresh); render(); input.focus();
    return true;
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); }
    else if (e.key === "Backspace" && !input.value && tags.length) { tags.pop(); render(); input.focus(); }
  });
  input.addEventListener("blur", () => { if (input.value.trim()) add(); });
  root.addEventListener("click", (e) => { if (e.target === root) input.focus(); });
  render();
  return {
    get: () => { if (input.value.trim()) add(); return [...tags]; },
    set: (v) => { tags = [...v]; input.value = ""; render(); },
    disable: (d) => { root.classList.toggle("disabled", d); input.disabled = d; root.querySelectorAll(".tag-x").forEach((b) => { b.disabled = d; }); }
  };
}
const tagFields = { mk: tagInput($("#mk-tags"), "Add keyword…"), re: tagInput($("#re-tags"), "Add keyword…"), cu: tagInput($("#cu-tags"), "Add keyword…") };

/* markets: picked securities (saved with Save), plus a Yahoo search to add more */
let draftTickers = [];
function renderTickers() {
  const rows = draftTickers.map((t, i) => {
    const rm = el("button", { type: "button", class: "pin-rm", "aria-label": `${t.sym} entfernen` }, "×");
    rm.addEventListener("click", () => { draftTickers.splice(i, 1); renderTickers(); });
    return el("li", {},
      el("span", { class: "pin-name" }, TICKER_NAMES[t.sym] || t.name || t.sym),
      el("span", { class: "pin-host" }, t.name && TICKER_NAMES[t.sym] ? t.name : ""),
      el("span", { class: "pin-tag on" }, t.sym), rm);
  });
  if (!rows.length) rows.push(el("li", { class: "pin-empty" }, "No securities yet — search below."));
  $("#tk-list").replaceChildren(...rows);
}
let tkTimer = null, tkSeq = 0, tkSel = 0, tkResults = [];
function addTicker(r) {
  if (!draftTickers.some((t) => t.sym === r.sym)) draftTickers.push({ sym: r.sym, name: r.name });
  $("#tk-q").value = ""; $("#tk-res").hidden = true; tkResults = [];
  renderTickers();
  $("#tk-q").focus();
}
function renderTkResults() {
  const res = $("#tk-res");
  res.hidden = !tkResults.length;
  res.replaceChildren(...tkResults.map((r, i) => {
    const added = draftTickers.some((t) => t.sym === r.sym);
    const li = el("li", { class: `${i === tkSel ? "sel" : ""}${added ? " added" : ""}` },
      el("span", { class: "pin-name" }, r.name),
      el("span", { class: "pin-host" }, [r.exch, r.type].filter(Boolean).join(" · ")),
      el("span", { class: "pin-tag" }, added ? "added" : r.sym));
    li.addEventListener("mousedown", (e) => { e.preventDefault(); addTicker(r); });
    return li;
  }));
}
$("#tk-q").addEventListener("input", () => {
  clearTimeout(tkTimer);
  const q = $("#tk-q").value.trim();
  if (q.length < 2) { tkResults = []; renderTkResults(); return; }
  tkTimer = setTimeout(async () => {
    const seq = ++tkSeq;
    let found = [];
    try { found = await searchTickers(q); } catch { /* offline / blocked */ }
    if (seq !== tkSeq) return; // a newer search is on its way
    tkResults = found; tkSel = 0;
    renderTkResults();
    if (!found.length) { $("#tk-res").hidden = false; $("#tk-res").replaceChildren(el("li", { class: "pin-empty" }, "Nothing found.")); }
  }, 250);
});
$("#tk-q").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); if (tkResults[tkSel]) addTicker(tkResults[tkSel]); }
  else if (e.key === "ArrowDown" && tkResults.length) { e.preventDefault(); tkSel = (tkSel + 1) % tkResults.length; renderTkResults(); }
  else if (e.key === "ArrowUp" && tkResults.length) { e.preventDefault(); tkSel = (tkSel - 1 + tkResults.length) % tkResults.length; renderTkResults(); }
  else if (e.key === "Escape" && !$("#tk-res").hidden) { e.preventDefault(); $("#tk-res").hidden = true; }
});
$("#tk-q").addEventListener("blur", () => setTimeout(() => { $("#tk-res").hidden = true; }, 150));
$("#tk-q").addEventListener("focus", () => { if (tkResults.length) renderTkResults(); });

/* layout: row order — drag, or ↑/↓ */
let draftOrder = [];
const ROW_TOGGLE = { yt: "#yt-on", nf: "#nf-on", ts: "#ts-on", mk: "#mk-on", re: "#re-on", ai: "#ai-on", cu: "#cu-on" };
function moveRow(i, to) {
  if (to < 0 || to >= draftOrder.length) return;
  const [id] = draftOrder.splice(i, 1);
  draftOrder.splice(to, 0, id);
  renderOrder();
  document.querySelector(`#order-list li[data-id="${id}"] .ord-${to > i ? "down" : "up"}`)?.focus();
}
let dragId = null;
function renderOrder() {
  $("#order-list").replaceChildren(...draftOrder.map((id, i) => {
    const off = ROW_TOGGLE[id] && !$(ROW_TOGGLE[id]).checked;
    const name = id === "cu" ? ($("#cu-name").value.trim() || ROW_NAMES.cu) : ROW_NAMES[id];
    const up = el("button", { type: "button", class: "ord-btn ord-up", "aria-label": `${name} nach oben`, disabled: i === 0 }, "↑");
    const down = el("button", { type: "button", class: "ord-btn ord-down", "aria-label": `${name} nach unten`, disabled: i === draftOrder.length - 1 }, "↓");
    up.addEventListener("click", () => moveRow(i, i - 1));
    down.addEventListener("click", () => moveRow(i, i + 1));
    const li = el("li", { draggable: "true", "data-id": id, class: off ? "off" : "" },
      el("span", { class: "grip", "aria-hidden": "true" }, "⠿"),
      el("span", { class: "pin-name" }, name),
      el("span", { class: "pin-host" }),
      off ? el("span", { class: "pin-tag" }, "off") : null,
      up, down);
    li.addEventListener("dragstart", (e) => { dragId = id; li.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; });
    li.addEventListener("dragend", () => { dragId = null; renderOrder(); });
    li.addEventListener("dragover", (e) => {
      if (!dragId || dragId === id) return;
      e.preventDefault();
      const from = draftOrder.indexOf(dragId);
      const r = li.getBoundingClientRect();
      let to = draftOrder.indexOf(id) + (e.clientY > r.top + r.height / 2 ? 1 : 0);
      if (from < to) to--;
      if (to === from) return;
      draftOrder.splice(from, 1); draftOrder.splice(to, 0, dragId);
      // move the dragged element in place instead of re-rendering (keeps the drag alive)
      const list = $("#order-list");
      for (const x of draftOrder) list.append(list.querySelector(`li[data-id="${x}"]`));
    });
    return li;
  }));
}

const SUB_FIELDS = {
  "#yt-on": ["#yt-src"], "#nf-on": ["#nf-src"],
  "#mk-on": ["#mk-range", "#tk-q"], "#cu-on": ["#cu-name", "#cu-url"]
};
const TAG_TOGGLES = { "#mk-on": "mk", "#re-on": "re", "#cu-on": "cu" };
function syncDisabled() {
  for (const [on, fields] of Object.entries(SUB_FIELDS)) for (const f of fields) $(f).disabled = !$(on).checked;
  for (const [on, id] of Object.entries(TAG_TOGGLES)) tagFields[id].disable(!$(on).checked);
  $("#tk-list").classList.toggle("disabled", !$("#mk-on").checked);
}
[...new Set([...Object.keys(SUB_FIELDS), ...Object.keys(TAG_TOGGLES)])].forEach((s) => $(s).addEventListener("change", syncDisabled));

async function openSettings() {
  const c = await getCfg();
  $("#yt-on").checked = c.yt.on; $("#yt-src").value = c.yt.src;
  $("#nf-on").checked = c.nf.on; $("#nf-src").value = c.nf.src;
  $("#ts-on").checked = c.ts.on;
  $("#mk-on").checked = c.mk.on; $("#mk-range").value = c.mk.range; tagFields.mk.set(c.mk.tags);
  draftTickers = c.mk.tickers.map((t) => ({ ...t }));
  $("#tk-q").value = ""; tkResults = []; $("#tk-res").hidden = true;
  renderTickers();
  $("#re-on").checked = c.re.on; tagFields.re.set(c.re.tags);
  $("#ai-on").checked = c.ai.on;
  $("#cu-on").checked = c.cu.on; $("#cu-name").value = c.cu.name; $("#cu-url").value = c.cu.url; tagFields.cu.set(c.cu.tags);
  draftOrder = [...c.order];
  $("#set-err").textContent = "";
  $("#pin-name").value = ""; $("#pin-url").value = ""; $("#pin-err").textContent = "";
  renderPinList();
  syncDisabled();
  showTab("pages");
  dlg.showModal();
}
$("#settings-btn").addEventListener("click", openSettings);
$("#set-cancel").addEventListener("click", () => dlg.close());
/* a custom feed on a host we don't have yet needs a permission prompt — must run inside the click */
function requestCustomHost() {
  const src = $("#cu-url").value.trim();
  if (!$("#cu-on").checked || !src || !hasChrome || !chrome.permissions) return Promise.resolve(true);
  let origin;
  try { origin = `${new URL(src).origin}/*`; if (!/^https?:/.test(origin)) throw 0; } catch { return Promise.resolve(false); }
  return chrome.permissions.request({ origins: [origin] }).catch(() => false);
}
$("#set-save").addEventListener("click", async (e) => {
  e.preventDefault();
  const allowed = await requestCustomHost();
  if (!allowed) {
    showTab("news");
    $("#set-err").textContent = "Custom feed: enter a full https:// address and allow access — or clear it and use keywords.";
    return;
  }
  const cfg = await getCfg(); // keeps pinned pages (they save instantly)
  await store.set("sync", "cfg", {
    ...cfg,
    yt: { on: $("#yt-on").checked, src: $("#yt-src").value },
    nf: { on: $("#nf-on").checked, src: $("#nf-src").value },
    ts: { on: $("#ts-on").checked },
    mk: { on: $("#mk-on").checked, range: $("#mk-range").value, tickers: draftTickers, tags: tagFields.mk.get() },
    re: { on: $("#re-on").checked, tags: tagFields.re.get() },
    ai: { on: $("#ai-on").checked },
    cu: { on: $("#cu-on").checked, name: $("#cu-name").value.trim(), url: $("#cu-url").value.trim(), tags: tagFields.cu.get() },
    order: draftOrder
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
  // row order (Layout tab): re-append the sections in the chosen order, right after the search bar
  const main = $("main");
  for (const id of cfg.order) { const row = $(`#row-${id}`); if (row) main.append(row); }
  // YouTube/Netflix rows stay hidden until their render knows you're signed in
  if (!cfg.yt.on) $("#row-yt").hidden = true;
  if (!cfg.nf.on) $("#row-nf").hidden = true;
  $("#row-ts").hidden = !cfg.ts.on;
  $("#yt-title").textContent = `YouTube · ${YT_SRC[cfg.yt.src].label}`;
  $("#nf-title").textContent = `Netflix · ${NF_SRC[cfg.nf.src].label}`;

  renderPages(cfg);
  if (cfg.yt.on) {
    // instant check first: signed out (no LOGIN_INFO cookie) → keep the row hidden, skip the fetch
    if (await youtubeSignedIn() === false) renderYouTube({ state: "loggedout", items: [] });
    else cached(`cache_yt_${cfg.yt.src}`, () => loadYouTube(cfg.yt.src), renderYouTube, 0); // show cache instantly, always refetch
  }
  nfMode = cfg.nf.src;
  if (cfg.nf.on) {
    renderNetflix();
    const { nf_snap = {} } = hasChrome ? await chrome.storage.local.get("nf_snap") : {};
    const stale = !nf_snap[nfMode] || Date.now() - nf_snap[nfMode].at > NF_AUTO;
    if (stale && await netflixSignedIn() !== false) refreshNetflix(); // no point refreshing while signed out
  }
  if (cfg.ts.on) cached("cache_ts", loadTagesschau, renderTagesschau);

  // topic news + markets
  for (const id of ["re", "ai", "mk", "cu"]) $(`#row-${id}`).hidden = !cfg[id].on;
  $("#cu-title").textContent = cfg.cu.name || "News";
  if (cfg.mk.on) loadMarketRow(cfg.mk);
  if (cfg.re.on) loadTopic("re", cfg, { text: "Open Google News", href: "https://news.google.com/" });
  if (cfg.ai.on) loadTopic("ai", cfg, { text: "Open Hacker News", href: "https://news.ycombinator.com/" });
  if (cfg.cu.on) loadTopic("cu", cfg);
}
tick();
setInterval(tick, 10_000);
boot();
