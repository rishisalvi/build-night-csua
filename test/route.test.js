import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadGraph, shortestPath, planRoute, edgeCost, DEFAULTS } from "../route-core.js";
import { buildPlaceIndex, resolvePlace } from "../place-search.js";

// Tiny hand-made network: A-B-D is short but has a raised curb at B; A-C-D is longer and clear.
const tiny = () => loadGraph({
  nodes: [[37.87, -122.26, 50, 0], [37.8701, -122.26, 50, 1], [37.87, -122.2601, 50, 0], [37.8702, -122.26, 50, 0]],
  edges: [[0, 1, 11, 0, 0, 0, 0], [1, 3, 11, 0, 0, 0, 0], [0, 2, 9, 0, 0, 0, 0], [2, 3, 30, 0, 0, 0, 0]],
  geoms: {}, names: [""], entrances: [], benches: [], hazards: [], places: [],
});

test("never routes through a raised curb", () => {
  const p = shortestPath(tiny(), 0, 3);
  assert.deepEqual(p.map((s) => s.to), [2, 3]);
});

test("steep and rough edges cost more than flat smooth ones", () => {
  const g = tiny();
  const flat = edgeCost(g, [0, 2, 20, 0, 0, 0, 0], 0, DEFAULTS);
  g.nodes[2][2] = 52; // +2 m over 20 m = 10% uphill
  assert.ok(edgeCost(g, [0, 2, 20, 0, 0, 0, 0], 0, DEFAULTS) > flat * 5);
  g.nodes[2][2] = 50;
  assert.ok(edgeCost(g, [0, 2, 20, 0, 2, 0, 0], 0, DEFAULTS) > flat * 5);
});

test("real Berkeley graph: Sather Gate to Doe Library is step-free", () => {
  const g = loadGraph(JSON.parse(readFileSync(new URL("../data/graph.json", import.meta.url))));
  const r = planRoute(g, [37.87035, -122.25954], [37.87222, -122.25947]);
  assert.ok(!r.error, r.error);
  assert.ok(r.distance > 150 && r.distance < 900, `distance ${r.distance}`);
  assert.ok(r.directions.length > 0);
  const strict = planRoute(g, [37.87035, -122.25954], [37.87222, -122.25947], { ...DEFAULTS, officialOnly: true });
  assert.ok(!strict.error, strict.error);
  assert.ok(strict.officialShare >= r.officialShare, `officialOnly ${strict.officialShare} < default ${r.officialShare}`);
});

test("contextual place search resolves Foothill buildings, Moffitt, and UC Berkeley nicknames", () => {
  const g = JSON.parse(readFileSync(new URL("../data/graph.json", import.meta.url)));
  const idx = buildPlaceIndex(g.places);
  assert.equal(resolvePlace(idx, "Foothill Building 4")?.name, "Foothill Hillside 4");
  assert.equal(resolvePlace(idx, "Foothill Building 7")?.name, "Foothill Hillside 6 - 8");
  assert.equal(resolvePlace(idx, "Foothill bldg 2")?.name, "Foothill La Loma 2");
  assert.equal(resolvePlace(idx, "Moffitt")?.name, "Moffitt Undergraduate Library");
  assert.equal(resolvePlace(idx, "Moffitt Library")?.name, "Moffitt Undergraduate Library");
  assert.equal(resolvePlace(idx, "Doe Library")?.name, "Doe Memorial Library");
  assert.equal(resolvePlace(idx, "VLSB")?.name, "Valley Life Sciences Building");
  assert.equal(resolvePlace(idx, "RSF")?.name, "Recreational Sports Facility");
  assert.equal(resolvePlace(idx, "MLK")?.name, "Martin Luther King Jr. Student Union");
  assert.equal(resolvePlace(idx, "BART")?.name, "Shattuck Square & Center Street (Downtown Berkeley BART)");
  assert.equal(resolvePlace(idx, "building"), null);
});
