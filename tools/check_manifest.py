#!/usr/bin/env python3
"""Draft LIMG manifest checker (Milestone 1 spec tooling).

Checks a manifest.json against FORMAT_SCHEMA.json plus the manifest-level
semantic rules of SPECIFICATION.md section 11, including scenes (section 6A). It does NOT read .limg
containers, hashes or images; that is Milestone 2 work.

Usage: python3 tools/check_manifest.py manifest.json [...]
Exit code 0 if every file has no errors.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = json.loads((ROOT / "FORMAT_SCHEMA.json").read_text(encoding="utf-8"))
VALIDATOR = Draft202012Validator(SCHEMA)  # formats are checked explicitly below
KNOWN_SHAPES = {"rectangle", "circle", "ellipse", "polygon", "path"}
EPS = 1e-6
RFC3339 = re.compile(
    r"^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])[Tt]([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?([Zz]|[+-]([01]\d|2[0-3]):[0-5]\d)$")


class DuplicateKeyError(ValueError):
    pass


def _no_duplicates(pairs):
    seen = {}
    for key, value in pairs:
        if key in seen:
            raise DuplicateKeyError(key)
        seen[key] = value
    return seen


def _schema_code(err) -> str:
    """Map a schema error to the most specific spec error code."""
    path = list(err.absolute_path)
    if path and path[-1] == "url":
        return "E040"
    if len(path) == 3 and path[0] == "scenes" and path[2] == "id" and err.instance == "main":
        return "E035"
    if err.validator == "required" and "'bounds'" in err.message:
        return "E032"
    return "E011"


def _sample_path(commands):
    """Return points on a path, sampling curves (never exceeds true extent)."""
    pts, cur = [], (0.0, 0.0)
    for cmd in commands:
        op, a = cmd[0], cmd[1:]
        if op in ("M", "L"):
            cur = (a[0], a[1])
            pts.append(cur)
        elif op == "Q":
            p0, p1, p2 = cur, (a[0], a[1]), (a[2], a[3])
            for i in range(1, 65):
                t = i / 64
                u = 1 - t
                pts.append(tuple(u * u * p0[k] + 2 * u * t * p1[k] + t * t * p2[k] for k in (0, 1)))
            cur = p2
        elif op == "C":
            p0, p1, p2, p3 = cur, (a[0], a[1]), (a[2], a[3]), (a[4], a[5])
            for i in range(1, 65):
                t = i / 64
                u = 1 - t
                pts.append(tuple(
                    u ** 3 * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t ** 3 * p3[k]
                    for k in (0, 1)))
            cur = p3
    return pts


def _extent(region, width, height):
    """Normalised (x0, y0, x1, y1) of a known shape, or None."""
    shape, c = region["shape"], region["coordinates"]
    if shape == "rectangle":
        return c["x"], c["y"], c["x"] + c["width"], c["y"] + c["height"]
    if shape == "circle":
        ry = c["r"] * width / height  # radius is a fraction of width
        return c["cx"] - c["r"], c["cy"] - ry, c["cx"] + c["r"], c["cy"] + ry
    if shape == "ellipse":
        return c["cx"] - c["rx"], c["cy"] - c["ry"], c["cx"] + c["rx"], c["cy"] + c["ry"]
    if shape in ("polygon", "path"):
        pts = c["points"] if shape == "polygon" else _sample_path(c["commands"])
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        return min(xs), min(ys), max(xs), max(ys)
    return None


def check(manifest: dict) -> list[tuple[str, str]]:
    """Return a list of (code, message). Codes starting with E are errors."""
    out: list[tuple[str, str]] = []
    version = manifest.get("version")
    if isinstance(version, str) and "." in version and version.split(".")[0] != "1":
        return [("E012", f"unsupported major version {version!r}")]

    schema_errors = sorted(VALIDATOR.iter_errors(manifest), key=lambda e: list(e.absolute_path))
    for err in schema_errors:
        out.append((_schema_code(err), f"/{'/'.join(map(str, err.absolute_path))}: {err.message[:160]}"))
    if schema_errors:
        return out

    for key in ("created", "modified"):
        value = manifest.get("metadata", {}).get(key)
        if value is not None and not RFC3339.match(value):
            out.append(("E011", f"/metadata/{key}: not an RFC 3339 date-time"))
    if out:
        return out

    assets = {a["id"]: a for a in manifest.get("assets", [])}
    if len(assets) != len(manifest.get("assets", [])):
        out.append(("E030", "duplicate asset id"))

    # Scenes: "main" is the top-level image + regions.
    scenes = [("main", "", manifest["image"], manifest["regions"])]
    for j, sc in enumerate(manifest.get("scenes", [])):
        scenes.append((sc["id"], f"/scenes/{j}", sc["image"], sc["regions"]))
    scene_ids = [sid for sid, *_ in scenes]
    if len(set(scene_ids)) != len(scene_ids):
        out.append(("E035", "duplicate scene id"))
    paths = [img["path"] for _, _, img, _ in scenes]
    if len(set(paths)) != len(paths):
        out.append(("E036", "two scenes share an image path"))
    total_pixels = sum(img["width"] * img["height"] for _, _, img, _ in scenes)
    if total_pixels > 500_000_000:
        out.append(("E007", f"total pixels {total_pixels} exceed 500,000,000"))
    for _, prefix, img, _ in scenes:
        if img["width"] * img["height"] > 100_000_000:
            out.append(("E007", f"{prefix}/image: more than 100,000,000 pixels"))
    if sum(len(r) for *_, r in scenes) > 10000:
        out.append(("E007", "more than 10000 regions in the file"))

    links: dict[str, set[str]] = {sid: set() for sid in scene_ids}
    seen_ids: set[str] = set()
    for scene_id, prefix, img, regions in scenes:
        out.extend(_check_regions(scene_id, prefix, img, regions, assets, set(scene_ids), links, seen_ids))

    reachable, todo = {"main"}, ["main"]
    while todo:
        for nxt in links.get(todo.pop(), ()):
            if nxt not in reachable:
                reachable.add(nxt)
                todo.append(nxt)
    for sid in scene_ids:
        if sid not in reachable:
            out.append(("W007", f"scene {sid!r} is not reachable from main"))

    used = set(manifest.get("extensionsUsed", []))
    required = set(manifest.get("extensionsRequired", []))
    if not required <= used:
        out.append(("E050", f"extensionsRequired not in extensionsUsed: {sorted(required - used)}"))
    for ext_name in sorted(used):
        out.append(("W006", f"extension {ext_name!r} not understood by this checker"))

    if "alt" not in manifest["image"]:
        out.append(("W002", "image.alt missing"))
    known_top = set(SCHEMA["properties"])
    for key in manifest:
        if key not in known_top:
            out.append(("W001", f"unknown property {key!r} ignored"))
    return out


def _check_regions(scene_id, prefix, img, regions, assets, scene_ids, links, seen_ids):
    out: list[tuple[str, str]] = []
    width, height = img["width"], img["height"]
    for i, region in enumerate(regions):
        where = f"{prefix}/regions/{i} ({region['id']})"
        if region["id"] in seen_ids:
            out.append(("E030", f"{where}: duplicate region id"))
        seen_ids.add(region["id"])

        ext = _extent(region, width, height)
        if ext is not None:
            x0, y0, x1, y1 = ext
            if x0 < -EPS or y0 < -EPS or x1 > 1 + EPS or y1 > 1 + EPS:
                out.append(("E031", f"{where}: shape extends outside the image"))
            if x1 - x0 <= 0 or y1 - y0 <= 0:
                out.append(("E031", f"{where}: degenerate shape"))
            short = min(width, height)
            if (x1 - x0) * width < 0.01 * short or (y1 - y0) * height < 0.01 * short:
                out.append(("W004", f"{where}: very small hot area"))
        b = region.get("bounds")
        if b is not None:
            bx1, by1 = b["x"] + b["width"], b["y"] + b["height"]
            if bx1 > 1 + EPS or by1 > 1 + EPS:
                out.append(("E031", f"{where}: bounds outside the image"))
            if ext is not None and (x0 < b["x"] - EPS or y0 < b["y"] - EPS or x1 > bx1 + EPS or y1 > by1 + EPS):
                out.append(("E032", f"{where}: bounds do not contain the shape"))

        style = region.get("style", {})
        icon = style.get("iconAssetId")
        if icon is not None and assets.get(icon, {}).get("role") != "icon":
            out.append(("E033", f"{where}: iconAssetId {icon!r} is not an icon asset"))

        action = region.get("action", {})
        if action.get("type") == "goToScene":
            target = action["sceneId"]
            if target not in scene_ids:
                out.append(("E034", f"{where}: goToScene target {target!r} does not exist"))
            elif target == scene_id:
                out.append(("W008", f"{where}: goToScene points at its own scene"))
            links[scene_id].add(target)
        url = action.get("url", "")
        if url[:5].lower() == "http:":
            out.append(("W005", f"{where}: insecure http URL"))
        if region["shape"] not in KNOWN_SHAPES:
            out.append(("W006", f"{where}: unknown shape {region['shape']!r}, bounds used"))
    return out


def check_text(text: str) -> list[tuple[str, str]]:
    try:
        manifest = json.loads(text, object_pairs_hook=_no_duplicates)
    except DuplicateKeyError as exc:
        return [("E010", f"duplicate key {exc}")]
    except ValueError as exc:
        return [("E010", f"invalid JSON: {exc}")]
    if not isinstance(manifest, dict):
        return [("E011", "manifest is not a JSON object")]
    return check(manifest)


def main(argv: list[str]) -> int:
    failed = False
    for name in argv:
        results = check_text(Path(name).read_text(encoding="utf-8"))
        errors = [r for r in results if r[0].startswith("E")]
        failed |= bool(errors)
        print(f"{name}: {'INVALID' if errors else 'valid'}")
        for code, msg in results:
            print(f"  {code} {msg}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
