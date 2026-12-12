#!/usr/bin/env python3
"""Generates the LIMG conformance corpus and sample files.

Writes:
  conformance/valid/*.limg      files every reader must accept
  conformance/invalid/*.limg    files every reader must reject
  conformance/expected.json     expected error codes per file
  samples/*.limg                friendly sample files (copies of valid ones)

The ZIP writer here is deliberately independent of the TypeScript writer,
and has knobs to produce each forbidden ZIP feature.

Requires Pillow (images) — run: python3 conformance/generate.py
Output is deterministic for a given Pillow version.
"""
from __future__ import annotations

import copy
import hashlib
import io
import json
import shutil
import struct
import zlib
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
MIMETYPE = b"application/vnd.limg"


# ---------------------------------------------------------------- images

def picture(w: int, h: int, bg: str, boxes: list[tuple[float, float, float, float, str]], fmt: str) -> bytes:
    img = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(img)
    for x, y, bw, bh, color in boxes:
        d.rectangle([x * w, y * h, (x + bw) * w - 1, (y + bh) * h - 1], fill=color, outline="black")
    buf = io.BytesIO()
    if fmt == "JPEG":
        img.save(buf, "JPEG", quality=70, optimize=False)
    elif fmt == "PNG":
        img.save(buf, "PNG", optimize=False, compress_level=9)
    else:
        img.save(buf, "WEBP", quality=60, method=4)
    return buf.getvalue()


# ---------------------------------------------------------------- ZIP writer

def zip_entry(name: str, data: bytes, method: int = 0, *, flags: int = 0x0800, extra: bytes = b"",
              raw_name: bytes | None = None) -> dict:
    body = data
    if method == 8:
        c = zlib.compressobj(6, zlib.DEFLATED, -15)
        body = c.compress(data) + c.flush()
    return dict(name=raw_name or name.encode(), data=data, body=body, method=method, flags=flags,
                extra=extra, crc=zlib.crc32(data))


def write_zip(entries: list[dict], *, comment: bytes = b"", data_descriptor: bool = False) -> bytes:
    out = bytearray()
    central = bytearray()
    for e in entries:
        off = len(out)
        flags = e["flags"] | (0x0008 if data_descriptor else 0)
        local = struct.pack("<IHHHHHIIIHH", 0x04034B50, 20, flags, e["method"], 0, 0x21,
                            e["crc"], len(e["body"]), len(e["data"]), len(e["name"]), len(e["extra"]))
        out += local + e["name"] + e["extra"] + e["body"]
        central += struct.pack("<IHHHHHHIIIHHHHHII", 0x02014B50, 20, 20, flags, e["method"], 0, 0x21,
                               e["crc"], len(e["body"]), len(e["data"]), len(e["name"]), len(e["extra"]),
                               0, 0, 0, 0, off)
        central += e["name"] + e["extra"]
    cd_off = len(out)
    out += central
    out += struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, len(entries), len(entries), len(central), cd_off,
                       len(comment)) + comment
    return bytes(out)


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def ref(path: str, data: bytes, mime: str, w: int, h: int, **more) -> dict:
    return dict(path=path, mime=mime, width=w, height=h, bytes=len(data), sha256=sha(data), **more)


def package(manifest: dict, files: dict[str, bytes], **zip_opts) -> bytes:
    entries = [zip_entry("mimetype", MIMETYPE),
               zip_entry("manifest.json", (json.dumps(manifest, indent=2) + "\n").encode(), 8)]
    entries += [zip_entry(p, b) for p, b in files.items()]
    return write_zip(entries, **zip_opts)


# ---------------------------------------------------------------- valid files

