#!/usr/bin/env python3
"""Independent check of a LIMG → PDF export.

Reads the .limg with Python's zipfile (no LIMG code shared with the
TypeScript exporter) and the PDF with pypdf, then checks:

- one page per scene, in order, with the image's aspect ratio;
- one link annotation per linked area (openUrl → URI, goToScene → the
  target scene's page), in region order;
- each annotation rectangle matches the area's bounding box (±1 pt);
- QuadPoints, when present, lie inside the rectangle;
- no JavaScript, launch actions, forms or embedded files;
- optionally (--render, needs poppler's pdftoppm and Pillow) that each
  page renders to roughly the scene image (mean pixel difference).

Prints a JSON report; exit code 1 if any check fails.

Usage: check_pdf_export.py FILE.limg FILE.pdf [--render]
"""
from __future__ import annotations

import io
import json
import math
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from pypdf import PdfReader

TOL_PT = 1.0
SAFE = ("https:", "http:", "mailto:", "tel:")


def scenes_of(m: dict) -> list[dict]:
    main = {"id": "main", "title": (m.get("metadata") or {}).get("title", "Main"),
            "image": m["image"], "regions": m.get("regions", [])}
    return [main] + list(m.get("scenes", []))


def bezier(p0, p1, p2, p3, n=64):
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        yield (u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0],
               u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1])


def bbox_px(r: dict, w: int, h: int):
    c = r["coordinates"]
    s = r["shape"]
    if s == "rectangle":
        return c["x"] * w, c["y"] * h, (c["x"] + c["width"]) * w, (c["y"] + c["height"]) * h
    if s == "circle":
        rad = c["r"] * w
        return c["cx"] * w - rad, c["cy"] * h - rad, c["cx"] * w + rad, c["cy"] * h + rad
    if s == "ellipse":
        return ((c["cx"] - c["rx"]) * w, (c["cy"] - c["ry"]) * h, (c["cx"] + c["rx"]) * w, (c["cy"] + c["ry"]) * h)
    pts = []
    if s == "polygon":
        pts = [(x * w, y * h) for x, y in c["points"]]
    elif s == "path":
        cur = (0.0, 0.0)
        for cmd in c["commands"]:
            op, n = cmd[0], [v * (w if i % 2 == 0 else h) for i, v in enumerate(cmd[1:])]
            if op in ("M", "L"):
                cur = (n[0], n[1]); pts.append(cur)
            elif op == "Q":
                q1 = (cur[0] + 2 / 3 * (n[0] - cur[0]), cur[1] + 2 / 3 * (n[1] - cur[1]))
                q2 = (n[2] + 2 / 3 * (n[0] - n[2]), n[3] + 2 / 3 * (n[1] - n[3]))
                pts.extend(bezier(cur, q1, q2, (n[2], n[3]))); cur = (n[2], n[3])
            elif op == "C":
                pts.extend(bezier(cur, (n[0], n[1]), (n[2], n[3]), (n[4], n[5]))); cur = (n[4], n[5])
    elif "bounds" in r:
        b = r["bounds"]
        return b["x"] * w, b["y"] * h, (b["x"] + b["width"]) * w, (b["y"] + b["height"]) * h
    if not pts:
        return None
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


def linked(r: dict, scene_ids: set[str]):
    a = r.get("action") or {}
    if a.get("type") == "openUrl" and str(a.get("url", "")).lower().startswith(SAFE):
        return ("uri", a["url"])
    if a.get("type") == "goToScene" and a.get("sceneId") in scene_ids:
        return ("scene", a["sceneId"])
    return None


