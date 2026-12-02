export const ALLERGENS = [
  ["milk", "milk"],
  ["eggs", "eggs"],
  ["fish", "fish"],
  ["shellfish", "shellfish"],
  ["tree_nuts", "tree nuts"],
  ["peanuts", "peanuts"],
  ["wheat", "wheat"],
  ["soy", "soy"],
  ["sesame", "sesame"],
  ["gluten", "gluten"],
];

const ALLERGEN_IDS = new Set(ALLERGENS.map(([id]) => id));
const ANIMAL = new Set(["milk", "eggs", "fish", "shellfish"]);
const MARKETS = new Set(["US", "GB", "CA", "AU", "NZ", "IE"]);

export function norm(s) {
  return String(s ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normAllergen(s) {
  return norm(s).replace(/ /g, "_");
}

export function allergenLabel(id) {
  return ALLERGENS.find(([key]) => key === normAllergen(id))?.[1] ?? norm(id);
}

export function safeSlug(s) {
  return typeof s === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s) ? s : null;
}

export function safeMarket(s) {
  const m = String(s ?? "US").toUpperCase();
  return MARKETS.has(m) ? m : null;
}

/**
 * present, absent, or unknown.
 * Unknown must never be spoken as "free of".
 * Wheat present implies gluten present. A vegan flag implies milk, eggs, fish,
 * and shellfish are absent unless the chain explicitly says otherwise.
 */
export function allergenState(item, id) {
  const key = normAllergen(id);
  const obj = item?.allergens;
  if (obj && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, key)) {
    if (obj[key] === true) return "present";
    if (obj[key] === false) return "absent";
  } else {
    const present = (item?.allergens_present || []).map(normAllergen);
    const absent = (item?.allergens_absent || []).map(normAllergen);
    if (present.includes(key)) return "present";
    if (absent.includes(key)) return "absent";
  }
  if (key === "gluten" && allergenState(item, "wheat") === "present") return "present";
  if (item?.vegan === true && ANIMAL.has(key)) return "absent";
  if (key === "gluten" && item?.dietary_tags?.gluten_free === true && allergenState(item, "wheat") !== "present") {
    return "absent";
  }
  return "unknown";
}

export function emptyProfile() {
  return { avoid: [], diet: "any", lowerSodium: false, higherProtein: false, health: "blood-pressure" };
}

export function cleanProfile(input) {
  const base = emptyProfile();
  const avoid = Array.isArray(input?.avoid) ? input.avoid.map(normAllergen).filter((id) => ALLERGEN_IDS.has(id)) : [];
  base.avoid = [...new Set(avoid)];
  if (input?.diet === "vegan" || input?.diet === "vegetarian") base.diet = input.diet;
  base.lowerSodium = Boolean(input?.lowerSodium);
  base.higherProtein = Boolean(input?.higherProtein);
  if (input?.health === "blood-sugar" || input?.health === "filling" || input?.health === "blood-pressure") {
    base.health = input.health;
  }
  return base;
}

export function judge(item, profile) {
  const p = cleanProfile(profile);
  const present = p.avoid.filter((id) => allergenState(item, id) === "present");
  const unknown = p.avoid.filter((id) => allergenState(item, id) === "unknown");
  if (present.length) return { flag: "avoid", present, unknown };
  if (p.diet === "vegan" && item?.vegan !== true) return { flag: "diet", present, unknown, diet: "vegan" };
  if (p.diet === "vegetarian" && item?.vegetarian !== true && item?.vegan !== true) {
    return { flag: "diet", present, unknown, diet: "vegetarian" };
  }
  if (p.lowerSodium && !(typeof item?.sodium === "number" && item.sodium <= 600)) {
    return { flag: "diet", present, unknown, reason: "sodium" };
  }
  if (p.higherProtein && !(typeof item?.protein === "number" && item.protein >= 20)) {
    return { flag: "diet", present, unknown, reason: "protein" };
  }
  if (unknown.length) return { flag: "unknown", present, unknown };
  return { flag: "ok", present, unknown };
}

export function filterItems(items, profile, { category, query, includeUnknown = false } = {}) {
  const q = norm(query);
  const wantCategory = category && category !== "All" ? norm(category) : "";
  const out = [];
  for (const item of items || []) {
    if (!item || item.status === "discontinued") continue;
    if (wantCategory && norm(item.category) !== wantCategory) continue;
    if (q && !norm(item.name).includes(q) && !norm(item.category).includes(q)) continue;
    const verdict = judge(item, profile);
    if (!q) {
      if (verdict.flag === "avoid" || verdict.flag === "diet") continue;
      if (verdict.flag === "unknown" && !includeUnknown) continue;
    }
    out.push({ item, ...verdict });
  }
  return out;
}

