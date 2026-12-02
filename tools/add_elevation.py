"""Fill in node elevations in data/graph.json from Open-Meteo (Copernicus DEM, free, no key).

Google Elevation (see tools/build_graph.py) was never set when the graph was built, so every
node elevation was null and the slope features silently did nothing. This script patches the
built graph in place: fetch, then smooth.

The raw DEM is noisy at path-segment scale (30 m pixels, buildings/trees included), so the
elevations are diffused over the graph (20 rounds of neighbour averaging). That keeps the
real trend (campus rises to the north and east) and removes single-pixel spikes that would
otherwise read as 40-90% grades on a flat walk.

Raw fetches are cached in tools/.cache/elevation.json (gitignored), keyed "lat,lon".
Usage: python3 tools/add_elevation.py
"""
import json
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA, CACHE = ROOT / "data", ROOT / "tools" / ".cache"
GRAPH = DATA / "graph.json"
CACHE_FILE = CACHE / "elevation.json"
URL = "https://api.open-meteo.com/v1/elevation?latitude={lats}&longitude={lons}"


def fetch(points):
    cache = json.loads(CACHE_FILE.read_text()) if CACHE_FILE.exists() else {}
    todo = {}
    for lat, lon in points:
        key = f"{lat:.6f},{lon:.6f}"
        if key not in cache:
            todo[key] = (lat, lon)
    items = list(todo.items())
    print(f"fetching {len(items)} new points ({len(cache)} cached)")
    for start in range(0, len(items), 100):  # Open-Meteo allows 100 locations per request
        batch = items[start : start + 100]
        lats = ",".join(str(v[0]) for _, v in batch)
        lons = ",".join(str(v[1]) for _, v in batch)
        for attempt in range(8):
            try:
                req = urllib.request.Request(URL.format(lats=lats, lons=lons), headers={"User-Agent": "rollroute/1.0"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    elev = json.load(r)["elevation"]
                assert len(elev) == len(batch)
                for (key, _), e in zip(batch, elev):
                    cache[key] = e
                break
            except urllib.error.HTTPError as e:
                wait = 5 * (attempt + 1)
                print(f"  batch {start // 100}: HTTP {e.code}, waiting {wait}s")
                time.sleep(wait)
        else:
            raise SystemExit(f"elevation fetch failed at batch {start // 100}")
        CACHE.mkdir(parents=True, exist_ok=True)
        CACHE_FILE.write_text(json.dumps(cache))
        time.sleep(0.6)
    return cache


def smooth(nodes, edges, rounds=20, self_weight=0.5):
    adj = [set() for _ in nodes]
    for a, b, *_ in edges:
        adj[a].add(b)
        adj[b].add(a)
    elev = [n[2] for n in nodes]
    for _ in range(rounds):
        nxt = elev[:]
        for i, nb in enumerate(adj):
            if nb:
                nxt[i] = self_weight * elev[i] + (1 - self_weight) * (sum(elev[j] for j in nb) / len(nb))
        elev = nxt
    return elev


def main():
    g = json.loads(GRAPH.read_text())
    cache = fetch([(n[0], n[1]) for n in g["nodes"]])
    for n in g["nodes"]:
        n[2] = cache[f"{n[0]:.6f},{n[1]:.6f}"]
    elev = smooth(g["nodes"], g["edges"])
    for n, e in zip(g["nodes"], elev):
        n[2] = round(e, 2)
    g["meta"]["sources"] = [s if s else "Open-Meteo elevation (Copernicus DEM, graph-smoothed)" for s in g["meta"]["sources"]]
    GRAPH.write_text(json.dumps(g, separators=(",", ":")))
    print(f"wrote {GRAPH}: {len(g['nodes'])} nodes, elevation {min(elev):.0f}-{max(elev):.0f} m")


if __name__ == "__main__":
    main()
