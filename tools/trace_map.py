"""Turn UC Berkeley's Wheelchair Users' Campus Guide (a PDF that is one big picture) into data.

Outputs (in data/):
  campus_routes.json  traced wheelchair-route network: nodes [lat, lon] and edges [u, v, [[lat, lon], ...]]
  entrances.json      accessible entrances (the red dots) as [lat, lon]
  campus_map.webp     the map warped north-up, for a Google Maps ground overlay, plus its bounds

Usage: python3 tools/trace_map.py WheelchairUsersCampusGuide.pdf tools/georef.json
Georeferencing comes from street corners matched between the map and OpenStreetMap (see georef.json).
"""
import json
import re
import sys
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from skimage.measure import approximate_polygon
from skimage.morphology import disk, remove_small_objects, skeletonize

Image.MAX_IMAGE_PIXELS = None
OUT = Path(__file__).resolve().parent.parent / "data"
HALF = 2  # trace at half resolution (~0.3 m per pixel): lines stay ~7 px wide and it runs 4x faster


def extract_jpeg(pdf: bytes) -> Image.Image:
    m = re.search(rb"/Filter/DCTDecode/Height (\d+)/Length (\d+).*?>>\s*stream\r?\n", pdf, re.S)
    if not m:
        raise SystemExit("No embedded JPEG found; has the PDF format changed?")
    return Image.open(BytesIO(pdf[m.end() : m.end() + int(m.group(2))])).convert("RGB")


def make_projection(georef):
    A = np.array(georef["A"])  # full-res pixel (x, y, 1) -> local metres (east, north)
    lat0, kx, ky = georef["LAT0"], georef["kx"], georef["ky"]

    def to_latlon(px):  # px: (n, 2) full-res pixel coords
        en = np.c_[px, np.ones(len(px))] @ A
        return np.c_[en[:, 1] / ky + lat0, en[:, 0] / kx - 122.26]

    return A, to_latlon