def build_valid() -> dict[str, tuple[dict, dict[str, bytes]]]:
    v: dict[str, tuple[dict, dict[str, bytes]]] = {}

    poster = picture(640, 360, "#f4e9d8", [(0.1, 0.8, 0.8, 0.12, "#1e88e5"), (0.1, 0.1, 0.8, 0.5, "#ffffff")], "JPEG")
    v["meeting-poster"] = ({
        "format": "LIMG", "version": "1.0", "lang": "en", "generator": "conformance/generate.py",
        "image": ref("image/original.jpg", poster, "image/jpeg", 640, 360, alt="Poster for the quarterly team meeting"),
        "metadata": {"title": "Quarterly meeting", "created": "2026-12-12T09:00:00Z"},
        "regions": [{"id": "meeting", "title": "Join Meeting", "tooltip": "Opens the meeting link",
                     "shape": "rectangle", "coordinates": {"x": 0.1, "y": 0.8, "width": 0.8, "height": 0.12},
                     "action": {"type": "openUrl", "url": "https://example.com/meeting"}}],
    }, {"image/original.jpg": poster})

    card = picture(700, 400, "#ffffff", [(0.05, 0.6, 0.4, 0.08, "#c8e6c9"), (0.05, 0.7, 0.4, 0.08, "#bbdefb")], "PNG")
    thumb = picture(350, 200, "#ffffff", [(0.05, 0.6, 0.4, 0.08, "#c8e6c9")], "JPEG")
    icon = picture(32, 32, "#43a047", [], "PNG")
    v["business-card"] = ({
        "format": "LIMG", "version": "1.0", "lang": "en",
        "image": ref("image/card.png", card, "image/png", 700, 400, alt="Business card for A. Example"),
        "thumbnail": ref("image/thumbnail.jpg", thumb, "image/jpeg", 350, 200),
        "assets": [dict(id="phoneIcon", path="assets/icons/phone.png", mime="image/png", bytes=len(icon),
                        sha256=sha(icon), role="icon")],
        "regions": [
            {"id": "phone", "title": "Call +1 555 0100", "shape": "rectangle",
             "coordinates": {"x": 0.05, "y": 0.6, "width": 0.4, "height": 0.08},
             "action": {"type": "openUrl", "url": "tel:+15550100"},
             "style": {"indicator": "icon", "iconAssetId": "phoneIcon"}},
            {"id": "email", "title": "Email A. Example", "shape": "rectangle",
             "coordinates": {"x": 0.05, "y": 0.7, "width": 0.4, "height": 0.08},
             "action": {"type": "openUrl", "url": "mailto:a@example.com"}},
            {"id": "web", "title": "Website", "shape": "ellipse",
             "coordinates": {"cx": 0.75, "cy": 0.5, "rx": 0.15, "ry": 0.1},
             "bounds": {"x": 0.6, "y": 0.4, "width": 0.3, "height": 0.2},
             "action": {"type": "openUrl", "url": "https://example.com/"}}],
    }, {"image/card.png": card, "image/thumbnail.jpg": thumb, "assets/icons/phone.png": icon})

    mapimg = picture(800, 600, "#e8f5e9", [(0.1, 0.1, 0.2, 0.2, "#a5d6a7"), (0.45, 0.43, 0.1, 0.13, "#90caf9")], "WEBP")
    v["map-all-shapes"] = ({
        "format": "LIMG", "version": "1.0",
        "image": ref("image/map.webp", mapimg, "image/webp", 800, 600, alt="Park map"),
        "regions": [
            {"id": "pond", "title": "Pond", "description": "A small pond.", "shape": "circle",
             "coordinates": {"cx": 0.5, "cy": 0.5, "r": 0.05},
             "bounds": {"x": 0.45, "y": 0.433333, "width": 0.1, "height": 0.133334}, "action": {"type": "showInfo"}},
            {"id": "park", "title": "Park", "shape": "polygon",
             "coordinates": {"points": [[0.1, 0.1], [0.3, 0.1], [0.2, 0.3]], "fillRule": "evenodd"},
             "bounds": {"x": 0.1, "y": 0.1, "width": 0.2, "height": 0.2}},
            {"id": "river", "title": "River", "shape": "path",
             "coordinates": {"commands": [["M", 0.6, 0.1], ["C", 0.7, 0.2, 0.8, 0.2, 0.9, 0.1], ["L", 0.9, 0.3],
                                          ["Q", 0.75, 0.35, 0.6, 0.3], ["Z"]]},
             "bounds": {"x": 0.6, "y": 0.1, "width": 0.3, "height": 0.25},
             "action": {"type": "openUrl", "url": "https://example.com/river"}}],
    }, {"image/map.webp": mapimg})

    plan = picture(900, 600, "#fafafa", [(0.1, 0.2, 0.2, 0.6, "#8d6e63"), (0.4, 0.2, 0.2, 0.6, "#6d4c41")], "JPEG")
    shelf = picture(480, 640, "#d7ccc8", [(0.05, 0.1, 0.04, 0.3, "#283593"), (0.2, 0.1, 0.04, 0.3, "#2e7d32")], "JPEG")
    cover = picture(300, 450, "#0d47a1", [(0.1, 0.1, 0.8, 0.2, "#ffffff")], "JPEG")
    go = lambda s: {"type": "goToScene", "sceneId": s}  # noqa: E731
    rect = lambda i, t, x, y, w, h, a: {"id": i, "title": t, "shape": "rectangle",  # noqa: E731
                                        "coordinates": {"x": x, "y": y, "width": w, "height": h}, "action": a}
    v["library-scenes"] = ({
        "format": "LIMG", "version": "1.0", "lang": "en",
        "image": ref("image/floor-plan.jpg", plan, "image/jpeg", 900, 600, alt="Floor plan of the town library"),
        "metadata": {"title": "Town library guide"},
        "regions": [rect("shelfA", "Shelf A: Fiction", 0.1, 0.2, 0.2, 0.6, go("shelf-a")),
                    rect("catalogue", "Online catalogue", 0.7, 0.85, 0.25, 0.1,
                         {"type": "openUrl", "url": "https://library.example/catalogue"})],
        "scenes": [
            {"id": "shelf-a", "title": "Shelf A: Fiction",
             "image": ref("image/scenes/shelf-a.jpg", shelf, "image/jpeg", 480, 640, alt="Shelf A"),
             "regions": [rect("mobyDick", "Moby-Dick", 0.05, 0.1, 0.04, 0.3, go("book-moby-dick")),
                         rect("homeA", "Back to floor plan", 0.0, 0.95, 0.3, 0.05, go("main"))]},
            {"id": "book-moby-dick", "title": "Moby-Dick by Herman Melville",
             "description": "1851 novel. Location: Shelf A, row 1.",
             "image": ref("image/scenes/moby-dick.jpg", cover, "image/jpeg", 300, 450, alt="Cover of Moby-Dick"),
             "regions": [rect("mdBack", "Back to Shelf A", 0, 0.9, 1, 0.1, go("shelf-a"))]}],
    }, {"image/floor-plan.jpg": plan, "image/scenes/shelf-a.jpg": shelf, "image/scenes/moby-dick.jpg": cover})
    return v


