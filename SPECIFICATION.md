# LIMG (Linked Image) File Format Specification

Version: **1.0 — Working Draft 1** · Date: 2026-12-11
Status: Draft for review. Not stable. Breaking changes are possible until
1.0 is declared final.

The key words MUST, MUST NOT, REQUIRED, SHOULD, SHOULD NOT, MAY and OPTIONAL
are to be interpreted as described in RFC 2119 and RFC 8174 when, and only
when, they appear in all capitals.

---

## 1. Introduction

A LIMG file packages **one primary raster image** together with a
**declarative interactive layer**: regions of the image, each with an
accessible title and an optional action such as opening a URL. A file MAY
also hold further images as **scenes** (§6A) that regions link to, so one
offline file can describe, for example, a whole library: building → shelf →
book. The format is
designed to be implementable in any language from this document and
`FORMAT_SCHEMA.json` alone.

A LIMG file contains **data only**. It never contains executable code, and a
conforming reader never executes anything found in it.

Ordinary JPEG/PNG/WebP viewers cannot display LIMG files or their links.

## 2. Identification

| Item | Value |
|---|---|
| File extension | `.limg` |
| Media type | `application/vnd.limg` — **proposed, not yet registered with IANA** |
| Magic | Bytes 0–3 `50 4B 03 04`; bytes 30–37 ASCII `mimetype`; bytes 38–57 ASCII `application/vnd.limg` |
| macOS UTI (proposed) | `org.limg.limg` |

Until the media type is registered, servers MAY send
`application/octet-stream`; readers MUST identify files by content (§4.2),
not by extension or server-supplied type.

## 3. Conformance

| Class | Requirements |
|---|---|
| **Writer** | Produces files that satisfy every MUST in §4–§9. |
| **Validator** | Reports every error in §11 for any input; never crashes or hangs on any input; enforces the limits of §10. |
| **Basic Reader** | Performs all container and manifest checks (§4–§6, §10) and displays the primary image. |
| **Interactive Reader** | Basic Reader + region hit testing (§7), keyboard access, actions (§8) and the user-activation rule (§8.1). |

A file is **conforming** if a Validator reports no errors (warnings allowed).

## 4. Container: the LIMG ZIP Profile

A LIMG file is a ZIP archive ([APPNOTE.TXT][appnote]) restricted by the
following profile. These restrictions remove ZIP features that are known to
make different parsers disagree. Readers MUST reject files that violate any
MUST in this section.

### 4.1 Archive structure

1. The file MUST begin with a local file header (no prefixed data) and MUST
   end with the end-of-central-directory (EOCD) record, with an empty archive
   comment (no trailing data).
2. There MUST be exactly one EOCD record. Multi-disk archives MUST NOT be used
   (disk numbers are 0).
3. ZIP64 records MUST NOT be present in version 1.x. (The limits of §10 are far
   below 4 GiB.)
4. Every entry MUST use compression method 0 (STORED) or 8 (DEFLATE).
5. Encryption (general-purpose bit 0, bit 6, strong encryption, AES extra
   fields) MUST NOT be used.
6. Data descriptors (general-purpose bit 3) MUST NOT be used; sizes and CRC-32
   MUST be in the local header.
7. General-purpose bit 11 (UTF-8 names) SHOULD be set; names are restricted to
   ASCII anyway (§4.3).
8. For every entry, the local header and central-directory header MUST agree
   on name, compression method, CRC-32, compressed size and uncompressed size.
9. Entries MUST NOT overlap. Each entry's local header + data MUST lie
   entirely before the next entry's local header, in central-directory order,
   with no gaps, and all entries MUST precede the central directory.
10. The central directory MUST list every local entry, and vice versa.
11. Each entry's CRC-32 MUST match its decompressed data.
12. Extra fields SHOULD be empty. Readers MUST ignore the content of extra
    fields (other than rejecting ZIP64 and encryption fields).
13. Directory entries (names ending in `/`) MUST NOT be present; directories
    are implied by paths.

### 4.2 The `mimetype` entry

