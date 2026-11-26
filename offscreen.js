"use strict";
/* Hidden page: loads the Netflix page for the requested mode in an iframe.
   netflix-content.js (all_frames) does the reading inside the frame. */
const URLS = {
  continue: "https://www.netflix.com/browse",
  mylist: "https://www.netflix.com/browse/my-list",
  series: "https://www.netflix.com/browse/genre/83",
  movies: "https://www.netflix.com/browse/genre/34399"
};
const mode = decodeURIComponent(location.hash.slice(1)) || "continue";
const f = document.createElement("iframe");
f.style.cssText = "width:1440px;height:2400px;border:0";
// a sandbox without allow-top-navigation stops Netflix from frame-busting the page
f.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
f.src = URLS[mode] || URLS.continue;
document.body.append(f);
