"use strict";
/* global $, el, hasChrome, go, favicon, getCfg */
/* Address-bar-style autocomplete for the search field:
   - inline completion of addresses (typed "git" → "git|hub.com", remainder selected)
   - dropdown: matching history / bookmarks / pinned pages + Brave Search suggestions
   Keys: ↑/↓ move, Enter opens, Esc closes, → or Tab accepts the inline completion. */

const q = $("#q");
const box = $("#ac");
const form = $("#search");
let typed = "";   // what the user actually typed (without inline completion)
let items = [];   // { kind: "url" | "search", url?, title?, text? }
let sel = -1;     // highlighted dropdown row, -1 = none
let reqId = 0;
let suggestTimer = null;

const bare = (u) => u.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
const trimSlash = (s) => s.replace(/\/$/, "");

/* ---- candidates from history, bookmarks, pinned + top sites ---- */
async function urlCandidates(text) {
  const t = text.toLowerCase();
  const raw = [];
  if (hasChrome && chrome.history) {
    const h = await chrome.history.search({ text, maxResults: 200, startTime: 0 });
    raw.push(...h.map((x) => ({ url: x.url, title: x.title, weight: (x.typedCount || 0) * 25 + Math.min(x.visitCount || 0, 200) })));
  }
  if (hasChrome && chrome.bookmarks) {
    const b = await chrome.bookmarks.search(text);
    raw.push(...b.filter((x) => x.url).map((x) => ({ url: x.url, title: x.title, weight: 60 })));
  }
  const cfg = await getCfg();
  raw.push(...cfg.pages.map((p) => ({ url: p.url, title: p.name, weight: 150 })));
  if (hasChrome && chrome.topSites) raw.push(...(await chrome.topSites.get()).map((x) => ({ url: x.url, title: x.title, weight: 40 })));

  const best = new Map();
  for (const c of raw) {
    if (!/^https?:/i.test(c.url)) continue;
    const b = bare(c.url).toLowerCase();
    const host = b.split("/")[0];
    let match;
    if (b.startsWith(t)) match = 1000;
    else if (host.split(".").some((part) => part.startsWith(t))) match = 500;
    else if (b.includes(t)) match = 200;
    else if ((c.title || "").toLowerCase().includes(t)) match = 120;
    else continue;
    const rank = match + c.weight - b.length * 0.3;
    const key = trimSlash(c.url.toLowerCase());
    if (!best.has(key) || best.get(key).rank < rank) best.set(key, { ...c, rank });
  }
  return [...best.values()].sort((a, b) => b.rank - a.rank);
}

/* inline completion: prefer the bare host ("github.com"); with a "/" typed, complete the path */
function completionFor(text, cands) {
  if (!text || /\s/.test(text)) return null;
  const t = text.toLowerCase();
  for (const c of cands) {
    const b = trimSlash(bare(c.url));
    const host = b.split("/")[0];
    const target = t.includes("/") ? b : host;
    if (target.toLowerCase().startsWith(t) && target.length > t.length) {
      return { text: text + target.slice(text.length), url: t.includes("/") ? c.url : `https://${host}` };
    }
  }
  return null;
}

/* ---- Brave Search suggestions ---- */
async function searchSuggestions(text) {
  try {
    const res = await fetch(`https://search.brave.com/api/suggest?q=${encodeURIComponent(text)}`);
    const data = await res.json();
    return Array.isArray(data?.[1]) ? data[1].slice(0, 5) : [];
  } catch { return []; }
}

/* ---- rendering ---- */
const searchIcon = () => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.innerHTML = '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/>';
  return s;
};
function render() {
  if (!items.length) return close();
  box.replaceChildren(...items.map((it, i) => {
    const row = el("div", { class: `ac-item${i === sel ? " sel" : ""}`, role: "option" },
      it.kind === "url" ? el("img", { src: favicon(it.url), alt: "" }) : searchIcon(),
      el("span", { class: "ac-main" }, it.kind === "url" ? (it.title || bare(it.url)) : it.text),
      it.kind === "url" ? el("span", { class: "ac-sub" }, trimSlash(bare(it.url))) : null);
    row.addEventListener("mousedown", (e) => { e.preventDefault(); activate(it); });
    row.addEventListener("mousemove", () => { if (sel !== i) { sel = i; paintSel(); } });
    return row;
  }));
  box.hidden = false;
  form.classList.add("open");
}
function paintSel() {
  [...box.children].forEach((c, i) => c.classList.toggle("sel", i === sel));
}
function close() {
  box.hidden = true;
  box.replaceChildren();
  form.classList.remove("open");
  items = []; sel = -1;
}
function activate(it) {
  close();
  if (it.kind === "url") location.href = it.url;
  else go(it.text);
}

/* ---- update on typing ---- */
async function update(allowInline) {
  const text = typed.trim();
  const id = ++reqId;
  clearTimeout(suggestTimer);
  if (!text) return close();

  const cands = await urlCandidates(text);
  if (id !== reqId) return;

  const comp = allowInline ? completionFor(typed, cands) : null;
  if (comp && q.value === typed) {
    q.value = comp.text;
    q.setSelectionRange(typed.length, comp.text.length);
  }

  const first = comp
    ? { kind: "url", url: comp.url, title: trimSlash(bare(comp.url)) }
    : { kind: "search", text };
  const urlRows = cands
    .filter((c) => !comp || trimSlash(bare(c.url)).toLowerCase() !== trimSlash(bare(comp.url)).toLowerCase())
    .slice(0, comp ? 4 : 5)
    .map((c) => ({ kind: "url", url: c.url, title: c.title }));
  items = [first, ...urlRows];
  sel = -1;
  render();

  suggestTimer = setTimeout(async () => {
    const sugg = await searchSuggestions(text);
    if (id !== reqId) return;
    const have = new Set(items.filter((i) => i.kind === "search").map((i) => i.text.toLowerCase()));
    const extra = sugg.filter((s) => !have.has(s.toLowerCase())).slice(0, 8 - items.length);
    items = [...items, ...extra.map((s) => ({ kind: "search", text: s }))];
    render();
  }, 120);
}

q.addEventListener("input", (e) => {
  typed = q.value;
  const atEnd = q.selectionStart === q.value.length;
  update((e.inputType || "").startsWith("insert") && atEnd);
});

q.addEventListener("keydown", (e) => {
  const open = !box.hidden && items.length;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    if (open && sel < items.length - 1) { sel++; paintSel(); }
    else if (!open) { // leave the search field, into the tile rows
      const first = document.querySelector(".row:not([hidden]) .tile");
      if (first) first.focus();
    }
  } else if (e.key === "ArrowUp" && open) {
    e.preventDefault();
    sel = Math.max(-1, sel - 1); paintSel();
  } else if (e.key === "Escape") {
    if (open) { e.preventDefault(); q.value = typed; close(); }
    else q.blur();
  } else if (e.key === "Tab" && q.selectionStart < q.selectionEnd) {
    e.preventDefault(); // accept inline completion
    q.setSelectionRange(q.value.length, q.value.length);
  }
});

form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (sel >= 0 && items[sel]) return activate(items[sel]);
  const v = q.value.trim();
  if (!v) return;
  close();
  go(v);
});

q.addEventListener("blur", () => setTimeout(close, 120));
q.addEventListener("focus", () => { if (q.value.trim()) { typed = q.value; update(false); } });