1. The first entry MUST be named `mimetype`, be STORED, have no extra field,
   and contain exactly the 20 ASCII bytes `application/vnd.limg` with no
   trailing newline, no BOM.
2. Consequently `mimetype` appears at byte offset 30 and the media type at
   offset 38, allowing identification by reading the first 58 bytes.
3. The second entry MUST be `manifest.json`.

### 4.3 Entry names (paths)

Every entry name MUST:

- match `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(/[A-Za-z0-9][A-Za-z0-9._-]{0,99}){0,7}$`
  (ASCII letters, digits, `.`, `_`, `-`; `/` separator; at most 8 levels;
  no empty, `.` or `..` segment; no leading `/`; no backslash; no drive
  letters; no control characters);
- be at most 255 bytes long;
- be unique **case-insensitively** across the archive (prevents collisions on
  Windows and macOS file systems).

### 4.4 Reserved names and layout

| Path | Status | Purpose |
|---|---|---|
| `mimetype` | REQUIRED | Identification (§4.2) |
| `manifest.json` | REQUIRED | Manifest (§5) |
| `image/` | REQUIRED prefix for the primary image, scene images and thumbnail | e.g. `image/original.jpg`, `image/thumbnail.jpg` |
| `assets/` | OPTIONAL prefix | Icons (`assets/icons/`), media (`assets/media/`), other |
| `metadata/` | OPTIONAL prefix | Verbatim external metadata (e.g. `metadata/xmp.xml`) |
| `META-INF/` | Reserved | Signatures (`limg.signature` extension, §9.3) |

Every entry other than `mimetype`, `manifest.json` and entries under
`META-INF/` MUST be referenced from the manifest (image, thumbnail, an asset
or a metadata file) with its size and SHA-256. Readers MUST NOT use
unreferenced entries.

### 4.5 Compression

- The primary image, thumbnail and media assets SHOULD be STORED (they are
  already compressed; DEFLATE gains little and costs CPU).
- `manifest.json` MAY be STORED or DEFLATEd.

## 5. Manifest (`manifest.json`)

### 5.1 Encoding

- UTF-8 without BOM, conforming to I-JSON ([RFC 7493][ijson]).
- Readers MUST reject a manifest that contains **duplicate object keys** at
  any level (different JSON parsers resolve duplicates differently).
- Maximum size: see §10.
- The manifest MUST validate against `FORMAT_SCHEMA.json` (JSON Schema
  2020-12) and the semantic rules of §11.

### 5.2 Top-level object

| Property | Type | Req. | Description |
|---|---|---|---|
| `format` | `"LIMG"` | REQUIRED | Constant. |
| `version` | string `MAJOR.MINOR` | REQUIRED | Spec version the file was written for, e.g. `"1.0"`. |
| `image` | Image | REQUIRED | Primary image (§5.3). |
| `regions` | Region[] | REQUIRED | Interactive regions (§6); may be empty. |
| `scenes` | Scene[] | OPTIONAL | Additional images with their own regions (§6A). |
| `thumbnail` | ImageRef | OPTIONAL | Preview image, longest side ≤ 512 px. |
| `assets` | Asset[] | OPTIONAL | Embedded icons, media, other files (§5.4). |
| `metadata` | Metadata | OPTIONAL | Descriptive metadata (§5.5). |
| `lang` | BCP 47 tag | OPTIONAL | Default language of text fields. |
| `generator` | string | OPTIONAL | Software that wrote the file. |
| `extensionsUsed` | string[] | OPTIONAL | Extensions present in the file (§9). |
| `extensionsRequired` | string[] | OPTIONAL | Subset of `extensionsUsed` a reader must support (§9). |
| `extensions` | object | OPTIONAL | Extension data keyed by extension name. |

Unknown top-level properties MUST be ignored by readers (must-ignore rule)
and SHOULD be reported as warnings by validators.

### 5.3 Image

