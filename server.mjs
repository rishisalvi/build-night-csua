import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readPhoto } from "./lib/ask.mjs";
import { isFresh, SERVER_TTL_MS } from "./lib/fresh.mjs";
import { buildSearchQuery, safeMarket, safeSlug } from "./lib/menu.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const LIB = path.join(ROOT, "lib");
const CACHE_DIR = path.join(ROOT, "data", "cache");
const HFF = "https://healthyfastfood.org/api/v1";
const PUBLIC_LIB = new Set(["/fresh.mjs", "/menu.mjs", "/speech.mjs", "/order.mjs"]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

async function loadEnv() {
  let text = "";
  try {
    text = await readFile(path.join(ROOT, ".env"), "utf8");
  } catch {
    return;
  }
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq);
    if (process.env[key] == null) process.env[key] = trimmed.slice(eq + 1);
  }
}

function resolveUnder(root, requestPath) {
  const rel = decodeURIComponent(requestPath).replace(/^\/+/, "");
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}

function send(res, status, body, headers = {}) {
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(payload);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 6_000_000) throw new Error("too large");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function readCache(key) {
  try {
    return JSON.parse(await readFile(path.join(CACHE_DIR, `${key}.json`), "utf8"));
  } catch {
    return null;
  }
}

async function writeCache(key, body) {
  const record = { fetchedAt: Date.now(), body };
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(path.join(CACHE_DIR, `${key}.json`), JSON.stringify(record));
  return record;
}

async function cachedGet(key, url) {
  const saved = await readCache(key);
  if (saved && isFresh(saved.fetchedAt, Date.now(), SERVER_TTL_MS)) {
    return { body: saved.body, fetchedAt: saved.fetchedAt, fromCache: true };
  }
  try {
    const headers = { accept: "application/json" };
    if (process.env.HFF_API_KEY) headers.authorization = `Bearer ${process.env.HFF_API_KEY}`;
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
    if (!response.ok) {
      if (saved && isFresh(saved.fetchedAt, Date.now(), SERVER_TTL_MS)) {
        return { body: saved.body, fetchedAt: saved.fetchedAt, fromCache: true };
      }
      const detail = response.status === 429
        ? "The menu database is busy. Try again in a minute."
        : "The menu database could not answer.";
      return { error: response.status, detail };
    }
    const body = await response.json();
    const record = await writeCache(key, body);
    return { body: record.body, fetchedAt: record.fetchedAt, fromCache: false };
  } catch {
    if (saved && isFresh(saved.fetchedAt, Date.now(), SERVER_TTL_MS)) {
      return { body: saved.body, fetchedAt: saved.fetchedAt, fromCache: true };
    }
    return { error: 502, detail: "The menu database is unreachable. A menu saved on this phone still works." };
  }
}

async function serveFile(res, root, requestPath) {
  const full = resolveUnder(root, requestPath);
  if (!full) {
    res.writeHead(400);
    res.end("Bad path");
    return;
  }
  let file = full;
  try {
    const stat = await import("node:fs/promises").then((fs) => fs.stat(file));
    if (stat.isDirectory()) file = path.join(file, "index.html");
  } catch {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  try {
    const data = await readFile(file);
    const ext = path.extname(file);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  try {
    if (req.method === "GET" && url.pathname === "/api/restaurants") {
      const market = safeMarket(url.searchParams.get("market") || "US");
      if (!market) return send(res, 400, { error: "Unknown country." });
      const got = await cachedGet(`restaurants-${market}`, `${HFF}/restaurants?market=${market}`);
      if (got.error) return send(res, got.error, { error: got.detail });
      return send(res, 200, { fetchedAt: got.fetchedAt, fromCache: got.fromCache, list: got.body });
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/menus/")) {
      const slug = safeSlug(decodeURIComponent(url.pathname.slice("/api/menus/".length)));
      const market = safeMarket(url.searchParams.get("market") || "US");
      if (!slug || !market) return send(res, 400, { error: "Unknown restaurant." });
      const got = await cachedGet(`menu-${market}-${slug}`, `${HFF}/menus/${slug}?market=${market}`);
      if (got.error) return send(res, got.error === 404 ? 404 : got.error, { error: got.error === 404 ? "I don't have that restaurant." : got.detail });
      return send(res, 200, { fetchedAt: got.fetchedAt, fromCache: got.fromCache, menu: got.body });
    }

    if (req.method === "GET" && url.pathname === "/api/search") {
      const built = buildSearchQuery(Object.fromEntries(url.searchParams));
      if (built.error) return send(res, 400, { error: built.error });
      const key = `search-${createHash("sha256").update(built.query).digest("hex").slice(0, 24)}`;
      const got = await cachedGet(key, `${HFF}/search?${built.query}`);
      if (got.error) return send(res, got.error, { error: got.detail });
      return send(res, 200, { fetchedAt: got.fetchedAt, fromCache: got.fromCache, result: got.body });
    }

    if (req.method === "POST" && url.pathname === "/api/ask") {
      let body;
      try {
        body = await readJson(req);
      } catch {
        return send(res, 400, { error: "Invalid image" });
      }
      const result = await readPhoto(body, {
        passcode: req.headers["x-passcode"],
        expected: process.env.APP_PASSCODE,
        apiKey: process.env.ANTHROPIC_API_KEY,
      });
      return send(res, result.status, result.body);
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405);
      res.end("Method not allowed");
      return;
    }

    if (url.pathname.startsWith("/lib/")) {
      const rest = url.pathname.slice("/lib".length);
      if (!PUBLIC_LIB.has(rest)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      await serveFile(res, LIB, rest);
      return;
    }
    const page = url.pathname === "/" ? "/index.html" : url.pathname;
    await serveFile(res, PUBLIC, page);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) send(res, 500, { error: "Something went wrong. Please try again." });
  }
});

await loadEnv();
const port = Number(process.env.PORT) || 4747;
server.listen(port, "0.0.0.0", () => {
  console.log(`Read It listening on ${port}`);
});
