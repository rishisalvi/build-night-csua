// Contextual UC Berkeley place search and fuzzy matcher.
// Handles nicknames (VLSB, RSF, MLK, BART, Moffitt), building/number variants
// ("Foothill Building 4" -> "Foothill Hillside 4", "Foothill Building 7" ->
// "Foothill Hillside 6 - 8"), typos, and filters out noisy OSM entries.

const CAMPUS_CENTER = [37.8719, -122.2585];

// Entries in OSM that are bare building refs, non-places, or misplaced duplicate pins.
// Note: OSM's "Moffitt Library" pin sits at C V Starr East Asian Library; the real
// building is "Moffitt Undergraduate Library".
const EXCLUDED_NAMES = new Set([
  "moffitt library",
  "gym",
  "residence hall",
  "suites",
  "cafeteria",
  "free library",
  "little free library",
  "student union piano",
  "a gate",
  "mitchell monument",
  "sculpture and dancing",
]);

const JUNK_RX = /^(?:\d+[a-z]?|[a-z]|[a-z]\d|ps\d+|entrance to .*|albert einstein.*|washington rallying.*)$/i;

const FILLER_WORDS = new Set([
  "the", "of", "at", "in", "on", "to", "for",
  "bldg", "building", "bld", "uc", "berkeley", "cal", "university",
]);

const WEAK_WORDS = new Set(["hall", "library", "lib", "center", "centre", "campus", "house", "housing"]);

// Canonical UC Berkeley nicknames, abbreviations, and common queries -> exact graph.places name.
const ALIASES = {
  "moffitt": "Moffitt Undergraduate Library",
  "moffitt library": "Moffitt Undergraduate Library",
  "moffit": "Moffitt Undergraduate Library",
  "moffit library": "Moffitt Undergraduate Library",
  "doe": "Doe Memorial Library",
  "doe library": "Doe Memorial Library",
  "doe lib": "Doe Memorial Library",
  "main library": "Doe Memorial Library",
  "main stacks": "Main Stacks",
  "stacks": "Main Stacks",
  "bancroft": "Bancroft Library",
  "east asian library": "C V Starr East Asian Library",
  "cv starr": "C V Starr East Asian Library",
  "starr": "C V Starr East Asian Library",
  "vlsb": "Valley Life Sciences Building",
  "life sciences": "Valley Life Sciences Building",
  "rsf": "Recreational Sports Facility",
  "rec sports": "Recreational Sports Facility",
  "recsports": "Recreational Sports Facility",
  "mlk": "Martin Luther King Jr. Student Union",
  "mlk union": "Martin Luther King Jr. Student Union",
  "mlk student union": "Martin Luther King Jr. Student Union",
  "student union": "Martin Luther King Jr. Student Union",
  "asuc": "Martin Luther King Jr. Student Union",
  "csua": "Soda Hall",
  "campanile": "The Campanile (Sather Tower)",
  "sather tower": "The Campanile (Sather Tower)",
  "haas": "Haas School of Business",
  "haas business": "Haas School of Business",
  "haas school": "Haas School of Business",
  "evans": "Evans Hall",
  "hearst mining": "Hearst Memorial Mining Building",
  "hearst mining building": "Hearst Memorial Mining Building",
  "mining circle": "Hearst Mining Circle",
  "hearst gym": "Hearst Memorial Gymnasium",
  "memorial stadium": "California Memorial Stadium",
  "cal memorial stadium": "California Memorial Stadium",
  "cal stadium": "California Memorial Stadium",
  "greek theatre": "Hearst Greek Theatre",
  "greek theater": "Hearst Greek Theatre",
  "barrows": "Social Sciences Building",
  "barrows hall": "Social Sciences Building",
  "wurster": "Bauer Wurster Hall",
  "wurster hall": "Bauer Wurster Hall",
  "blackwell": "David Blackwell Hall",
  "blackwell hall": "David Blackwell Hall",
  "martinez": "Maximo Martinez Commons",
  "martinez commons": "Maximo Martinez Commons",
  "li ka shing": "Li Ka Shing Center",
  "lks": "Li Ka Shing Center",
  "koshland": "Koshland Hall",
  "koshland library": "Marian Koshland Bioscience & Natural Resources Library",
  "bart": "Shattuck Square & Center Street (Downtown Berkeley BART)",
  "berkeley bart": "Shattuck Square & Center Street (Downtown Berkeley BART)",
  "downtown bart": "Shattuck Square & Center Street (Downtown Berkeley BART)",
  "downtown berkeley bart": "Shattuck Square & Center Street (Downtown Berkeley BART)",
  "clark kerr": "Clark Kerr Campus",
  "ck": "Clark Kerr Campus",
  "foothill": "Foothill Student Housing",
  "foothill dorms": "Foothill Student Housing",
  "foothill housing": "Foothill Student Housing",
  "sproul": "Sproul Hall",
  "sproul plaza": "Sproul Hall",
  "glade": "Doe Memorial Library",
  "memorial glade": "Doe Memorial Library",
  "unit 1": "Cheney Hall",
  "unit 2": "Ehrman Hall",
  "unit 3": "Norton Hall",
  "fsm": "Free Speech Movement Cafe",
  "fsm cafe": "Free Speech Movement Cafe",
  "gbc": "Golden Bear Cafe",
};