| Property | Type | Req. | Description |
|---|---|---|---|
| `path` | string | REQUIRED | Entry name under `image/`. |
| `mime` | enum | REQUIRED | `image/jpeg`, `image/png` or `image/webp`. **SVG and other vector or scriptable formats are forbidden.** |
| `width`, `height` | integer 1–65535 | REQUIRED | Pixel dimensions of the stored image, after orientation normalisation. MUST equal the dimensions in the image header. |
| `bytes` | integer | REQUIRED | Exact byte length of the entry. |
| `sha256` | hex string (64) | REQUIRED | SHA-256 of the entry bytes. |
| `alt` | string ≤ 1000 | RECOMMENDED | Short text alternative for the whole image. |
| `longDescription` | string ≤ 10000 | OPTIONAL | Extended description. |
| `encoding` | object | OPTIONAL | Informative encoder settings: `quality` (1–100), `lossless` (bool), `colorSpace` (string). Readers MUST NOT rely on it. |

**Orientation.** Writers MUST store pixels in display orientation: a JPEG
or WebP MUST NOT carry an EXIF orientation other than 1 (or none). Readers
encountering another value MUST ignore it for rendering and hit testing
(use the stored pixel grid) and SHOULD warn.

The thumbnail (`ImageRef`) has the same properties except `alt`,
`longDescription` and `encoding`.

### 5.4 Asset

| Property | Type | Req. | Description |
|---|---|---|---|
| `id` | identifier | REQUIRED | Unique among assets. |
| `path` | string | REQUIRED | Entry under `assets/` or `metadata/`. |
| `mime` | string | REQUIRED | Allowed values in §10.2. |
| `bytes`, `sha256` | | REQUIRED | As for Image. |
| `role` | `icon` \| `media` \| `metadata` \| `other` | REQUIRED | Intended use. |

### 5.5 Metadata

All OPTIONAL: `title`, `description`, `author` (`name`, `url`, `email`),
`created` and `modified` (RFC 3339 date-time), `license` (SPDX identifier or
URL), `copyright`, `keywords` (string[]).

Descriptive metadata lives only in the manifest so there is a single source of
truth. The `metadata/` folder holds verbatim copies of external metadata
(e.g. XMP) and is informative.

## 6. Regions

### 6.1 Region object

| Property | Type | Req. | Description |
|---|---|---|---|
| `id` | identifier `^[A-Za-z][A-Za-z0-9_-]{0,63}$` | REQUIRED | Unique among all regions of the file, across all scenes. |
| `title` | string 1–200 | REQUIRED | Accessible name; shown in link confirmation and region lists. |
| `description` | string ≤ 2000 | OPTIONAL | Longer text; shown by `showInfo`. |
| `tooltip` | string ≤ 500 | OPTIONAL | Shown on hover/long-press. Defaults to `title`. |
| `shape` | string | REQUIRED | `rectangle`, `circle`, `ellipse`, `polygon`, `path`, or a future/extension shape. |
| `coordinates` | object | REQUIRED | Shape-specific (§6.3). |
| `bounds` | Rect | REQUIRED unless `shape` is `rectangle` | Axis-aligned bounding rectangle; fallback for readers that do not support the shape. |
| `action` | Action | OPTIONAL | What activation does (§8). Absent = informational region. |
| `style` | Style | OPTIONAL | Indicator hints (§6.5). |
| `extensions` | object | OPTIONAL | Per-region extension data. |

Order matters: **later regions are drawn above earlier ones; the topmost
region containing a point wins**. Keyboard focus order is array order.

### 6.2 Coordinate system

- Coordinates are **normalised** real numbers in `[0, 1]`.
- Origin `(0, 0)` is the **top-left** corner of the image's top-left pixel;
  `(1, 1)` is the bottom-right corner of the bottom-right pixel.
- `x` grows to the right and is a fraction of `image.width`; `y` grows
  downward and is a fraction of `image.height`.
- Conversion to pixels: `px = x × width`, `py = y × height`.
- Numbers SHOULD be written with at most 6 decimal places (sub-pixel
  precision up to 65535 px wide images is ~1e-5).
- The example in the project brief used percentages (0–100). Divide by 100
  to convert.

### 6.3 Shapes and coordinates