# ---------------------------------------------------------------- invalid files

def build_invalid(valid: dict) -> dict[str, bytes]:
    m0, f0 = valid["meeting-poster"]
    img = f0["image/original.jpg"]
    ok = package(m0, f0)
    inv: dict[str, bytes] = {}

    def with_manifest(mut, files=None, raw: bytes | None = None) -> bytes:
        m = copy.deepcopy(m0)
        mut(m)
        files = dict(f0 if files is None else files)
        entries = [zip_entry("mimetype", MIMETYPE),
                   zip_entry("manifest.json", raw if raw is not None else (json.dumps(m, indent=2) + "\n").encode(), 8)]
        entries += [zip_entry(p, b) for p, b in files.items()]
        return write_zip(entries)

    def man_bytes(m=None) -> bytes:
        return (json.dumps(m or m0, indent=2) + "\n").encode()

    base_entries = lambda: [zip_entry("mimetype", MIMETYPE), zip_entry("manifest.json", man_bytes(), 8),  # noqa: E731
                            zip_entry("image/original.jpg", img)]

    inv["E001-not-a-zip"] = img
    inv["E001-prefixed-data"] = b"JUNK" + ok
    inv["E002-mimetype-compressed"] = write_zip([zip_entry("mimetype", MIMETYPE, 8)] + base_entries()[1:])
    inv["E002-mimetype-wrong-content"] = write_zip([zip_entry("mimetype", b"application/zip")] + base_entries()[1:])
    inv["E002-mimetype-not-first"] = write_zip([base_entries()[1], base_entries()[0], base_entries()[2]])
    inv["E002-mimetype-extra-field"] = write_zip(
        [zip_entry("mimetype", MIMETYPE, extra=struct.pack("<HH", 0xCAFE, 0))] + base_entries()[1:])
    inv["E003-manifest-not-second"] = write_zip([base_entries()[0], base_entries()[2], base_entries()[1]])
    inv["E004-archive-comment"] = write_zip(base_entries(), comment=b"hello")
    inv["E004-trailing-data"] = ok + b"TRAILING"
    inv["E004-data-descriptor"] = write_zip(base_entries(), data_descriptor=True)
    inv["E004-encrypted-flag"] = write_zip(base_entries()[:2] + [zip_entry("image/original.jpg", img, flags=0x0801)])
    inv["E004-unsupported-method"] = write_zip(
        base_entries()[:2] + [dict(zip_entry("image/original.jpg", img), method=12)])
    inv["E004-zip64-extra"] = write_zip(
        base_entries()[:2] + [zip_entry("image/original.jpg", img, extra=struct.pack("<HHQQ", 1, 16, len(img), len(img)))])
    inv["E004-directory-entry"] = write_zip(base_entries() + [zip_entry("image/", b"", raw_name=b"image/")])

    # Local header disagrees with the central directory (CRC field patched in the local header only).
    b = bytearray(ok)
    lo = bytes(b).find(b"image/original.jpg") - 30
    struct.pack_into("<I", b, lo + 14, 0xDEADBEEF)
    inv["E004-local-central-mismatch"] = bytes(b)

    # Overlapping entries: two central records pointing at the same local data.
    es = base_entries() + [zip_entry("image/copy.jpg", img)]
    z = bytearray(write_zip(es))
    cd = z.rfind(b"PK\x01\x02")  # last central record (image/copy.jpg)
    first_img = bytes(z).find(b"PK\x03\x04", bytes(z).find(b"image/original.jpg") - 31)
    struct.pack_into("<I", z, cd + 42, first_img)
    inv["E004-overlapping-entries"] = bytes(z)

    inv["E005-path-traversal-name"] = write_zip(base_entries() + [zip_entry("x", b"evil", raw_name=b"../evil.txt")])
    inv["E005-backslash-name"] = write_zip(base_entries() + [zip_entry("x", b"evil", raw_name=b"image\\evil.txt")])
    inv["E005-absolute-name"] = write_zip(base_entries() + [zip_entry("x", b"evil", raw_name=b"/etc/evil.txt")])
    inv["E005-case-duplicate"] = write_zip(base_entries() + [zip_entry("IMAGE/original.jpg", img)])

    b = bytearray(ok)
    i = bytes(b).find(b"image/original.jpg") + len("image/original.jpg") + 200
    b[i] ^= 0xFF
    inv["E006-crc-mismatch"] = bytes(b)

    bomb = bytes(5 * 1024 * 1024)
    inv["E007-zip-bomb-ratio"] = write_zip(base_entries() + [zip_entry("assets/zeros.bin", bomb, 8)])

    inv["E010-duplicate-keys"] = with_manifest(lambda m: None, raw=b'{"format":"LIMG","format":"LIMG",' + man_bytes()[1:])
    inv["E010-bom"] = with_manifest(lambda m: None, raw=b"\xef\xbb\xbf" + man_bytes())
    inv["E010-not-json"] = with_manifest(lambda m: None, raw=b"{not json")
    inv["E011-missing-regions"] = with_manifest(lambda m: m.pop("regions"))
    inv["E012-major-version-2"] = with_manifest(lambda m: m.__setitem__("version", "2.0"))
    inv["E020-missing-image"] = with_manifest(lambda m: None, files={})
    inv["E021-hash-mismatch"] = with_manifest(lambda m: m["image"].__setitem__("sha256", "0" * 64))
    inv["E022-unreferenced-entry"] = with_manifest(lambda m: None, files={**f0, "assets/hidden.bin": b"hidden"})
    inv["E023-declared-png-is-jpeg"] = with_manifest(lambda m: m["image"].__setitem__("mime", "image/png"))
    inv["E024-wrong-dimensions"] = with_manifest(lambda m: m["image"].__setitem__("width", 641))
    inv["E040-javascript-url"] = with_manifest(
        lambda m: m["regions"][0]["action"].__setitem__("url", "javascript:alert(1)"))

    lm, lf = valid["library-scenes"]
    lm = copy.deepcopy(lm)
    lm["regions"][0]["action"]["sceneId"] = "shelf-z"
    inv["E034-goto-missing-scene"] = package(lm, lf)
    return inv


