"use strict";
/* global $, el, hasChrome, getCfg, store, favicon, hostOf, shortName, capitalize, addPinned */
/* Side panel: pinned pages as app tiles (launchers, not open tabs) + a normal tab list.
   Clicking an app jumps to its open tab in this window, or opens it. */

let winId = null;
let dragId = null;

const isNewTab = (url = "") =>
  url.startsWith(chrome.runtime.getURL("newtab.html")) || /^(chrome|brave):\/\/newtab/.test(url);

async function windowTabs() {
  return chrome.tabs.query({ windowId: winId });
}

/* ---------- apps ---------- */
function appTabFor(app, tabs) {
  const host = hostOf(app.url);
  return tabs.find((t) => t.url?.startsWith(app.url)) || tabs.find((t) => hostOf(t.url || "") === host);
}

async function openApp(app) {
  const tabs = await windowTabs();
  const existing = appTabFor(app, tabs);
  if (existing) return chrome.tabs.update(existing.id, { active: true });
  const [active] = tabs.filter((t) => t.active);
  if (active && isNewTab(active.url)) return chrome.tabs.update(active.id, { url: app.url });
  return chrome.tabs.create({ windowId: winId, url: app.url });
}

async function renderApps() {
  const [cfg, tabs] = await Promise.all([getCfg(), windowTabs()]);
  const active = tabs.find((t) => t.active);
  const tiles = cfg.pages.map((app) => {
    const host = hostOf(app.url);
    const open = !!appTabFor(app, tabs);
    const current = active && hostOf(active.url || "") === host;
    const rm = el("button", { class: "rm", type: "button", "aria-label": `${app.name} entfernen` }, "×");
    rm.addEventListener("click", async (e) => {
      e.stopPropagation();
      const c = await getCfg();
      await store.set("sync", "cfg", { ...c, pages: c.pages.filter((p) => p.url !== app.url) });
    });
    const b = el("button", { class: `app${open ? " open" : ""}${current ? " current" : ""}`, type: "button", title: host, role: "listitem" },
      el("span", { class: "ico" }, el("img", { src: favicon(app.url), alt: "" }), el("span", { class: "dot" })),
      el("span", { class: "label" }, app.name || capitalize(shortName("", host))),
      rm);
    b.addEventListener("click", () => openApp(app));
    return b;
  });
  const add = el("button", { class: "app add", type: "button", "aria-label": "App hinzufügen" },
    el("span", { class: "ico" }, "+"), el("span", { class: "label" }, "Add"));
  add.addEventListener("click", showAddForm);
  $("#apps").replaceChildren(...tiles, add);
}

/* inline "add app" form */
function showAddForm() {
  $("#app-add").hidden = false;
  $("#app-url").value = ""; $("#app-name").value = ""; $("#app-err").textContent = "";
  $("#app-url").focus();
}
$("#app-cancel").addEventListener("click", () => { $("#app-add").hidden = true; });
$("#app-add").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = await addPinned($("#app-name").value, $("#app-url").value);
  if (err) { $("#app-err").textContent = err; return; }
  $("#app-add").hidden = true;
});
$("#app-add").addEventListener("keydown", (e) => { if (e.key === "Escape") $("#app-add").hidden = true; });

/* ---------- tab list ---------- */
async function renderTabs() {
  const tabs = await windowTabs();
  $("#tabs").replaceChildren(...tabs.map((t) => {
    const icon = /^https?:/.test(t.url || "") ? el("img", { src: favicon(t.url), alt: "" }) : el("span", { class: "noicon" });
    const x = el("button", { class: "x", type: "button", "aria-label": "Tab schließen" }, "×");
    x.addEventListener("click", (e) => { e.stopPropagation(); chrome.tabs.remove(t.id); });
    const title = isNewTab(t.url) ? "New tab" : (t.title || t.url || "");
    const li = el("li", {
        class: `${t.active ? "active" : ""}${t.discarded ? " discarded" : ""}`,
        draggable: "true", title: t.url || "", role: "listitem", "data-id": t.id
      },
      icon, el("span", { class: "title" }, title), x);
    li.addEventListener("click", () => chrome.tabs.update(t.id, { active: true }));
    li.addEventListener("auxclick", (e) => { if (e.button === 1) { e.preventDefault(); chrome.tabs.remove(t.id); } });

    // drag to reorder
    li.addEventListener("dragstart", (e) => { dragId = t.id; li.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; });
    li.addEventListener("dragend", () => { dragId = null; li.classList.remove("dragging"); clearDrop(); });
    li.addEventListener("dragover", (e) => {
      if (dragId == null || dragId === t.id) return;
      e.preventDefault();
      const after = e.offsetY > li.offsetHeight / 2;
      clearDrop();
      li.classList.add(after ? "drop-after" : "drop-before");
    });
    li.addEventListener("drop", async (e) => {
      e.preventDefault();
      const id = dragId; // dragend may clear dragId before the async work below finishes
      if (id == null || id === t.id) return;
      const after = li.classList.contains("drop-after");
      clearDrop();
      try {
        const moving = await chrome.tabs.get(id);
        let index = t.index + (after ? 1 : 0);
        if (moving.index < index) index -= 1; // removing the dragged tab shifts the rest
        await chrome.tabs.move(id, { index });
      } catch { /* e.g. can't move between pinned and unpinned tabs */ }
    });
    return li;
  }));
}
function clearDrop() {
  document.querySelectorAll(".drop-before, .drop-after").forEach((n) => n.classList.remove("drop-before", "drop-after"));
}

$("#new-tab").addEventListener("click", () => chrome.tabs.create({ windowId: winId }));

/* ---------- live updates ---------- */
let pending = null;
function refresh() {
  clearTimeout(pending);
  pending = setTimeout(() => { renderApps(); renderTabs(); }, 40);
}

(async () => {
  if (!hasChrome) return;
  winId = (await chrome.windows.getCurrent()).id;
  for (const ev of ["onCreated", "onRemoved", "onUpdated", "onActivated", "onMoved", "onAttached", "onDetached", "onReplaced"]) {
    chrome.tabs[ev].addListener(refresh);
  }
  chrome.storage.onChanged.addListener((c, area) => { if (area === "sync" && c.cfg) renderApps(); });
  refresh();
})();