export function matchRestaurants(restaurants, query, limit = 8) {
  const list = Array.isArray(restaurants) ? restaurants : [];
  const q = norm(query);
  if (!q) {
    return [...list].sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999)).slice(0, Math.max(limit, 12));
  }
  const scored = [];
  for (const r of list) {
    const n = norm(r.name);
    const slug = norm(String(r.slug ?? "").replace(/-/g, " "));
    let score = 0;
    if (n === q || slug === q) score = 100;
    else if (n.startsWith(q) || slug.startsWith(q)) score = 80;
    else if (n.includes(q) || slug.includes(q)) score = 60;
    else if (q.split(" ").every((t) => n.includes(t) || slug.includes(t))) score = 50;
    if (score) scored.push({ r, score, rank: r.rank ?? 9999 });
  }
  scored.sort((a, b) => b.score - a.score || a.rank - b.rank || norm(a.r.name).length - norm(b.r.name).length);
  return scored.slice(0, limit).map((s) => s.r);
}

const MAIN_CATEGORY = /entr[eé]e|sandwich|burger|wrap|salad|bowl|taco|pizza|chicken|grill|meal|combo|platter/i;
const LATER_CATEGORY = /beverage|drink|coffee|tea|soda|shake|smoothie|sauce|dressing|condiment|dessert/i;
const MID_CATEGORY = /breakfast|side|kid|bakery|biscuit|treat/i;

/** 0 main dishes, 1 breakfast and sides, 2 drinks, sauces, and desserts. */
export function categoryRank(name) {
  const label = String(name || "");
  if (LATER_CATEGORY.test(label)) return 2;
  if (MAIN_CATEGORY.test(label)) return 0;
  if (MID_CATEGORY.test(label)) return 1;
  return 1;
}

export function categoriesOf(items) {
  const counts = new Map();
  for (const item of items || []) {
    if (!item || item.status === "discontinued" || !item.category) continue;
    counts.set(item.category, (counts.get(item.category) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => categoryRank(a[0]) - categoryRank(b[0]) || b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name);
}

/** Main dishes first, highest protein first, when the whole menu is showing. */
export function prioritizeFood(rows) {
  return [...(rows || [])].sort((a, b) => {
    const byCategory = categoryRank(a?.item?.category) - categoryRank(b?.item?.category);
    if (byCategory) return byCategory;
    return (b?.item?.protein ?? -1) - (a?.item?.protein ?? -1);
  });
}

/**
 * Voice commands while a menu is open. Anything we don't recognize becomes a dish search,
 * so a misheard phrase still looks for food instead of doing nothing.
 */
const SEARCH_NUMBERS = ["min_protein", "max_calories", "min_calories", "max_carbs", "max_fat", "max_sodium", "max_sugar", "min_fiber"];
const SEARCH_DIETS = new Set(["vegan", "vegetarian", "keto", "low-carb"]);

/** Allow-list for the upstream menu search, so the browser cannot turn this server into an open proxy. */
export function buildSearchQuery(input) {
  const out = new URLSearchParams();
  const q = String(input?.q ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80);
  if (q) out.set("q", q);
  if (input?.restaurant) {
    const restaurant = safeSlug(String(input.restaurant));
    if (!restaurant) return { error: "Unknown restaurant." };
    out.set("restaurant", restaurant);
  }
  const market = safeMarket(input?.market || "US");
  if (!market) return { error: "Unknown country." };
  out.set("market", market);
  if (input?.diet) {
    if (!SEARCH_DIETS.has(input.diet)) return { error: "Unknown diet." };
    out.set("diet", input.diet);
  }
  if (input?.exclude_allergen) {
    const ids = String(input.exclude_allergen).split(",").map(normAllergen).filter((id) => ALLERGEN_IDS.has(id));
    if (ids.length) out.set("exclude_allergen", ids.join(","));
  }
  for (const key of SEARCH_NUMBERS) {
    if (input?.[key] == null || input[key] === "") continue;
    const n = Number(input[key]);
    if (!Number.isFinite(n) || n < 0 || n > 20000) return { error: "That number is out of range." };
    out.set(key, String(n));
  }
  const limit = input?.limit == null || input.limit === "" ? 15 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) return { error: "Too many results." };
  out.set("limit", String(limit));
  if (!out.get("q") && !out.get("restaurant")) return { error: "Say a restaurant or a dish." };
  return { query: out.toString() };
}

export function interpretMenu(text, categories = []) {
  const t = norm(text);
  if (!t) return { type: "noop" };
  if (/\b(order|recommend)\b/.test(t) || t.includes("what should i")) return { type: "order" };
  if (/\b(summary|summarize|overview)\b/.test(t) || t.startsWith("what is on") || t.startsWith("whats on")) {
    return { type: "summary" };
  }
  if (t === "read these" || t === "read them" || t === "read this list" || t === "read the list") {
    return { type: "read-list" };
  }
  if (t === "safe" || t === "safe for me" || t.includes("ok for me") || t.includes("okay for me")) {
    return { type: "category", category: "All" };
  }
  const cat = (categories || []).find((c) => {
    const n = norm(c);
    return n === t || t === `read ${n}` || t === `read the ${n}` || t.endsWith(` ${n}`);
  });
  if (cat && (t.startsWith("read") || t === norm(cat) || t.includes(norm(cat)))) {
    return { type: "category", category: cat };
  }
  return { type: "find-item", query: String(text).trim() };
}
