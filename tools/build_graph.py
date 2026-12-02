"""Build data/graph.json: a wheelchair routing network for Berkeley.

Sources:
  data/campus_routes.json, data/entrances.json  traced from UC Berkeley's Wheelchair Users' Campus Guide (tools/trace_map.py)
  tools/.cache/osm.json                         OpenStreetMap paths, sidewalks, crossings, kerbs, benches, bumps (query: tools/osm_query.overpassql)
  Google Elevation API                          ground height at every node, for grades (needs GOOGLE_ELEVATION_KEY; skipped if unset)

Usage: GOOGLE_ELEVATION_KEY=... python3 tools/build_graph.py
"""
import json
import math
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
DATA, CACHE = ROOT / "data", ROOT / "tools" / ".cache"
LAT0 = 37.87
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574

ROADS = {"residential", "tertiary", "secondary", "primary", "unclassified", "living_street"}
PATHS = {"footway", "path", "pedestrian", "cycleway", "service"}
ROUGH = {"paving_stones", "brick", "bricks", "compacted", "wood", "metal_grid", "fine_gravel"}
VERY_ROUGH = {"cobblestone", "sett", "unhewn_cobblestone", "gravel", "pebblestone", "dirt", "ground", "grass", "sand",
              "stepping_stones", "railway_sleepers", "unpaved", "mud", "woodchips", "earth", "rock"}
BLOCKING_BARRIERS = {"turnstile", "cycle_barrier", "stile", "kissing_gate", "full-height_turnstile", "fence", "chain"}

# Edge sources and node/edge flag bits, mirrored in route-core.js.
SRC_OSM, SRC_UCB, SRC_LINK = 0, 1, 2
N_BLOCKED, N_KERB_UNKNOWN, N_BUMP, N_GATE = 1, 2, 4, 8
E_ROAD, E_CROSSING, E_WHEELCHAIR_OK = 1, 2, 4


def local(lat, lon):
    return np.c_[(np.asarray(lon) + 122.26) * KX, (np.asarray(lat) - LAT0) * KY]


def surface_class(tags):
    s, sm = tags.get("surface"), tags.get("smoothness")
    if s in VERY_ROUGH or sm in {"bad", "very_bad", "horrible", "very_horrible", "impassable"}:
        return 2
    if s in ROUGH or sm == "intermediate":
        return 1
    return 0


def walkable(tags):
    hw = tags.get("highway")
    if tags.get("foot") == "no" or tags.get("wheelchair") == "no" or hw == "steps":
        return False
    if tags.get("access") in {"private", "no"} and tags.get("foot") not in {"yes", "designated", "permissive"}:
        return False
    if hw in ROADS:  # a road only counts when its sidewalks aren't mapped separately
        return tags.get("sidewalk") not in {"separate", "no", "none"} and tags.get("sidewalk:both") != "separate"
    return hw in PATHS


def node_flags(tags):
    f = 0
    kerb = tags.get("kerb")
    if kerb == "raised" or tags.get("barrier") in BLOCKING_BARRIERS:
        f |= N_BLOCKED
    elif tags.get("barrier") == "kerb" and kerb is None:
        f |= N_KERB_UNKNOWN
    if tags.get("traffic_calming") in {"hump", "bump", "table", "dip", "cushion", "rumble_strip"}:
        f |= N_BUMP
    if tags.get("barrier") in {"gate", "swing_gate", "lift_gate"}:
        f |= N_GATE
    return f


def polyline_encode(points):
    out, plat, plon = [], 0, 0
    for lat, lon in points:
        for v, prev in ((round(lat * 1e5), plat), (round(lon * 1e5), plon)):
            d = v - prev
            d = ~(d << 1) if d < 0 else d << 1
            while d >= 0x20:
                out.append(chr((0x20 | (d & 0x1F)) + 63))
                d >>= 5
            out.append(chr(d + 63))
        plat, plon = round(lat * 1e5), round(lon * 1e5)
    return "".join(out)


def elevations(points, key):
    """Google Elevation API, 400 points per request, cached by coordinate."""
    cache_file = CACHE / "elevation.json"
    cache = json.loads(cache_file.read_text()) if cache_file.exists() else {}
    keyof = lambda p: f"{p[0]:.6f},{p[1]:.6f}"
    todo = [p for p in points if keyof(p) not in cache]
    for i in range(0, len(todo), 400):
        batch = todo[i : i + 400]
        url = f"https://maps.googleapis.com/maps/api/elevation/json?locations=enc:{polyline_encode(batch)}&key={key}"
        res = json.loads(subprocess.run(["curl", "-s", "-m", "60", url], capture_output=True, text=True, check=True).stdout)
        if res.get("status") != "OK":
            raise SystemExit(f"Elevation API error: {res.get('status')} {res.get('error_message', '')}")
        for p, r in zip(batch, res["results"]):
            cache[keyof(p)] = round(r["elevation"], 2)
        print(f"  elevation {min(i + 400, len(todo))}/{len(todo)}", file=sys.stderr)
        cache_file.write_text(json.dumps(cache))
    return [cache[keyof(p)] for p in points]


