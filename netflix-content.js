"use strict";
/* global nfDomRows, nfPickRow, nfItemUrl */
/* Runs on netflix.com. Netflix renders its rows client-side (GraphQL), so the new tab
   can't fetch them directly — instead we snapshot the rows you can see here. */

function modesForPath(path) {
  if (/^\/browse\/my-list/.test(path)) return ["mylist"];
  if (/^\/browse\/genre\/83\b/.test(path)) return ["series"];
  if (/^\/browse\/genre\/34399\b/.test(path)) return ["movies"];
  if (/^\/browse\/?$/.test(path)) return ["continue", "mylist"];
  return [];
}

async function snapshot() {
  const path = location.pathname;
  const modes = modesForPath(path);
  const loggedOut = /^\/(login|LoginHelp|signup)/i.test(path) || (path === "/" && !document.querySelector("[data-uia^='navigation']"));
  if (!modes.length && !loggedOut) return;
  const rows = loggedOut ? [] : nfDomRows(document);
  const { nf_snap = {} } = await chrome.storage.local.get("nf_snap");
  for (const mode of modes) {
    const row = nfPickRow(rows, mode, path);
    if (row) {
      nf_snap[mode] = {
        at: Date.now(),
        name: row.name,
        items: row.items.slice(0, 20).map((v) => ({ ...v, url: nfItemUrl(mode, v.id) }))
      };
    }
  }
  // what we saw, for the new tab's "why is this empty?" line
  nf_snap._debug = { at: Date.now(), path, loggedOut, framed: window.top !== window, rows: rows.map((r) => `${r.name || "(no heading)"}${r.kind ? ` [${r.kind}]` : ""}: ${r.items.length}`) };
  await chrome.storage.local.set({ nf_snap });
}

let timer;
const schedule = () => { clearTimeout(timer); timer = setTimeout(() => snapshot().catch(() => {}), 1200); };
new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
schedule();
