// Runs on your laptop. Opens a real, visible Chrome window, searches Target and Walmart for each
// grocery item, and returns the visible page text plus product links for Claude to read.
// No bot-evasion: if a site shows a "are you human" check, solve it in the window and retry.
import http from "node:http";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { passcodeOk } from "../api/_auth.js";

const PORT = Number(process.env.PORT || 8787);
const PROFILE = fileURLToPath(new URL("./.chrome-profile", import.meta.url));

const STORES = {
  Target: { url: (q) => `https://www.target.com/s?searchTerm=${encodeURIComponent(q)}`, product: 'a[href*="/p/"]' },
  Walmart: { url: (q) => `https://www.walmart.com/search?q=${encodeURIComponent(q)}`, product: 'a[href*="/ip/"]' },
};
const BLOCKED = /robot or human|verify you are human|captcha|access denied|page is currently unavailable/i;

export function parseItems(body) {
  const items = body?.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 15) throw new Error("Send 1 to 15 items");
  if (!items.every((i) => typeof i === "string" && i.trim() && i.length <= 100)) throw new Error("Invalid item");
  return items.map((i) => i.trim());
}

let browser;
async function getBrowser() {
  // Persistent profile keeps your chosen store/ZIP and cookies between runs.
  browser ??= await chromium.launchPersistentContext(PROFILE, { channel: "chrome", headless: false, viewport: null });
  return browser;
}

async function searchStore(page, store, item) {
  const { url, product } = STORES[store];
  try {
    await page.goto(url(item), { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForSelector(product, { timeout: 12_000 }).catch(() => {}); // results render with JavaScript
    await page.mouse.wheel(0, 4000); // load the lazy results below the sponsored row
    await page.waitForTimeout(1500);
    const text = (await page.innerText("body")).replace(/\s+\n/g, "\n").slice(0, 8000);
    if (BLOCKED.test(text.slice(0, 3000))) return { store, item, url: page.url(), error: "blocked by the site's bot check" };
    const links = await page.$$eval(product, (as) =>
      [...new Map(as.map((a) => [a.href.split("?")[0], a.innerText.trim().replace(/\s+/g, " ")])).entries()]
        .filter(([, t]) => t).slice(0, 25).map(([href, t]) => `${t.slice(0, 120)} -> ${href}`),
    );
    return { store, item, url: page.url(), text, links };
  } catch (e) {
    return { store, item, url: url(item), error: e.message.split("\n")[0] };
  }
}

async function search(items) {
  const ctx = await getBrowser();
  // One tab per store, stores in parallel, items one at a time per store.
  const perStore = await Promise.all(Object.keys(STORES).map(async (store) => {
    const page = await ctx.newPage();
    const out = [];
    for (const item of items) out.push(await searchStore(page, store, item));
    await page.close();
    return out;
  }));
  return perStore.flat();
}

let queue = Promise.resolve(); // one search at a time; they share the browser
function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.APP_PASSCODE) throw new Error("Set APP_PASSCODE (same value as on Vercel) before starting.");
  http.createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/search") return send(res, 404, { error: "Not found" });
    if (!passcodeOk(req.headers["x-passcode"], process.env.APP_PASSCODE)) return send(res, 401, { error: "Wrong passcode." });
    let raw = "";
    req.on("data", (c) => { raw += c; if (raw.length > 20_000) req.destroy(); });
    req.on("end", () => {
      let items;
      try { items = parseItems(JSON.parse(raw)); } catch (e) { return send(res, 400, { error: e.message }); }
      console.log(`Searching ${items.length} items…`);
      queue = queue.then(() => search(items))
        .then((results) => send(res, 200, { results }))
        .catch((e) => { console.error(e); send(res, 500, { error: "Scraper failed. Check the laptop terminal." }); });
    });
  }).listen(PORT, () => console.log(`Scraper listening on http://localhost:${PORT}`));
}
