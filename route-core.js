// Wheelchair routing over data/graph.json (built by tools/build_graph.py). Runs in the browser and in node tests.
// Flag bits and sources must match tools/build_graph.py.
export const SRC = { OSM: 0, UCB: 1, LINK: 2 };
const N_BLOCKED = 1, N_KERB_UNKNOWN = 2, N_BUMP = 4, N_GATE = 8;
const E_ROAD = 1, E_CROSSING = 2, E_WHEELCHAIR_OK = 4;
const LAT0 = 37.87, KX = 111320 * Math.cos((LAT0 * Math.PI) / 180), KY = 110574;
const FT = 3.28084;

export const DEFAULTS = { maxGrade: 0.05, avoidRough: true, preferOfficial: true, restEvery: 200 };

export function loadGraph(g) {
  const n = g.nodes.length;
  const adj = Array.from({ length: n }, () => []);
  g.edges.forEach((e, i) => { adj[e[0]].push(i); adj[e[1]].push(i); });
  // Connected pieces, ignoring blocked nodes. Endpoints snap to the biggest piece so a start on a
  // stray plaza path (an island in the map data) still gets a route.
  const comp = new Int32Array(n).fill(-1);
  let main = -1, mainSize = 0;
  for (let s = 0, id = 0; s < n; s++) {
    if (comp[s] >= 0 || g.nodes[s][3] & N_BLOCKED || !adj[s].length) continue;
    let size = 0;
    const stack = [s];
    comp[s] = id;
    while (stack.length) {
      const u = stack.pop();
      size++;
      for (const ei of adj[u]) {
        const e = g.edges[ei], v = e[0] === u ? e[1] : e[0];
        if (comp[v] < 0 && !(g.nodes[v][3] & N_BLOCKED)) { comp[v] = id; stack.push(v); }
      }
    }
    if (size > mainSize) { mainSize = size; main = id; }
    id++;
  }
  return { ...g, adj, comp, main };
}

const xy = (lat, lon) => [(lon + 122.26) * KX, (lat - LAT0) * KY];
export const distM = (a, b) => { const [x1, y1] = xy(a[0], a[1]), [x2, y2] = xy(b[0], b[1]); return Math.hypot(x2 - x1, y2 - y1); };

export function nearestNode(g, lat, lon) {
  let best = -1, bd = Infinity;
  g.nodes.forEach((nd, i) => {
    if (g.comp[i] !== g.main) return;
    const d = distM(nd, [lat, lon]);
    if (d < bd) { bd = d; best = i; }
  });
  return { node: best, dist: bd };
}

// Signed grade walking u -> v. Short edges use a 30 m floor: the elevation source is a 30 m DEM,
// so a grade over less than that is pixel noise, not a slope a wheelchair user would meet.
export function grade(g, e, from) {
  const a = g.nodes[from], b = g.nodes[e[0] === from ? e[1] : e[0]];
  if (a[2] == null || b[2] == null) return 0;
  return (b[2] - a[2]) / Math.max(e[2], 30);
}

export function edgeCost(g, e, from, o) {
  let f = 1;
  if (e[3] === SRC.UCB && o.preferOfficial) f *= 0.75; // official campus wheelchair route
  if (e[5] & E_WHEELCHAIR_OK) f *= 0.9;
  if (e[5] & E_ROAD) f *= 1.4; // street with sidewalks assumed but not mapped: curb ramps unknown
  if (e[4] === 1) f *= o.avoidRough ? 2 : 1.3;
  if (e[4] === 2) f *= o.avoidRough ? 10 : 2;
  const gr = grade(g, e, from), up = gr > 0, s = Math.abs(gr);
  if (s > o.maxGrade * 1.6) f *= 30;
  else if (s > o.maxGrade) f *= up ? 8 : 5;
  else if (s > 0.02) f *= 1 + (up ? 10 : 5) * (s - 0.02);
  let extra = 0;
  const to = g.nodes[e[0] === from ? e[1] : e[0]];
  if (to[3] & N_BLOCKED) return Infinity;
  if (to[3] & N_KERB_UNKNOWN) extra += 20;
  if (to[3] & N_BUMP) extra += 15;
  if (to[3] & N_GATE) extra += 15;
  return e[2] * f + extra;
}