def build():
    osm = json.loads((CACHE / "osm.json").read_text())["elements"]
    campus = json.loads((DATA / "campus_routes.json").read_text())
    entrances = json.loads((DATA / "entrances.json").read_text())

    osm_nodes = {e["id"]: e for e in osm if e["type"] == "node"}
    nodes, flags, index, edges, geoms, names = [], [], {}, [], {}, [""]
    name_ix = {"": 0}

    def node_id(key, lat, lon, f=0):
        if key not in index:
            index[key] = len(nodes)
            nodes.append((lat, lon))
            flags.append(f)
        return index[key]

    def dist(a, b):
        (la, oa), (lb, ob) = nodes[a], nodes[b]
        return math.hypot((ob - oa) * KX, (lb - la) * KY)

    for w in osm:
        if w["type"] != "way" or "nodes" not in w or not walkable(w.get("tags", {})):  # "out center" ways carry no nodes
            continue
        t = w["tags"]
        nm = t.get("name", "")
        if nm not in name_ix:
            name_ix[nm] = len(names)
            names.append(nm)
        ef = (E_ROAD if t["highway"] in ROADS else 0) | (E_CROSSING if t.get("footway") == "crossing" else 0) \
            | (E_WHEELCHAIR_OK if t.get("wheelchair") in {"yes", "designated"} else 0)
        ids = [node_id(n, osm_nodes[n]["lat"], osm_nodes[n]["lon"], node_flags(osm_nodes[n].get("tags", {}))) for n in w["nodes"] if n in osm_nodes]
        for a, b in zip(ids, ids[1:]):
            edges.append([a, b, round(dist(a, b), 1), SRC_OSM, surface_class(t), ef, name_ix[nm]])

    osm_count = len(nodes)
    tree = cKDTree(local(*np.array(nodes).T))
    cn = [node_id(f"ucb{i}", lat, lon) for i, (lat, lon) in enumerate(campus["nodes"])]
    for u, v, pts in campus["edges"]:
        a, b = cn[u], cn[v]
        length = float(np.sum(np.hypot(*np.diff(local(*np.array(pts).T), axis=0).T)))
        geoms[len(edges)] = pts
        edges.append([a, b, round(length, 1), SRC_UCB, 0, E_WHEELCHAIR_OK, 0])

    # Join the traced campus network to OpenStreetMap: every campus node within 8 m of a path node
    # (12 m for dead ends, which are usually where the trace stopped short of a street).
    deg = np.zeros(len(nodes), int)
    for e in edges:
        deg[e[0]] += 1
        deg[e[1]] += 1
    links = 0
    for i in cn:
        radius = 12 if deg[i] == 1 else 8
        for j in tree.query_ball_point(local(*np.array([nodes[i]]).T)[0], radius):
            if not flags[j] & N_BLOCKED:
                edges.append([i, j, round(dist(i, j), 1), SRC_LINK, 0, 0, 0])
                links += 1

    # Accessible entrances (red dots) snap to the nearest campus node within 25 m.
    ctree = cKDTree(local(*np.array([nodes[i] for i in cn]).T))
    ent = []
    for lat, lon in entrances:
        d, k = ctree.query(local([lat], [lon])[0])
        if d <= 25:
            ent.append([lat, lon, cn[k]])

    benches, hazards = [], []
    for e in osm:
        t = e.get("tags", {})
        if e["type"] != "node":
            continue
        if t.get("amenity") == "bench" or t.get("leisure") == "picnic_table":
            benches.append([e["lat"], e["lon"], 1 if t.get("backrest") == "yes" else 0])
        if node_flags(t) & (N_BUMP | N_BLOCKED):
            hazards.append([e["lat"], e["lon"], t.get("traffic_calming") or t.get("kerb") or t.get("barrier")])

    places = []
    for e in osm:
        t = e.get("tags", {})
        c = e.get("center") or (e if e["type"] == "node" else None)
        if t.get("name") and "highway" not in t and c:
            places.append([t["name"], round(c["lat"], 6), round(c["lon"], 6)])
    places = sorted({p[0]: p for p in places}.values())

    key = os.environ.get("GOOGLE_ELEVATION_KEY")
    elev = elevations(nodes, key) if key else [None] * len(nodes)
    if not key:
        print("GOOGLE_ELEVATION_KEY not set: grades will be missing until you rebuild with it.", file=sys.stderr)

    out = {
        "meta": {"sources": ["UC Berkeley Wheelchair Users' Campus Guide (Aug 2026)", "OpenStreetMap contributors (ODbL)", "Google Elevation API" if key else None]},
        "nodes": [[round(a, 6), round(b, 6), z, f] for (a, b), z, f in zip(nodes, elev, flags)],
        "edges": edges,
        "geoms": geoms,
        "names": names,
        "entrances": ent,
        "benches": benches,
        "hazards": hazards,
        "places": places,
    }
    (DATA / "graph.json").write_text(json.dumps(out, separators=(",", ":")))
    print(f"{len(nodes)} nodes ({osm_count} OSM, {len(cn)} campus), {len(edges)} edges ({links} campus links), "
          f"{len(ent)} entrances, {len(benches)} benches, {len(hazards)} hazards, {len(places)} places")


if __name__ == "__main__":
    build()
