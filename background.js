"use strict";
/* Refreshes the Netflix snapshot invisibly: an offscreen document embeds netflix.com in an
   iframe (with your cookies); netflix-content.js runs inside that frame and saves the rows.
   Netflix forbids framing via X-Frame-Options / CSP frame-ancestors, so we drop those two
   headers — only for sub-frames that this extension itself opens. */

const RULE_ID = 1;
const TIMEOUT = 20000;
let running = null;

async function allowFraming() {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [RULE_ID],
    addRules: [{
      id: RULE_ID,
      priority: 1,
      action: {
        type: "modifyHeaders",
        responseHeaders: [
          { header: "x-frame-options", operation: "remove" },
          { header: "content-security-policy", operation: "remove" }
        ]
      },
      condition: {
        urlFilter: "||netflix.com/",
        resourceTypes: ["sub_frame"],
        initiatorDomains: [chrome.runtime.id]
      }
    }]
  });
}

async function waitForSnapshot(mode, since) {
  const end = Date.now() + TIMEOUT;
  while (Date.now() < end) {
    const { nf_snap = {} } = await chrome.storage.local.get("nf_snap");
    if (nf_snap[mode]?.at > since) return "ok";
    if (nf_snap._debug?.at > since && nf_snap._debug.loggedOut) return "loggedout";
    await new Promise((r) => setTimeout(r, 500));
  }
  return "timeout";
}

async function refreshHidden(mode) {
  if (running) return running;
  running = (async () => {
    const since = Date.now();
    try {
      await allowFraming();
      if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
      await chrome.offscreen.createDocument({
        url: `offscreen.html#${encodeURIComponent(mode)}`,
        reasons: ["DOM_SCRAPING"],
        justification: "Read your Netflix rows for the new tab page"
      });
      return await waitForSnapshot(mode, since);
    } catch {
      return "error";
    } finally {
      chrome.offscreen.closeDocument().catch(() => {});
    }
  })().finally(() => { running = null; });
  return running;
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "nf-refresh") {
    refreshHidden(msg.mode).then((result) => reply({ result }));
    return true; // async reply
  }
});

/* toolbar button (and Alt+Shift+S) opens the side panel */
const panelOnAction = () => chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
chrome.runtime.onInstalled.addListener(panelOnAction);
chrome.runtime.onStartup.addListener(panelOnAction);
