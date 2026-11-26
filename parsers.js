"use strict";
/* Pure parsing helpers — no DOM, no chrome APIs, so they can be tested in Node. */

/* ---------- generic ---------- */
function walk(node, visit) {
  if (Array.isArray(node)) { for (const n of node) walk(n, visit); return; }
  if (node && typeof node === "object") {
    if (visit(node) === false) return;
    for (const v of Object.values(node)) walk(v, visit);
  }
}
function extractJsonAfter(html, marker) {
  const i = html.indexOf(marker);
  if (i < 0) return null;
  const start = html.indexOf("{", i + marker.length);
  if (start < 0) return null;
  // brace-match while respecting strings
  let depth = 0, inStr = false, esc = false;
  for (let j = start; j < html.length; j++) {
    const c = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return html.slice(start, j + 1);
  }
  return null;
}

/* ---------- YouTube ---------- */
const ytText = (t) =>
  t == null ? "" : typeof t === "string" ? t :
  t.simpleText ?? t.content ?? (t.runs ? t.runs.map((r) => r.text).join("") : "");

function parseYouTube(html) {
  const loggedIn = /"LOGGED_IN":true/.test(html);
  const raw = extractJsonAfter(html, "ytInitialData = ") || extractJsonAfter(html, 'ytInitialData"] = ');
  if (!raw) return { loggedIn, videos: [] };
  const data = JSON.parse(raw);
  const videos = [], seen = new Set();
  const push = (v) => { if (v.id && v.title && !seen.has(v.id)) { seen.add(v.id); videos.push(v); } };

  walk(data, (n) => {
    const r = n.videoRenderer || n.gridVideoRenderer;
    if (r) {
      push({
        id: r.videoId,
        title: ytText(r.title),
        channel: ytText(r.ownerText || r.shortBylineText || r.longBylineText),
        meta: ytText(r.publishedTimeText),
        len: ytText(r.lengthText)
      });
      return false;
    }
    const l = n.lockupViewModel;
    if (l) {
      if (l.contentType === "LOCKUP_CONTENT_TYPE_VIDEO") {
        const md = l.metadata?.lockupMetadataViewModel;
        const rows = (md?.metadata?.contentMetadataViewModel?.metadataRows || [])
          .map((row) => (row.metadataParts || []).map((p) => ytText(p.text)).filter(Boolean));
        let len = "";
        walk(l.contentImage, (x) => { if (x.thumbnailBadgeViewModel && /\d:\d\d/.test(x.thumbnailBadgeViewModel.text || "")) len = x.thumbnailBadgeViewModel.text; });
        push({
          id: l.contentId,
          title: ytText(md?.title),
          channel: rows.length > 1 ? rows[0].join(" · ") : "",
          meta: rows.length ? rows[rows.length - 1].join(" · ") : "",
          len
        });
      }
      return false;
    }
    if (n.reelItemRenderer || n.shortsLockupViewModel) return false; // skip Shorts
  });

  return {
    loggedIn,
    videos: videos.map((v) => ({
      ...v,
      url: `https://www.youtube.com/watch?v=${v.id}`,
      img: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`
    }))
  };
}

/* ---------- Netflix (falcorCache embedded in /browse pages) ---------- */
const nfU = (x) => (x && typeof x === "object" && "$type" in x ? x.value : x);

function parseFalcor(html) {
  const raw = extractJsonAfter(html, "netflix.falcorCache = ");
  if (!raw) return null;
  // Netflix escapes non-ASCII as \xNN, which JSON doesn't allow
  return JSON.parse(raw.replace(/\\x([0-9a-fA-F]{2})/g, "\\u00$1"));
}

function nfVideo(cache, id) {
  const v = cache.videos?.[id] || {};
  const summary = nfU(v.itemSummary) || {};
  const title = nfU(v.title) || summary.title || "";
  let img = "";
  const box = v.boxarts || {};
  for (const size of ["_665x375", "_342x192"]) {
    const b = box[size];
    if (!b) continue;
    img = nfU(b.webp)?.url || nfU(b.jpg)?.url || nfU(b)?.url || "";
    if (img) break;
  }
  if (!img) img = summary.boxArt?.url || "";
  if (!img) walk(v, (x) => { for (const s of Object.values(x)) if (!img && typeof s === "string" && /^https:\/\/.*nflx(so|img)\.net/.test(s)) img = s; });
  const pos = nfU(v.bookmarkPosition), run = nfU(v.runtime) || summary.runtime;
  const progress = pos > 0 && run > 0 ? Math.min(1, pos / run) : null;
  const type = nfU(v.summary)?.type || summary.type || "";
  return { id: String(id), title, img, progress, type };
}

function nfLists(cache) {
  const out = [];
  for (const [listId, list] of Object.entries(cache.lists || {})) {
    if (!list || typeof list !== "object") continue;
    const ctx = nfU(list.context) || "";
    const name = nfU(list.displayName) || "";
    const ids = Object.keys(list)
      .filter((k) => /^\d+$/.test(k))
      .sort((a, b) => a - b)
      .map((k) => {
        const e = list[k];
        const ref = e?.$type === "ref" ? e.value : e?.reference?.$type === "ref" ? e.reference.value : null;
        if (Array.isArray(ref)) { const i = ref.indexOf("videos"); return i >= 0 ? ref[i + 1] : null; }
        return null;
      })
      .filter(Boolean);
    if (ids.length) out.push({ listId, ctx, name, ids });
  }
  return out;
}

/* mode: continue | mylist | series | movies */
function parseNetflix(html, mode) {
  const cache = parseFalcor(html);
  if (!cache) return { ok: false, reason: "nocache", items: [] };
  const lists = nfLists(cache);
  let pick = null;
  if (mode === "continue") pick = lists.find((l) => l.ctx === "continueWatching");
  else if (mode === "mylist") pick = lists.find((l) => l.ctx === "queue") || lists.sort((a, b) => b.ids.length - a.ids.length)[0];
  else pick = lists.find((l) => !["continueWatching", "queue", "billboard", "bigRow"].includes(l.ctx) && l.ids.length >= 4) || lists[0];
  if (!pick) return { ok: true, reason: "empty", items: [] };
  const items = pick.ids.map((id) => nfVideo(cache, id)).filter((v) => v.title);
  const base = mode === "continue" ? "https://www.netflix.com/watch/" : "https://www.netflix.com/title/";
  return { ok: true, name: pick.name, items: items.map((v) => ({ ...v, url: base + v.id })) };
}


/* ---------- Netflix DOM reader (current client-rendered UI, 2026) ----------
   Rows are found by grouping title links under the nearest ancestor that has a heading. */
const NF_ROW_KIND = [
  ["continue", /weiterschauen|continue watching|fortsetzen|weiter ansehen/i],
  ["mylist", /meine liste|my list/i]
];
function nfAbs(href) { try { return new URL(href, "https://www.netflix.com").toString(); } catch { return ""; } }
function nfHeadingOf(node) {
  const h = node.querySelector(':scope h2, :scope h3, :scope [role="heading"], :scope [data-uia*="row-title"], :scope [class*="rowHeader"]');
  return h && !h.closest("nav, [data-uia^='navigation']") ? h.textContent.trim() : "";
}
function nfRowOf(a) {
  const known = a.closest(".carousel-row, [data-list-context], .lolomoRow");
  if (known) return known;
  let n = a.parentElement;
  for (let i = 0; n && i < 10; i++, n = n.parentElement) if (nfHeadingOf(n)) return n;
  return null;
}
function nfProgressNear(a) {
  let n = a;
  for (let i = 0; n && i < 4; i++, n = n.parentElement) {
    if (i > 0 && n.querySelectorAll("a[href]").length > 1) break; // don't wander into neighbouring cards
    const pb = n.querySelector('[role="progressbar"]');
    if (pb) {
      const now = +pb.getAttribute("aria-valuenow"), max = +pb.getAttribute("aria-valuemax") || 100;
      if (now >= 0 && max > 0) return Math.min(1, now / max);
    }
    const bar = n.querySelector('[class*="progress" i] [style*="width"], .progress-completed');
    const w = bar && parseFloat((bar.getAttribute("style") || "").match(/width:\s*([\d.]+)%/)?.[1]);
    if (w) return w / 100;
  }
  return null;
}
function nfDomRows(doc) {
  const rows = new Map();
  doc.querySelectorAll('a[href*="/title/"], a[href*="/watch/"], a[href*="jbv="]').forEach((a) => {
    if (a.closest("nav, [data-uia^='navigation']")) return;
    // /title/ID, /watch/ID, or /browse?jbv=ID (the current card format)
    const m = (a.getAttribute("href") || "").match(/(?:\/(?:title|watch)\/|[?&]jbv=)(\d+)/);
    if (!m) return;
    const row = nfRowOf(a);
    if (!row) return;
    if (!rows.has(row)) rows.set(row, { name: nfHeadingOf(row), ctx: row.getAttribute("data-list-context") || "", items: [], ids: new Set() });
    const r = rows.get(row);
    const id = m[1];
    if (r.ids.has(id)) return;
    const img = a.querySelector("img") || a.parentElement?.querySelector("img");
    const title = (a.getAttribute("aria-label") || img?.getAttribute("alt") || a.textContent || "").trim();
    if (!title) return;
    r.ids.add(id);
    r.items.push({ id, title, img: img?.currentSrc || img?.getAttribute("src") || "", progress: nfProgressNear(a) });
  });
  return [...rows.values()].filter((r) => r.items.length).map(({ ids, ...r }) => {
    const kind = r.ctx === "continueWatching" ? "continue" : r.ctx === "queue" ? "mylist"
      : (NF_ROW_KIND.find(([, re]) => re.test(r.name)) || [""])[0];
    return { ...r, kind };
  });
}
/* which row to keep for a mode, given the page we're on */
function nfPickRow(rows, mode, path) {
  if (mode === "continue") return rows.find((r) => r.kind === "continue");
  if (mode === "mylist") return rows.find((r) => r.kind === "mylist") || (/my-list/.test(path) ? rows[0] : null);
  return rows.find((r) => !r.kind && r.items.length >= 4) || null; // series / movies: first regular row on the genre page
}
function nfItemUrl(mode, id) {
  return `https://www.netflix.com/${mode === "continue" ? "watch" : "title"}/${id}`;
}

if (typeof module !== "undefined") module.exports = { parseYouTube, parseNetflix, parseFalcor, nfLists, extractJsonAfter };
