#!/usr/bin/env python3
"""Independent Python validator for complete .limg files.

A second implementation of SPECIFICATION.md (the first is the TypeScript
package in packages/core). Both must give the same verdicts on the
conformance corpus; that is what keeps the specification honest.

Usage: python3 tools/limg_validate.py [--json] FILE.limg [...]
"""
from __future__ import annotations

import hashlib
import re
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_manifest import check_text  # noqa: E402

MIMETYPE = b"application/vnd.limg"
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(/[A-Za-z0-9][A-Za-z0-9._-]{0,99}){0,7}$")
MiB = 1024 * 1024
LIMITS = dict(file=256 * MiB, entries=1024, total=256 * MiB, entry=128 * MiB, ratio=100,
              manifest=1 * MiB, pixels=100_000_000)
FORBIDDEN_EXTRA = {0x0001: "ZIP64", 0x0017: "strong encryption", 0x9901: "AES encryption"}


class Fatal(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(f"{code} {message}")
        self.code, self.message = code, message


def _check_extra(extra: bytes, name: str) -> None:
    o = 0
    while o + 4 <= len(extra):
        hid, ln = struct.unpack_from("<HH", extra, o)
        if hid in FORBIDDEN_EXTRA:
            raise Fatal("E004", f"{FORBIDDEN_EXTRA[hid]} extra field in {name}")
        o += 4 + ln
    if o != len(extra):
        raise Fatal("E004", f"malformed extra field in {name}")


def read_strict_zip(data: bytes) -> dict[str, bytes]:
    """Return {name: bytes} in central-directory order, or raise Fatal."""
    if len(data) > LIMITS["file"]:
        raise Fatal("E007", "file too large")
    if len(data) < 52 or data[:4] != b"PK\x03\x04":
        raise Fatal("E001", "not a ZIP file")
    eocd = len(data) - 22
    sig, disk, cd_disk, n_disk, n, cd_size, cd_off, clen = struct.unpack_from("<IHHHHIIH", data, eocd)
    if sig != 0x06054B50:
        raise Fatal("E004", "EOCD is not the last 22 bytes")
    if disk or cd_disk or n_disk != n:
        raise Fatal("E004", "multi-disk archive")
    if n == 0xFFFF or cd_size == 0xFFFFFFFF or cd_off == 0xFFFFFFFF:
        raise Fatal("E004", "ZIP64")
    if cd_off + cd_size != eocd:
        raise Fatal("E004", "central directory does not end at EOCD")
    if n > LIMITS["entries"]:
        raise Fatal("E007", "too many entries")

    entries, seen, total, p = [], set(), 0, cd_off
    for _ in range(n):
        if p + 46 > eocd or data[p:p + 4] != b"PK\x01\x02":
            raise Fatal("E004", "malformed central directory")
        (flags, method, _t, _d, crc, csize, usize, nlen, xlen, clen2, dstart, _ia, _ea, loff) = \
            struct.unpack_from("<HHHHIIIHHHHHII", data, p + 8)
        end = p + 46 + nlen + xlen + clen2
        if end > eocd:
            raise Fatal("E004", "central entry overruns directory")
        raw = data[p + 46:p + 46 + nlen]
        name = raw.decode("ascii", "replace")
        if flags & 0x2041:
            raise Fatal("E004", f"encryption in {name}")
        if flags & 0x0008:
            raise Fatal("E004", f"data descriptor in {name}")
        if method not in (0, 8):
            raise Fatal("E004", f"compression method {method} in {name}")
        if 0xFFFFFFFF in (csize, usize, loff):
            raise Fatal("E004", "ZIP64")
        if dstart:
            raise Fatal("E004", "multi-disk archive")
        _check_extra(data[p + 46 + nlen:p + 46 + nlen + xlen], name)
        if name.endswith("/"):
            raise Fatal("E004", f"directory entry {name}")
        if not all(0x20 <= b <= 0x7E for b in raw) or nlen > 255 or not NAME_RE.match(name):
            raise Fatal("E005", f"invalid entry name {name!r}")
        if name.lower() in seen:
            raise Fatal("E005", f"duplicate entry name {name!r}")
        seen.add(name.lower())
        if usize > LIMITS["entry"]:
            raise Fatal("E007", f"entry {name} too large")
        total += usize
        if total > LIMITS["total"]:
            raise Fatal("E007", "total uncompressed size too large")
        if method == 8 and usize > max(csize, 1) * LIMITS["ratio"]:
            raise Fatal("E007", f"compression ratio too high in {name}")
        if method == 0 and csize != usize:
            raise Fatal("E004", f"stored entry {name} with different sizes")
        entries.append(dict(name=name, method=method, crc=crc, csize=csize, usize=usize, loff=loff))
        p = end
    if p != eocd:
        raise Fatal("E004", "central directory size mismatch")

    if not entries or entries[0]["name"] != "mimetype":
        raise Fatal("E002", "first entry must be 'mimetype'")
    if len(entries) < 2 or entries[1]["name"] != "manifest.json":
        raise Fatal("E003", "second entry must be 'manifest.json'")

    expected = 0
    for e in entries:
        lo = e["loff"]
        if lo != expected:
            raise Fatal("E004", f"entries overlap, are out of order, or have gaps at {e['name']}")
        if lo + 30 > cd_off or data[lo:lo + 4] != b"PK\x03\x04":
            raise Fatal("E004", f"missing local header for {e['name']}")
        (lflags, lmethod, _t, _d, lcrc, lcsize, lusize, lnlen, lxlen) = struct.unpack_from("<HHHHIIIHH", data, lo + 6)
        lname = data[lo + 30:lo + 30 + lnlen].decode("ascii", "replace")
        if lflags & 0x0049:
            raise Fatal("E004", f"local header flags in {e['name']}")
        if (lname, lmethod, lcrc, lcsize, lusize) != (e["name"], e["method"], e["crc"], e["csize"], e["usize"]):
            raise Fatal("E004", f"local header does not match central directory for {e['name']}")
        _check_extra(data[lo + 30 + lnlen:lo + 30 + lnlen + lxlen], e["name"])
        e["lxlen"] = lxlen
        e["off"] = lo + 30 + lnlen + lxlen
        expected = e["off"] + e["csize"]
        if expected > cd_off:
            raise Fatal("E004", f"entry {e['name']} overruns the central directory")
    if expected != cd_off:
        raise Fatal("E004", "unexplained bytes before the central directory")

    out: dict[str, bytes] = {}
    for e in entries:
        raw = data[e["off"]:e["off"] + e["csize"]]
        if e["method"] == 0:
            body = raw
        else:
            d = zlib.decompressobj(-15)
            try:
                body = d.decompress(raw, e["usize"] + 1)
            except zlib.error:
                raise Fatal("E006", f"corrupt DEFLATE data in {e['name']}")
            if len(body) != e["usize"]:
                raise Fatal("E006", f"decompressed size mismatch in {e['name']}")
        if zlib.crc32(body) != e["crc"]:
            raise Fatal("E006", f"CRC-32 mismatch in {e['name']}")
        out[e["name"]] = body

    first = entries[0]
    if first["method"] != 0 or first["lxlen"] != 0 or out["mimetype"] != MIMETYPE:
        raise Fatal("E002", "'mimetype' must be stored, without extra field, and contain application/vnd.limg")
    return out


def sniff(b: bytes) -> str | None:
    if b[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "image/webp"
    return None


def image_size(b: bytes) -> tuple[int, int] | None:
    kind = sniff(b)
    if kind == "image/png" and b[12:16] == b"IHDR":
        return struct.unpack(">II", b[16:24])
    if kind == "image/webp" and len(b) >= 30:
        chunk, d = b[12:16], 20
        if chunk == b"VP8X":
            return (int.from_bytes(b[d + 4:d + 7], "little") + 1, int.from_bytes(b[d + 7:d + 10], "little") + 1)
        if chunk == b"VP8L" and b[d] == 0x2F:
            bits = int.from_bytes(b[d + 1:d + 5], "little")
            return ((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1)
        if chunk == b"VP8 " and b[d + 3:d + 6] == b"\x9d\x01\x2a":
            w, h = struct.unpack_from("<HH", b, d + 6)
            return (w & 0x3FFF, h & 0x3FFF)
        return None
    if kind == "image/jpeg":
        o = 2
        while o + 4 <= len(b):
            if b[o] != 0xFF:
                return None
            m = b[o + 1]
            if m == 0xFF:
                o += 1
                continue
            if m == 0xD8 or 0xD0 <= m <= 0xD7 or m == 0x01:
                o += 2
                continue
            ln = struct.unpack_from(">H", b, o + 2)[0]
            if 0xC0 <= m <= 0xCF and m not in (0xC4, 0xC8, 0xCC):
                h, w = struct.unpack_from(">HH", b, o + 5)
                return (w, h)
            if m in (0xDA, 0xD9):
                return None
            o += 2 + ln
    return None


def validate(data: bytes) -> list[tuple[str, str]]:
    try:
        files = read_strict_zip(data)
    except Fatal as f:
        return [(f.code, f.message)]
    if len(files["manifest.json"]) > LIMITS["manifest"]:
        return [("E007", "manifest.json too large")]
    try:
        files["manifest.json"].decode("utf-8")
    except UnicodeDecodeError:
        return [("E010", "manifest is not valid UTF-8")]
    if files["manifest.json"][:3] == b"\xef\xbb\xbf":
        return [("E010", "manifest starts with a BOM")]
    issues = check_text(files["manifest.json"].decode("utf-8"))
    if any(c.startswith("E") for c, _ in issues):
        return issues
    import json
    m = json.loads(files["manifest.json"])

    refs: dict[str, tuple[dict, bool]] = {m["image"]["path"]: (m["image"], True)}
    for s in m.get("scenes", []):
        refs[s["image"]["path"]] = (s["image"], True)
    if "thumbnail" in m:
        refs[m["thumbnail"]["path"]] = (m["thumbnail"], True)
    for a in m.get("assets", []):
        refs[a["path"]] = (a, a["role"] == "icon")
    for path, (ref, is_image) in refs.items():
        if path not in files:
            issues.append(("E020", f"referenced entry {path} is missing"))
            continue
        body = files[path]
        if len(body) != ref["bytes"] or hashlib.sha256(body).hexdigest() != ref["sha256"]:
            issues.append(("E021", f"size or SHA-256 of {path} does not match"))
            continue
        if is_image:
            if sniff(body) != ref["mime"]:
                issues.append(("E023", f"{path} content is not {ref['mime']}"))
                continue
            size = image_size(body)
            if size is None:
                issues.append(("E023", f"{path} has an unreadable header"))
                continue
            if "width" in ref and size != (ref["width"], ref["height"]):
                issues.append(("E024", f"{path} is {size[0]}x{size[1]}, manifest says {ref['width']}x{ref['height']}"))
            if size[0] * size[1] > LIMITS["pixels"]:
                issues.append(("E007", f"{path} exceeds the pixel limit"))
    for name in files:
        if name in ("mimetype", "manifest.json") or name.startswith("META-INF/"):
            continue
        if name not in refs:
            issues.append(("E022", f"entry {name} is not referenced by the manifest"))
    return issues


def main(argv: list[str]) -> int:
    if argv and argv[0] == "--json":
        import json
        print(json.dumps({n: [c for c, _ in validate(Path(n).read_bytes())] for n in argv[1:]}))
        return 0
    failed = False
    for name in argv:
        issues = validate(Path(name).read_bytes())
        bad = any(c.startswith("E") for c, _ in issues)
        failed |= bad
        print(f"{name}: {'INVALID' if bad else 'valid'}")
        for code, msg in issues:
            print(f"  {code} {msg}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