class Heap {
  constructor() { this.a = []; }
  push(k, v) { const a = this.a; a.push([k, v]); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
    return top;
  }
  get size() { return this.a.length; }
}

export function shortestPath(g, src, dst, o = DEFAULTS) {
  const dist = new Float64Array(g.nodes.length).fill(Infinity), prevE = new Int32Array(g.nodes.length).fill(-1);
  dist[src] = 0;
  const h = new Heap();
  h.push(0, src);
  while (h.size) {
    const [d, u] = h.pop();
    if (d > dist[u]) continue;
    if (u === dst) break;
    for (const ei of g.adj[u]) {
      const e = g.edges[ei], v = e[0] === u ? e[1] : e[0];
      const nd = d + edgeCost(g, e, u, o);
      if (nd < dist[v]) { dist[v] = nd; prevE[v] = ei; h.push(nd, v); }
    }
  }
  if (dist[dst] === Infinity) return null;
  const steps = [];
  for (let v = dst; v !== src; ) {
    const e = g.edges[prevE[v]], u = e[0] === v ? e[1] : e[0];
    steps.push({ edge: prevE[v], from: u, to: v });
    v = u;
  }
  return steps.reverse();
}

const label = (g, e) => e[3] === SRC.LINK ? null : e[3] === SRC.UCB ? "campus wheelchair route" : g.names[e[6]] || (e[5] & E_CROSSING ? "crosswalk" : e[5] & E_ROAD ? "sidewalk" : "path");
const bearing = (a, b) => { const [x1, y1] = xy(a[0], a[1]), [x2, y2] = xy(b[0], b[1]); return (Math.atan2(x2 - x1, y2 - y1) * 180) / Math.PI; };
export const feet = (m) => m <= 0 ? "0 ft" : m < 4.5 ? `${Math.max(5, Math.round(m * FT))} ft` : m < 160 ? `${Math.round((m * FT) / 10) * 10} ft` : `${(m / 1609.34).toFixed(2)} mi`;

function coords(g, s) {
  const e = g.edges[s.edge], geo = g.geoms[s.edge];
  if (!geo) return [g.nodes[s.from].slice(0, 2), g.nodes[s.to].slice(0, 2)];
  return e[0] === s.from ? geo : [...geo].reverse();
}