def check(limg: Path, pdf: Path, render: bool) -> dict:
    errors: list[str] = []
    z = zipfile.ZipFile(limg)
    m = json.loads(z.read("manifest.json"))
    scenes = scenes_of(m)
    ids = {s["id"] for s in scenes}
    reader = PdfReader(str(pdf))
    raw = pdf.read_bytes()
    for bad in (b"/JavaScript", b"/JS ", b"/Launch", b"/AcroForm", b"/EmbeddedFile", b"/OpenAction"):
        if bad in raw:
            errors.append(f"PDF contains {bad.decode().strip()}")
    if len(reader.pages) != len(scenes):
        errors.append(f"{len(reader.pages)} pages for {len(scenes)} scenes")
        return {"errors": errors}
    page_index = {s["id"]: i for i, s in enumerate(scenes)}
    report = []
    for i, (scene, page) in enumerate(zip(scenes, reader.pages)):
        w, h = scene["image"]["width"], scene["image"]["height"]
        W, H = float(page.mediabox.width), float(page.mediabox.height)
        if abs(W / H - w / h) > 0.01:
            errors.append(f"page {i + 1}: aspect {W / H:.3f} != image {w / h:.3f}")
        s = W / w
        annots = [a.get_object() for a in (page.get("/Annots") or [])]
        expected = [(r, linked(r, ids)) for r in scene["regions"]]
        expected = [(r, l) for r, l in expected if l and bbox_px(r, w, h)]
        if len(annots) != len(expected):
            errors.append(f"page {i + 1}: {len(annots)} links, expected {len(expected)}")
        for (r, (kind, target)), a in zip(expected, annots):
            where = f"page {i + 1} area {r['id']}"
            if a.get("/Subtype") != "/Link":
                errors.append(f"{where}: not a Link annotation")
            x0, y0, x1, y1 = bbox_px(r, w, h)
            x0, y0, x1, y1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
            want = [x0 * s, H - y1 * s, x1 * s, H - y0 * s]
            got = [float(v) for v in a["/Rect"]]
            if any(abs(g - e) > TOL_PT for g, e in zip(got, want)):
                errors.append(f"{where}: rect {got} != {[round(v, 2) for v in want]}")
            q = a.get("/QuadPoints")
            if q is not None:
                q = [float(v) for v in q]
                if len(q) % 8:
                    errors.append(f"{where}: QuadPoints length {len(q)}")
                for k in range(0, len(q), 2):
                    if not (got[0] - TOL_PT <= q[k] <= got[2] + TOL_PT and got[1] - TOL_PT <= q[k + 1] <= got[3] + TOL_PT):
                        errors.append(f"{where}: QuadPoint outside Rect"); break
            if kind == "uri":
                act = a.get("/A") or {}
                if act.get("/S") != "/URI":
                    errors.append(f"{where}: action is not URI")
                elif str(act.get("/URI")).rstrip("/") != target.rstrip("/"):
                    errors.append(f"{where}: URI {act.get('/URI')!r} != {target!r}")
            else:
                dest = a.get("/Dest")
                if not dest:
                    errors.append(f"{where}: no /Dest")
                else:
                    refs = {pg.indirect_reference.idnum: n for n, pg in enumerate(reader.pages)}
                    target_page = refs.get(getattr(dest[0], "idnum", None), -1)
                    if target_page != page_index[target]:
                        errors.append(f"{where}: goes to page {target_page + 1}, expected {page_index[target] + 1}")
        report.append({"page": i + 1, "size": [W, H], "links": len(annots)})

    if render:
        if not shutil.which("pdftoppm"):
            errors.append("pdftoppm not installed (needed for --render)")
        else:
            from PIL import Image, ImageChops, ImageStat
            with tempfile.TemporaryDirectory() as d:
                for i, scene in enumerate(scenes):
                    w, h = scene["image"]["width"], scene["image"]["height"]
                    out = Path(d) / f"p{i}"
                    subprocess.run(["pdftoppm", "-f", str(i + 1), "-l", str(i + 1), "-png", "-singlefile",
                                    "-scale-to-x", str(w), "-scale-to-y", str(h), str(pdf), str(out)], check=True)
                    got = Image.open(str(out) + ".png").convert("RGB")
                    src = Image.open(io.BytesIO(z.read(scene["image"]["path"])))
                    bg = Image.new("RGB", src.size, (255, 255, 255))
                    bg.paste(src, mask=src.getchannel("A") if "A" in src.getbands() else None)
                    diff = ImageStat.Stat(ImageChops.difference(got, bg)).mean
                    mean = sum(diff) / 3
                    report[i]["renderDiff"] = round(mean, 2)
                    if mean > 8:
                        errors.append(f"page {i + 1}: rendered image differs (mean diff {mean:.1f})")
    return {"errors": errors, "pages": report}


def main(argv: list[str]) -> int:
    args = [a for a in argv if not a.startswith("--")]
    if len(args) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    res = check(Path(args[0]), Path(args[1]), "--render" in argv)
    print(json.dumps(res, indent=2))
    return 1 if res["errors"] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