def masks(img):
    small = np.asarray(img.resize((img.width // HALF, img.height // HALF), Image.BOX)).astype(np.int16)
    R, G, B = small[..., 0], small[..., 1], small[..., 2]
    orange = (R > 200) & (G > 140) & (G < 215) & (B < 140) & (R - B > 90)
    red = (R > 170) & (G < 125) & (B < 115) & (R - G > 80)
    for m in (orange, red):  # blank the legend box and the footer
        m[: 1750 // HALF, : 1550 // HALF] = False
        m[10000 // HALF :, :] = False
    return orange, red


def skeleton_graph(mask):
    """Skeleton pixels -> junction nodes and pixel paths between them."""
    mask = ndi.binary_closing(mask, structure=disk(4))  # bridges the dotted "interior route" dashes
    mask = remove_small_objects(mask, 150)
    sk = skeletonize(mask)
    nb = ndi.convolve(sk.astype(np.uint8), np.ones((3, 3), np.uint8), mode="constant") - 1
    node_px = sk & (nb != 2)
    labels, n = ndi.label(node_px, structure=np.ones((3, 3)))
    centers = ndi.center_of_mass(node_px, labels, range(1, n + 1))
    H, W = sk.shape
    offs = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
    seen = np.zeros_like(sk)
    edges = []

    def walk(y, x, start_label):
        path = [(y, x)]
        prev = None
        while True:
            seen[y, x] = True
            if labels[y, x] and labels[y, x] != start_label and len(path) > 1:
                return labels[y, x], path
            nxt = None
            for dy, dx in offs:
                yy, xx = y + dy, x + dx
                if 0 <= yy < H and 0 <= xx < W and sk[yy, xx] and (yy, xx) != prev and (yy, xx) not in path[-3:]:
                    if labels[yy, xx] and labels[yy, xx] != start_label:
                        nxt = (yy, xx)
                        break
                    if not seen[yy, xx] and not labels[yy, xx]:
                        nxt = (yy, xx)
            if nxt is None:
                return None, path
            prev = (y, x)
            y, x = nxt
            path.append(nxt)

    ys, xs = np.nonzero(node_px)
    for y, x in zip(ys, xs):
        lab = labels[y, x]
        for dy, dx in offs:
            yy, xx = y + dy, x + dx
            if 0 <= yy < H and 0 <= xx < W and sk[yy, xx] and not labels[yy, xx] and not seen[yy, xx]:
                end, path = walk(yy, xx, lab)
                if end:
                    edges.append((lab - 1, end - 1, [(y, x)] + path))
            elif 0 <= yy < H and 0 <= xx < W and labels[yy, xx] and labels[yy, xx] != lab and lab < labels[yy, xx]:
                edges.append((lab - 1, labels[yy, xx] - 1, [(y, x), (yy, xx)]))
    return [(c[1], c[0]) for c in centers], edges  # node centers as (x, y)


def prune(nodes, edges, min_len=25, rounds=3):
    """Drop short dead-end spurs that skeletonizing leaves at line ends and blobs."""
    for _ in range(rounds):
        deg = np.zeros(len(nodes), int)
        for u, v, _ in edges:
            deg[u] += 1
            deg[v] += 1
        edges = [e for e in edges if not ((deg[e[0]] == 1 or deg[e[1]] == 1) and len(e[2]) < min_len) and e[0] != e[1]]
    used = sorted({u for u, v, _ in edges} | {v for u, v, _ in edges})
    remap = {old: i for i, old in enumerate(used)}
    return [nodes[i] for i in used], [(remap[u], remap[v], p) for u, v, p in edges]


def warp_overlay(img, A):
    """Warp the map north-up so Google Maps can lay it on as a ground overlay."""
    lat0, kx, ky = GEO["LAT0"], GEO["kx"], GEO["ky"]
    corners = np.array([[0, 0], [img.width, 0], [0, img.height], [img.width, img.height]])
    en = np.c_[corners, np.ones(4)] @ A
    e0, e1, n0, n1 = en[:, 0].min(), en[:, 0].max(), en[:, 1].min(), en[:, 1].max()
    out_w = 2400
    mpp = (e1 - e0) / out_w
    out_h = int((n1 - n0) / mpp)
    # output pixel (u, v) -> metres (e0 + u*mpp, n1 - v*mpp) -> input pixel via inverse affine
    M = np.vstack([A.T, [0, 0, 1]])  # [e, n, 1]^T = M @ [x, y, 1]^T
    Minv = np.linalg.inv(M)
    T = Minv @ np.array([[mpp, 0, e0], [0, -mpp, n1], [0, 0, 1]])
    warped = img.convert("RGBA").transform((out_w, out_h), Image.AFFINE, T[:2].ravel().tolist(), Image.BILINEAR, fillcolor=(0, 0, 0, 0))
    warped.save(OUT / "campus_map.webp", quality=80)
    bounds = {"north": n1 / ky + lat0, "south": n0 / ky + lat0, "east": e1 / kx - 122.26, "west": e0 / kx - 122.26}
    return bounds


if __name__ == "__main__":
    pdf_path, georef_path = sys.argv[1], sys.argv[2]
    GEO = json.load(open(georef_path))
    OUT.mkdir(exist_ok=True)
    img = extract_jpeg(Path(pdf_path).read_bytes())
    A, to_latlon = make_projection(GEO)
    orange, red = masks(img)

    nodes, edges = prune(*skeleton_graph(orange))
    full = lambda pts: np.array(pts, float) * HALF
    node_ll = to_latlon(full(nodes))
    out_edges = []
    for u, v, path in edges:
        simple = approximate_polygon(np.array([(x, y) for y, x in path], float), tolerance=1.5)
        out_edges.append([u, v, np.round(to_latlon(full(simple)), 6).tolist()])
    json.dump({"source": "UC Berkeley Wheelchair Users' Campus Guide, Aug 2026", "nodes": np.round(node_ll, 6).tolist(), "edges": out_edges},
              open(OUT / "campus_routes.json", "w"), separators=(",", ":"))

    lab, n = ndi.label(red)
    sizes = ndi.sum(red, lab, range(1, n + 1))
    cms = ndi.center_of_mass(red, lab, [i + 1 for i in range(n) if sizes[i] >= 40])
    ent = to_latlon(full([(c[1], c[0]) for c in cms]))
    json.dump(np.round(ent, 6).tolist(), open(OUT / "entrances.json", "w"), separators=(",", ":"))

    bounds = warp_overlay(img, A)
    json.dump(bounds, open(OUT / "campus_map_bounds.json", "w"))
    print(f"{len(node_ll)} nodes, {len(out_edges)} edges, {len(ent)} entrances, overlay bounds {bounds}")