| `shape` | `coordinates` | Notes |
|---|---|---|
| `rectangle` | `{ "x", "y", "width", "height" }` | `width, height > 0`; `x + width ≤ 1`, `y + height ≤ 1`. |
| `circle` | `{ "cx", "cy", "r" }` | `r > 0` is a fraction of **image width**, so the circle is round in pixels: radius `r × width` px on both axes. |
| `ellipse` | `{ "cx", "cy", "rx", "ry" }` | `rx` fraction of width, `ry` fraction of height. |
| `polygon` | `{ "points": [[x,y], …], "fillRule"? }` | 3–10000 points; implicitly closed; `fillRule` `nonzero` (default) or `evenodd`. |
| `path` | `{ "commands": [...], "fillRule"? }` | See §6.4. |

All shapes MUST lie within the image: their `bounds` MUST be within
`[0,1]²` (a circle or ellipse that would extend outside the image is an
error; writers clip or shrink it).

### 6.4 Freeform paths

`commands` is an array of 2–10000 command arrays using **absolute**
normalised coordinates:

| Command | Form |
|---|---|
| Move to | `["M", x, y]` |
| Line to | `["L", x, y]` |
| Quadratic Bézier | `["Q", x1, y1, x, y]` |
| Cubic Bézier | `["C", x1, y1, x2, y2, x, y]` |
| Close | `["Z"]` |

The first command MUST be `M`. Every subpath is implicitly closed for hit
testing. Control points MUST lie in `[0,1]`.

### 6.5 Style (hints)

| Property | Values |
|---|---|
| `indicator` | `none`, `outline`, `fill`, `icon` (default chosen by viewer) |
| `color` | `#RRGGBB` or `#RRGGBBAA` |
| `iconAssetId` | Asset id with `role: "icon"`; required when `indicator` is `icon` |

Style is advisory; viewers MAY override it for accessibility (e.g. high
contrast).

## 6A. Scenes (multiple images)

### 6A.1 Model

- The top-level `image` and `regions` form the **main scene**. Its id is the
  reserved value `main`. Every file has it; single-image files need nothing
  else.
