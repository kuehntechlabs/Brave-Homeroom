# Zen New Tab

A Brave/Chromium new tab page: Zen-style layout in SteamOS colours. Rows for your pages, YouTube, Netflix and Tagesschau, plus a search bar with address-bar-style autocomplete.

## Install / update
1. `brave://extensions` → enable **Developer mode** → **Load unpacked** → this folder.
2. After changes: reload the extension, then open a *new* tab (open tabs keep the old code).

## Features
- **Search:** inline URL completion from history, bookmarks and pinned pages; dropdown with matches and Brave Search suggestions. `↑/↓` move, `Enter` opens, `Tab` accepts, `Esc` closes.
- **Pages:** pinned pages first, then Brave's most-visited. Hover a tile for ×; removing a most-visited site hides it (restorable in ⚙). Add via the + tile or ⚙.
- **YouTube:** your logged-in feed — new from subscriptions or recommendations — parsed from `ytInitialData`. Shorts skipped.
- **Netflix:** continue watching / My List / series / movie suggestions. Netflix renders rows client-side (GraphQL), so `netflix-content.js` reads them from the page (`carousel-row`, `/browse?jbv=ID` cards). `background.js` refreshes that snapshot invisibly via an offscreen iframe when it's older than 30 min; X-Frame-Options/CSP are stripped only for frames this extension opens.
- **Tagesschau:** `https://www.tagesschau.de/api2u/homepage/`.
- Settings (⚙): per-row on/off and source. Synced via `chrome.storage.sync`; feeds cached 10 min in `chrome.storage.local`.

## Keys
`/` focus search · `↓` from search into the rows · arrows move between tiles · `Enter` opens.
Vertical wheel scrolls the page; horizontal swipe or Shift+wheel scrolls a row.

## Files
| File | Purpose |
|---|---|
| `manifest.json` | MV3 manifest |
| `newtab.html/.css/.js` | New tab page, rows, settings |
| `autocomplete.js` | Search bar autocomplete |
| `parsers.js` | YouTube + Netflix parsing (pure, testable) |
| `netflix-content.js` | Reads Netflix rows on netflix.com |
| `background.js`, `offscreen.html/.js` | Invisible Netflix refresh |