export function normalizeText(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function editDistance(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    let rowMin = cur[0];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > 2) return 3;
    prev = cur;
  }
  return prev[n];
}

function approxDistM(lat, lon) {
  const dy = (lat - CAMPUS_CENTER[0]) * 111320;
  const dx = (lon - CAMPUS_CENTER[1]) * 111320 * Math.cos((CAMPUS_CENTER[0] * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

// Expand numeric ranges like "Foothill Hillside 6 - 8" into searchable numbers [6, 7, 8].
function expandRangeTokens(name) {
  const extra = [];
  const m = name.match(/(\d+)\s*-\s*(\d+)\b/);
  if (m) {
    const a = +m[1], b = +m[2];
    if (b > a && b - a <= 10) {
      for (let k = a; k <= b; k++) extra.push(String(k));
    }
  }
  return extra;
}

function qualityBias(name, lat, lon) {
  let bonus = 0;
  const d = approxDistM(lat, lon);
  if (d < 700) bonus += 30;
  else if (d < 1300) bonus += 15;
  if (/\b(hall|library|building|center|gymnasium|pavilion|theatre|theater|commons|stadium|gate|union|tower|cafe|hillside|la loma)\b/i.test(name)) {
    bonus += 25;
  }
  if (/\b(parking|lot|garage|diamond|clubhouse|dance studio|parklet|manor)\b/i.test(name)) {
    bonus -= 60;
  }
  if (name.includes("&") && !/bart/i.test(name)) {
    bonus -= 45;
  }
  return bonus;
}

// Resolve contextual Foothill building numbers:
// Buildings 1-3 are La Loma 1-3; 4, 5, 9 are Hillside 4, 5, 9; 6-8 are Hillside 6 - 8.
function matchFoothillBuilding(normQuery, byNormName) {
  const m = normQuery.match(/^foothill(?:\s+(?:building|bldg|bld|hall|house|hillside|la loma|dorm))?\s*(\d+)$/);
  if (!m) return null;
  const num = +m[1];
  let target = null;
  if (num >= 1 && num <= 3) target = `foothill la loma ${num}`;
  else if (num === 4 || num === 5 || num === 9) target = `foothill hillside ${num}`;
  else if (num >= 6 && num <= 8) target = "foothill hillside 6 8";
  return target ? byNormName.get(target) || null : null;
}

export function buildPlaceIndex(rawPlaces) {
  const entries = [];
  const byNormName = new Map();
  const byExactLower = new Map();

  for (const p of rawPlaces) {
    const [name, lat, lon] = p;
    const lower = name.toLowerCase();
    if (EXCLUDED_NAMES.has(lower) || JUNK_RX.test(name.trim())) continue;
    const norm = normalizeText(name);
    if (!norm) continue;
    const baseTokens = norm.split(" ");
    const rangeTokens = expandRangeTokens(name);
    const tokens = Array.from(new Set([...baseTokens, ...rangeTokens]));
    const coreTokens = tokens.filter((t) => !FILLER_WORDS.has(t));
    const entry = {
      name,
      at: [lat, lon],
      norm,
      tokens,
      coreTokens: coreTokens.length ? coreTokens : tokens,
      bias: qualityBias(name, lat, lon),
    };
    entries.push(entry);
    byNormName.set(norm, entry);
    byExactLower.set(lower, entry);
  }

  // Pre-resolve alias map to actual entries in this graph.
  const aliasMap = new Map();
  for (const [k, targetName] of Object.entries(ALIASES)) {
    const target = byExactLower.get(targetName.toLowerCase()) || byNormName.get(normalizeText(targetName));
    if (target) aliasMap.set(normalizeText(k), target);
  }

  return { entries, byNormName, aliasMap };
}

function tokenMatchScore(qTok, entryTokens) {
  let best = 0;
  for (const eTok of entryTokens) {
    if (eTok === qTok) return 1.0;
    if (eTok.startsWith(qTok) && qTok.length >= 2) {
      best = Math.max(best, 0.85);
      continue;
    }
    if (qTok.length >= 4 && eTok.length >= 4) {
      const maxD = qTok.length >= 8 ? 2 : 1;
      const d = editDistance(qTok, eTok);
      if (d <= maxD) best = Math.max(best, d === 1 ? 0.72 : 0.6);
    }
  }
  return best;
}

export function searchPlaces(index, query, limit = 6) {
  const norm = normalizeText(query);
  if (!norm || /^\d+$/.test(norm)) return [];

  // 1. Contextual Foothill building rule ("Foothill Building 4" -> "Foothill Hillside 4")
  const foothillHit = matchFoothillBuilding(norm, index.byNormName);
  if (foothillHit) {
    return [{ ...foothillHit, score: 1200, reason: "contextual" }];
  }

  // 2. Exact alias or exact normalized name
  const results = new Map();
  const addHit = (entry, score, reason) => {
    const prev = results.get(entry.name);
    if (!prev || score > prev.score) results.set(entry.name, { ...entry, score, reason });
  };

  const aliasHit = index.aliasMap.get(norm);
  if (aliasHit) addHit(aliasHit, 1150, "alias");

  const exactHit = index.byNormName.get(norm);
  if (exactHit) addHit(exactHit, 1100, "exact");

  // Also check partial alias prefix for autocomplete suggestions (e.g. "foothill b", "vls")
  if (norm.length >= 2) {
    for (const [aliasKey, target] of index.aliasMap.entries()) {
      if (aliasKey.startsWith(norm) && aliasKey !== norm) {
        addHit(target, 760 + target.bias, "alias-prefix");
      }
    }
  }

  const rawTokens = norm.split(" ");
  const sigTokens = rawTokens.filter((t) => !FILLER_WORDS.has(t));
  // If user only typed filler/generic words like "building" or "campus", don't guess randomly.
  if (!sigTokens.length && !aliasHit && !exactHit) return [];
  const nonWeak = sigTokens.filter((t) => !WEAK_WORDS.has(t));
  if (!nonWeak.length && !aliasHit && !exactHit) return [];

  for (const entry of index.entries) {
    let score = 0;

    if (entry.norm.startsWith(norm) && norm.length >= 2) {
      score = Math.max(score, 850 - Math.min(40, entry.norm.length - norm.length));
    } else if (entry.norm.includes(norm) && norm.length >= 3) {
      score = Math.max(score, 620 - Math.min(40, entry.norm.length - norm.length));
    }

    // Token-level contextual matching: every significant token must match (exact, prefix, or typo).
    // Filler words like "building" / "bldg" are already stripped from sigTokens.
    let allMatched = true;
    let tokSum = 0;
    let numbersOk = true;
    for (const qt of sigTokens) {
      const s = tokenMatchScore(qt, entry.tokens);
      if (s === 0) {
        // Allow weak words like "library" / "hall" to miss if other strong tokens match strongly.
        if (WEAK_WORDS.has(qt) && nonWeak.length > 0) {
          tokSum -= 0.15;
          continue;
        }
        allMatched = false;
        break;
      }
      if (/^\d+$/.test(qt) && !entry.tokens.includes(qt)) numbersOk = false;
      tokSum += s;
    }

    if (allMatched && numbersOk && sigTokens.length > 0) {
      const avg = tokSum / sigTokens.length;
      const extraPenalty = Math.max(0, entry.coreTokens.length - sigTokens.length) * 18;
      const tokenScore = Math.round(700 * avg) - extraPenalty;
      score = Math.max(score, tokenScore);
    }

    if (score >= 420) {
      addHit(entry, score + entry.bias, "fuzzy");
    }
  }

  return Array.from(results.values())
    .sort((a, b) => b.score - a.score || a.name.length - b.name.length)
    .slice(0, limit);
}

export function resolvePlace(index, query) {
  const hits = searchPlaces(index, query, 3);
  if (!hits.length) return null;
  const best = hits[0];
  return {
    at: best.at,
    name: best.name,
    place: true,
    matched: normalizeText(best.name) !== normalizeText(query),
    alternatives: hits.slice(1).map((h) => h.name),
  };
}