// Full route: path, per-segment details for the map, warnings, rest stops and spoken-style directions.
export function planRoute(g, from, to, o = DEFAULTS) {
  const a = nearestNode(g, from[0], from[1]), b = nearestNode(g, to[0], to[1]);
  if (a.dist > 150 || b.dist > 150) return { error: "That spot is outside the area I have accessible-route data for (UC Berkeley and nearby)." };
  const steps = shortestPath(g, a.node, b.node, o);
  if (!steps) return { error: "I couldn't find a step-free route between those places." };

  const segments = steps.map((s) => {
    const e = g.edges[s.edge], gr = grade(g, e, s.from);
    return { ...s, coords: coords(g, s), length: e[2], grade: gr, surface: e[4], official: e[3] === SRC.UCB, road: !!(e[5] & E_ROAD), name: label(g, e),
      caution: Math.abs(gr) > o.maxGrade || e[4] === 2 || (o.avoidRough && e[4] === 1) };
  });

  const warnings = [];
  let along = 0;
  for (const s of segments) {
    const at = along;
    along += s.length;
    const node = g.nodes[s.to], where = node.slice(0, 2);
    if (Math.abs(s.grade) > 0.05) warnings.push({ at, where: s.coords[0], kind: "steep", text: `${s.grade > 0 ? "Uphill" : "Downhill"} ${(Math.abs(s.grade) * 100).toFixed(1)}% for ${feet(s.length)}` });
    if (s.surface === 2 && s.length >= 10) warnings.push({ at, where: s.coords[0], kind: "surface", text: `Rough surface (cobblestone, gravel or dirt) for ${feet(s.length)}` });
    else if (s.surface === 1 && s.length >= 10) warnings.push({ at, where: s.coords[0], kind: "surface", text: `Bumpy surface (brick or pavers) for ${feet(s.length)}` });
    if (node[3] & N_BUMP) warnings.push({ at: along, where, kind: "bump", text: "Speed bump or raised crossing" });
    if (node[3] & N_KERB_UNKNOWN) warnings.push({ at: along, where, kind: "kerb", text: "Curb here: ramp not confirmed" });
    if (node[3] & N_GATE) warnings.push({ at: along, where, kind: "gate", text: "Gate: may be closed" });
  }
  // Merge back-to-back warnings of the same kind so a long rough stretch is one warning, not twenty.
  const merged = warnings.filter((w, i) => !(i && warnings[i - 1].kind === w.kind && w.at - warnings[i - 1].at < 40 && w.kind !== "bump"));

  const total = along;
  const restStops = [];
  if (o.restEvery) {
    const pts = [];
    let d = 0;
    for (const s of segments) { pts.push([d, s.coords[0]]); d += s.length; }
    const used = new Set();
    for (let target = o.restEvery; target < total - o.restEvery / 3; target += o.restEvery) {
      const here = pts.reduce((best, p) => Math.abs(p[0] - target) < Math.abs(best[0] - target) ? p : best)[1];
      let pick = null, pd = 40;
      g.benches.forEach((bn, i) => { const dd = distM(bn, here); if (!used.has(i) && dd < pd) { pd = dd; pick = i; } });
      if (pick !== null) { used.add(pick); restStops.push({ at: target, where: g.benches[pick].slice(0, 2), text: g.benches[pick][2] ? "Bench with backrest" : "Bench" }); }
      else restStops.push({ at: target, where: here, text: "No bench mapped nearby: pause on a level spot here" });
    }
  }

  // Directions: group segments by way name, fold stretches under 15 m into the previous one
  // (short connectors and kinks aren't worth a spoken turn), then name the turn onto each stretch.
  const groups = [];
  for (const s of segments) {
    const c = s.coords, startB = bearing(c[0], c[1]), endB = bearing(c[c.length - 2], c[c.length - 1]);
    const last = groups[groups.length - 1];
    if (last && (s.name === null || last.name === s.name)) { last.length += s.length; last.endB = endB; continue; }
    groups.push({ name: s.name ?? "path", length: s.length, startB, endB });
  }
  const folded = [];
  for (const gr of groups) {
    const last = folded[folded.length - 1];
    if (last && (gr.length < 15 || last.name === gr.name)) { last.length += gr.length; last.endB = gr.endB; continue; }
    if (last && last.length < 15) { gr.length += last.length; folded[folded.length - 1] = gr; continue; }
    folded.push({ ...gr });
  }
  const directions = folded.map((d, i) => {
    let turn = "Start";
    if (i) {
      const diff = ((d.startB - folded[i - 1].endB + 540) % 360) - 180;
      turn = Math.abs(diff) < 35 ? "Continue" : Math.abs(diff) > 150 ? "Make a U-turn" : diff > 0 ? "Turn right" : "Turn left";
    }
    return { turn, name: d.name, length: d.length };
  });

  const steepest = Math.max(0, ...segments.map((s) => Math.abs(s.grade)));
  let steepestAt = 0, acc = 0;
  for (const s of segments) {
    if (Math.abs(s.grade) === steepest) { steepestAt = acc; break; }
    acc += s.length;
  }
  const minutes = segments.reduce((t, s) => t + (s.length / 0.9) * (1 + 6 * Math.max(0, s.grade)), 0) / 60; // ~0.9 m/s manual chair, slower uphill
  return {
    segments, warnings: merged, restStops, distance: total, minutes, steepest, steepestAt,
    roughWarnings: merged.filter((w) => w.kind === "surface").length,
    officialShare: segments.reduce((t, s) => t + (s.official ? s.length : 0), 0) / total,
    hasElevation: g.nodes[a.node][2] != null,
    directions: directions.map(({ turn, name, length }) => ({ turn, name, length,
      text: `${turn === "Start" ? "Start on" : turn === "Continue" ? "Continue on" : turn + " onto"} ${/^[A-Z]/.test(name) ? name : "the " + name} for ${feet(length)}` })),
  };
}