- `scenes` lists further scenes. Each has its own image and regions, and
  its own coordinate space (§6.2 applies to each scene's image separately).
- Regions move between scenes with the `goToScene` action (§8).
- Example: `main` = library floor plan; tap a shelf → scene `shelf-a`; tap a
  book → scene `book-moby-dick` (cover image + description), whose regions
  may link back or out to a web page.

### 6A.2 Scene object

| Property | Type | Req. | Description |
|---|---|---|---|
| `id` | identifier | REQUIRED | Unique among scenes; MUST NOT be `main`. |
| `title` | string 1–200 | REQUIRED | Accessible name; shown in navigation (breadcrumbs, back button). |
| `description` | string ≤ 10000 | OPTIONAL | Text shown with the scene (e.g. book details). |
| `image` | Image | REQUIRED | As §5.3; path under `image/`. |
| `regions` | Region[] | REQUIRED | May be empty. |
| `extensions` | object | OPTIONAL | Per-scene extension data. |

Scenes MUST NOT nest; the structure is a flat list plus links between
scenes, which form a directed graph.

### 6A.3 Navigation rules

1. A file always opens at `main`.
2. Moving to another scene happens only on explicit user activation of a
   `goToScene` region (§8.1). There is no automatic or timed navigation.
3. Interactive Readers MUST offer "back" (to the previous scene) and "home"
   (to `main`), by button, keyboard (Alt+Left / Backspace, Home) and the
   platform back gesture.
4. **Cycles are allowed** (book → back to shelf is normal). They are safe
   because every step needs a user action. Readers MUST cap the history stack
   (e.g. 100 entries, dropping the oldest) so cycling cannot grow memory.
5. Every scene SHOULD be reachable from `main`; validators warn otherwise
   (W007). Readers MAY also list all scenes in a navigation panel.
6. Readers SHOULD decode scene images lazily (on navigation) and keep only a
   bounded number decoded (e.g. current + previous + prefetched neighbours).
7. A Basic Reader, or a reader that does not implement scenes, shows `main`
   only and treats `goToScene` as `showInfo`.

## 7. Hit testing

Hit testing is performed in **pixel space** of the stored image
(`px = x × width`, `py = y × height`).

- `rectangle`: inside if `x·W ≤ px ≤ (x+w)·W` and `y·H ≤ py ≤ (y+h)·H` (edges inclusive).
- `circle`: inside if `(px−cx·W)² + (py−cy·H)² ≤ (r·W)²`.
- `ellipse`: inside if `((px−cx·W)/(rx·W))² + ((py−cy·H)/(ry·H))² ≤ 1`.
- `polygon`/`path`: point-in-polygon with the region's fill rule. Curves are
  flattened with a maximum deviation of 0.25 px.
- Points within 1 px of a boundary are implementation-defined; conformance
  tests do not probe them.
- Unknown shape: use `bounds` as a rectangle.
- Readers MAY enlarge very small hot areas for touch input (accessibility),
  but MUST NOT shrink them.

## 8. Actions

| `type` | Properties | Behaviour |
|---|---|---|
| `openUrl` | `url` (REQUIRED) | Open the URL in the system browser/handler after user confirmation (§8.1). |
| `showInfo` | — | Show `title` and `description` in a panel. |
| `goToScene` | `sceneId` (REQUIRED) | Show that scene (§6A). `sceneId` is `main` or the id of an entry in `scenes`. Never leaves the file and never uses the network. |
| `none` | — | Informational region (same as omitting `action`). |
| Extension types | name containing a `.` (e.g. `limg.media.play`) | Defined by extensions (§9). |

### 8.1 Rules for all actions

1. Actions MUST only be triggered by **explicit user activation** (click,
   tap, Enter/Space). Never on open, hover, focus or timer.
2. Opening a file MUST NOT cause any network request.
3. Before opening a URL, Interactive Readers MUST show the full destination
   (with the host in Punycode if it contains non-ASCII characters) and SHOULD
   ask for confirmation. Users MAY opt out of confirmation per host.
4. An unknown action type MUST degrade to `showInfo`.

### 8.2 URL rules

- Absolute URL, ≤ 2048 characters, per the WHATWG URL Standard.
- Allowed schemes in 1.0: `https`, `http`, `mailto`, `tel`.
  Everything else (including `javascript:`, `data:`, `file:`, `blob:`,
  `intent:`, custom app schemes) MUST be rejected by validators and MUST NOT
  be opened by readers.
- `http` and `https` URLs MUST NOT contain userinfo (`user:pass@`).
- Readers SHOULD by default open only `https`/`http` directly and hand
  `mailto`/`tel` to the OS after an explicit confirmation. Readers MAY offer a
  setting to allow `https` only.

## 9. Versioning and extensions

### 9.1 Version numbers

- `version` is `"MAJOR.MINOR"`. This document defines `1.0`.
- **Minor** versions only add optional properties, shapes, action types or
  extensions. A 1.x reader MUST open any 1.y file (y > x), applying the
  must-ignore rule and the fallbacks below, and SHOULD tell the user that some
  features may be unavailable.
- **Major** versions may change meaning. A reader MUST refuse a file with an
  unsupported major version, with a clear message.
- Writers MUST write the lowest version that covers the features they use.

### 9.2 Graceful fallback

| Unknown thing | Fallback |
|---|---|
| Property | Ignore |
| Shape | Use `bounds` rectangle |
| Action type | `showInfo` |
| Scenes (reader without scene support) | Show `main` only; `goToScene` behaves as `showInfo` |
| Extension in `extensionsUsed` only | Ignore its data |
| Extension in `extensionsRequired` | Show image only (non-interactive) and explain why |

### 9.3 Extensions

- Names: lowercase dotted, `^[a-z0-9]+(\.[a-z0-9_]+)+$`. The `limg.` prefix is
  reserved for extensions published by the LIMG project; others use a
  reverse-DNS-style vendor prefix (e.g. `com.example.feature`).
- Provisional extensions planned by the project (not part of 1.0 core; to be
  specified later):
  - `limg.media` — action `limg.media.play` referencing an `assets` entry with
    `role: "media"` (audio/video), or an external `https` URL that is fetched
    only after user activation.
  - `limg.qr` — per-region `{ "export": true }` marking links to render as QR
    codes in raster exports.
  - `limg.signature` — detached JWS (`META-INF/signature.jws`) over the exact
    bytes of `manifest.json` (see SECURITY.md §7).

## 10. Limits

### 10.1 Size limits

Readers MUST enforce these limits (they MAY allow users to lower them) and
MUST check them from header fields **before** decompressing or decoding.

| Item | Limit |
|---|---|
| Total file size | 256 MiB |
| Number of entries | 1024 |
| Sum of uncompressed sizes | 256 MiB |
| Any single entry, uncompressed | 128 MiB |
| DEFLATE ratio per entry | ≤ 100 : 1 (and actual output MUST be capped at the declared size) |
| `manifest.json` uncompressed | 1 MiB |
| Image width × height | ≤ 100,000,000 pixels per image; each side ≤ 65535 |
| Scenes (`scenes` entries, excluding `main`) | 256 |
| Total pixels, all scene images together | ≤ 500,000,000 |
| Regions per scene | 1000 |
| Regions, whole file | 10000 |
| Navigation history kept by a reader | ≤ 100 entries (recommended) |
| Polygon points / path commands per region | 10000 |
| Total points across all regions | 100000 |
| Assets | 256 |
| URL length | 2048 characters |
| JSON nesting depth | 32 |

### 10.2 Allowed media types

| Role | Types |
|---|---|
| Primary image, thumbnail | `image/jpeg`, `image/png`, `image/webp` |
| `icon` | `image/png`, `image/webp`, `image/jpeg` (no SVG) |
| `media` (`limg.media`) | `audio/mpeg`, `audio/mp4`, `audio/ogg`, `video/mp4`, `video/webm` |
| `metadata` | `application/rdf+xml` (XMP), `application/json`, `text/plain` |
| `other` | any type not executable or scriptable; readers MUST NOT render `other` assets |

Readers MUST verify by content sniffing that a file's bytes match its declared
image type.

## 11. Validation rules and error codes

Validators MUST report errors with these codes; conformance tests refer to
them. (W = warning, E = error.)

| Code | Rule |
|---|---|
| E001 | Not a ZIP / wrong signature |
| E002 | `mimetype` missing, not first, compressed, has extra field, or wrong content |
| E003 | `manifest.json` missing or not second |
| E004 | ZIP profile violation (§4.1: ZIP64, encryption, data descriptor, overlapping or prefixed/trailing data, header mismatch, directory entry, unsupported method) |
| E005 | Invalid or duplicate (case-insensitive) entry name |
| E006 | CRC-32 mismatch |
| E007 | Limit exceeded (§10) |
| E010 | Manifest not valid UTF-8 / I-JSON, or contains duplicate keys |
| E011 | Manifest fails `FORMAT_SCHEMA.json` |
| E012 | Unsupported major version |
| E020 | Referenced entry missing |
| E021 | `bytes` or `sha256` mismatch |
| E022 | Unreferenced entry outside `META-INF/` |
| E023 | Image type sniffed ≠ declared `mime` |
| E024 | Declared width/height ≠ image header |
| E030 | Duplicate region or asset id |
| E031 | Geometry out of range or degenerate (zero area, `bounds` outside `[0,1]²`) |
| E032 | `bounds` missing for non-rectangle shape, or does not contain the shape (tolerance 1e-6) |
| E033 | `iconAssetId` does not reference an asset with role `icon` |
| E034 | `goToScene` target does not exist |
| E035 | Duplicate scene id, or a scene uses the reserved id `main` |
| E036 | Two scenes (including `main`) use the same image path |
| E040 | URL invalid, too long, disallowed scheme or contains userinfo |
| E050 | `extensionsRequired` not a subset of `extensionsUsed` |
| W001 | Unknown property ignored |
| W002 | `image.alt` missing |
| W003 | EXIF orientation ≠ 1 |
| W004 | Region smaller than 1% of the image's shorter side in either dimension (hard to hit) |
| W005 | `http` (not `https`) URL |
| W006 | Extension used but not understood by this validator |
| W007 | Scene not reachable from `main` |
| W008 | `goToScene` points at the scene it is in |

## 12. Examples

### 12.1 Meeting poster (the brief's example in 1.0 form)

```json
{
  "format": "LIMG",
  "version": "1.0",
  "lang": "en",
  "image": {
    "path": "image/original.jpg",
    "mime": "image/jpeg",
    "width": 1920,
    "height": 1080,
    "bytes": 482113,
    "sha256": "9f2c0e6a5b1d3c4e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6",
    "alt": "Poster for the quarterly team meeting"
  },
  "regions": [
    {
      "id": "meeting",
      "title": "Join Meeting",
      "tooltip": "Opens the meeting link",
      "shape": "rectangle",
      "coordinates": { "x": 0.10, "y": 0.80, "width": 0.80, "height": 0.12 },
      "action": { "type": "openUrl", "url": "https://example.com/meeting" }
    }
  ]
}
```

### 12.1a Library with scenes (abridged; full file in `spec/examples/valid/library-scenes.json`)

```json
{
  "format": "LIMG",
  "version": "1.0",
  "image": { "path": "image/floor-plan.jpg", "mime": "image/jpeg", "width": 3000, "height": 2000, "bytes": 1200000, "sha256": "…", "alt": "Library floor plan" },
  "regions": [
    { "id": "shelfA", "title": "Shelf A: Fiction", "shape": "rectangle",
      "coordinates": { "x": 0.1, "y": 0.2, "width": 0.2, "height": 0.6 },
      "action": { "type": "goToScene", "sceneId": "shelf-a" } }
  ],
  "scenes": [
    { "id": "shelf-a", "title": "Shelf A: Fiction",
      "image": { "path": "image/scenes/shelf-a.jpg", "…": "…" },
      "regions": [
        { "id": "mobyDick", "title": "Moby-Dick", "shape": "rectangle",
          "coordinates": { "x": 0.05, "y": 0.1, "width": 0.04, "height": 0.3 },
          "action": { "type": "goToScene", "sceneId": "book-moby-dick" } }
      ] },
    { "id": "book-moby-dick", "title": "Moby-Dick by Herman Melville",
      "description": "1851 novel. Location: Shelf A, row 1.",
      "image": { "path": "image/scenes/moby-dick-cover.jpg", "…": "…" },
      "regions": [] }
  ]
}
```

More examples, valid and invalid, are in `spec/examples/`.

### 12.2 Container listing

```
meeting.limg
├── mimetype                  (STORED, first)
├── manifest.json             (second)
├── image/original.jpg        (STORED)
├── image/thumbnail.jpg       (STORED, optional)
├── image/scenes/shelf-a.jpg  (STORED, optional, one per scene)
├── assets/icons/join.png     (optional)
└── metadata/xmp.xml          (optional)
```

## 13. IANA considerations (draft)

A vendor-tree registration for `application/vnd.limg` per RFC 6838 will be
prepared once the format is stable. Open question: register
`application/vnd.limg+zip` instead, using the RFC 6839 `+zip` suffix.

## References

- [appnote]: PKWARE APPNOTE.TXT — .ZIP File Format Specification
- [ijson]: RFC 7493 — The I-JSON Message Format
- RFC 2119 / RFC 8174 — Requirement levels
- RFC 3339 — Date and time on the Internet
- RFC 6838 / RFC 6839 — Media type registration / structured suffixes
- JSON Schema 2020-12 — https://json-schema.org/draft/2020-12
- WHATWG URL Standard — https://url.spec.whatwg.org/
- EPUB OCF 3.2 — https://w3.org/publishing/epub32/epub-ocf.html

[appnote]: https://pkwaredownloads.blob.core.windows.net/pem/APPNOTE.txt
[ijson]: https://www.rfc-editor.org/rfc/rfc7493
