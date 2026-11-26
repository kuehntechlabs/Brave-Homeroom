# Homeroom

A Brave/Chromium new tab page: Zen-style layout in SteamOS colours. Rows for your pages, YouTube, Netflix, Tagesschau, markets, real estate, AI and a custom feed, plus a search bar with address-bar-style autocomplete.

## Install / update
1. `brave://extensions` → enable **Developer mode** → **Load unpacked** → this folder.
2. After changes: reload the extension, then open a *new* tab (open tabs keep the old code).

## Features
- **Search:** inline URL completion from history, bookmarks and pinned pages; dropdown with matches and Brave Search suggestions. `↑/↓` move, `Enter` opens, `Tab` accepts, `Esc` closes.
- **Pages:** pinned pages first, then Brave's most-visited. Hover a tile for ×; removing a most-visited site hides it (restorable in ⚙). Add via the + tile or ⚙.
- **YouTube:** your logged-in feed — new from subscriptions or recommendations — parsed from `ytInitialData`. Shorts skipped.
- **Netflix:** continue watching / My List / series / movie suggestions. Netflix renders rows client-side (GraphQL), so `netflix-content.js` reads them from the page (`carousel-row`, `/browse?jbv=ID` cards). `background.js` refreshes that snapshot invisibly via an offscreen iframe when it's older than 30 min; X-Frame-Options/CSP are stripped only for frames this extension opens.
- **Tagesschau:** `https://www.tagesschau.de/api2u/homepage/`.
- **Markets:** chart tiles per security (default `EUNL.DE` MSCI World, `IS3N.DE` MSCI EM IMI; add more in ⚙ → News by searching name, ticker or ISIN) from Yahoo's unofficial chart API — price, day change, 1M/6M/1Y/5Y sparkline (inline SVG), cached 30 min — followed by Google News on your market keywords.
- **Real Estate:** Google News on landlord keywords (Mietrecht, Vermieter, Mietpreisbremse, Grundsteuer, Heizungsgesetz, Bauzinsen — editable) plus tagesschau search on the first two terms.
- **AI Tech:** The Decoder, Simon Willison, Hacker News (AI, ≥150 points), OpenAI, Anthropic (via Google News) and Hugging Face daily papers, merged by date, max 5 per source.
- **Custom:** any RSS/Atom URL (asks for that site's permission on save) or Google News keywords.
- News rows are cached 15 min. Image-less articles show the source's icon (DuckDuckGo icon service).
- Settings (⚙), in tabs — **Pinned pages · Media · News · Layout**: per-row on/off and source; keywords as tags (Enter adds, × / Backspace removes, combined with OR); Layout sets the row order (drag or ↑/↓). Older keyword strings migrate to tags automatically. Synced via `chrome.storage.sync`; feeds cached 10 min in `chrome.storage.local`.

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
| `feeds.js` | News rows (RSS/Atom/JSON merge) and market chart tiles |
| `netflix-content.js` | Reads Netflix rows on netflix.com |
| `background.js`, `offscreen.html/.js` | Invisible Netflix refresh |