def main() -> None:
    for d in ("valid", "invalid"):
        shutil.rmtree(ROOT / d, ignore_errors=True)
        (ROOT / d).mkdir()
    (REPO / "samples").mkdir(exist_ok=True)
    expected: dict[str, list[str]] = {}

    valid = build_valid()
    for name, (m, files) in valid.items():
        data = package(m, files)
        (ROOT / "valid" / f"{name}.limg").write_bytes(data)
        (REPO / "samples" / f"{name}.limg").write_bytes(data)
        expected[f"valid/{name}.limg"] = []

    # Valid edge case: a signature file under META-INF/ may be unreferenced.
    m, files = valid["meeting-poster"]
    meta = write_zip([zip_entry("mimetype", MIMETYPE), zip_entry("manifest.json", (json.dumps(m, indent=2) + "\n").encode(), 8),
                      zip_entry("image/original.jpg", files["image/original.jpg"]),
                      zip_entry("META-INF/signature.jws", b"placeholder")])
    (ROOT / "valid" / "meta-inf-unreferenced.limg").write_bytes(meta)
    expected["valid/meta-inf-unreferenced.limg"] = []

    # Valid with a warning: JPEG carrying EXIF orientation 6 (readers ignore it, W003).
    exif = Image.Exif()
    exif[0x0112] = 6
    buf = io.BytesIO()
    Image.new("RGB", (64, 48), "#ffcc80").save(buf, "JPEG", quality=70, exif=exif.tobytes())
    rot = buf.getvalue()
    mo = {"format": "LIMG", "version": "1.0",
          "image": ref("image/rotated.jpg", rot, "image/jpeg", 64, 48, alt="Orange block"), "regions": []}
    (ROOT / "valid" / "exif-orientation-warning.limg").write_bytes(package(mo, {"image/rotated.jpg": rot}))
    expected["valid/exif-orientation-warning.limg"] = []

    for name, data in build_invalid(valid).items():
        (ROOT / "invalid" / f"{name}.limg").write_bytes(data)
        expected[f"invalid/{name}.limg"] = [name.split("-")[0]]

    (ROOT / "expected.json").write_text(json.dumps(dict(sorted(expected.items())), indent=2) + "\n")
    print(f"wrote {len(expected)} corpus files")


if __name__ == "__main__":
    main()
