# LIMG — Architecture

Status: Milestone 1 draft · Date: 2026-12-11

## 1. Goals and non-goals

**Goals**

- An open file format that any developer can implement from SPECIFICATION.md
  alone, in any language, without Flutter.
- A reference ecosystem: core libraries, viewers (desktop, mobile, browser),
  an editor and exporters.
- Safe by construction: the interactive layer is data, never code.
- Long-term interoperability: versioning, extensions, conformance suite.

**Non-goals (v1)**

- Not a general document or presentation format (no pages, no layout, no
  animation, no scripting).
- Not a replacement for JPEG/PNG/WebP: LIMG *contains* one of them.
- No promise that ordinary image viewers show links. They will not.

## 2. System overview

```
                       ┌───────────────────────────────┐
                       │   SPECIFICATION.md            │
                       │   FORMAT_SCHEMA.json          │
                       │   Conformance corpus (files + │
                       │   expected results)           │
                       └──────────────┬────────────────┘
                                      │ implemented by
          ┌───────────────────────────┼────────────────────────────┐
          ▼                           ▼                            ▼
  Dart reference core         TypeScript reference core     Python tooling
  (limg_container,            (@limg/core: reader,          (validator CLI,
   limg_core, limg_exporter)   writer, validator, hit test)  corpus generator)
          │                           │
          ▼                           ▼
  Flutter apps                 Browser viewer +
  (limg_renderer, limg_editor, embeddable JS library
   limg_viewer, limg_mobile,
   limg_desktop)
```

The specification and the conformance corpus are the source of truth. Each
implementation is tested against the same corpus, which is what keeps the
Dart and TypeScript implementations in agreement.

## 3. Module design

| Module | Language | Depends on | Responsibility |
|---|---|---|---|
| `limg_container` | Dart (pure) | `archive` (or own minimal ZIP code) | Strict ZIP profile read/write, entry limits, path rules, mimetype check. No knowledge of JSON semantics. |
| `limg_core` | Dart (pure) | `limg_container` | Data model, JSON parsing (duplicate-key rejection), schema + semantic validation, URL policy, geometry and hit testing, integrity hashes, version/extension negotiation. |
| `limg_exporter` | Dart (pure) | `limg_core`, PDF + QR libs | JPG/PNG passthrough, SVG, HTML, image-map HTML, PDF, QR-annotated raster. |
| `limg_renderer` | Flutter | `limg_core` | Widgets: image with zoom/pan, region overlays, focus/keyboard traversal, semantics for screen readers. |
| `limg_editor` | Flutter | `limg_renderer` | Drawing tools, command stack (undo/redo), properties panel, link validation. |
| `limg_viewer` | Flutter | `limg_renderer` | Viewer screens: normal and interactive modes, link confirmation. |
| `limg_mobile` | Flutter app | all above | Android shell, intents, sharing. |
| `limg_desktop` | Flutter app | all above | Windows/macOS/Linux shell, file associations. |
| `@limg/core` | TypeScript | none at runtime (uses `DecompressionStream`) or `fflate` fallback | Browser/Node reader, writer, validator, hit testing. |
| `@limg/viewer` | TypeScript | `@limg/core` | Embeddable DOM viewer (`LIMG.open`, `LIMG.render`, `LIMG.getLinks`). |
| `limg-py` | Python | stdlib + `jsonschema` | Validator CLI, conformance-corpus generator, later the Python SDK. |

Rules:

- `limg_container`, `limg_core` and `limg_exporter` must not import Flutter.
  CI will enforce this with `dart analyze` on a pure-Dart package.
- Hit testing lives in the core, not the renderer, so every implementation
  produces the same answer for the same point.
- Rendering libraries never touch the ZIP directly; they receive a validated
  in-memory `LimgDocument`.

### 3.1 Data flow when opening a file

1. **Sniff:** read the first 64 bytes; check ZIP signature and the
   `mimetype` entry at its fixed offset.
2. **Container validation:** parse the central directory, apply the strict
   profile (SPECIFICATION.md §4) and size limits *before* decompressing
   anything.
3. **Manifest:** decompress `manifest.json` with a byte cap; parse as I-JSON
   (reject duplicate keys); validate against `FORMAT_SCHEMA.json`.
4. **Semantic validation:** references resolve, hashes match, geometry is in
   range, URLs pass the policy, extensions are understood.
5. **Image header check:** read dimensions from the image header and compare
   to the manifest *before* full decode; enforce the pixel limit.
6. **Decode and render.** Network access: none.

### 3.2 Recent files and settings

The brief suggests SQLite. Recommendation: **do not add SQLite in v1.** A
small JSON settings file (or `shared_preferences`) covers recent files and
preferences with one less native dependency per platform. Revisit only if a
local library/catalogue feature is added.

## 4. Container evaluation: should LIMG stay ZIP-based?

The brief asks for a critical evaluation. Five candidates were compared.

### 4.1 Candidates

**A. ZIP with OCF-style conventions (as briefed)**
`mimetype` stored first, then `manifest.json`, image and assets.

**B. Custom chunked binary (GLB/PNG-style)**
Header `LIMG` + version, then length-prefixed typed chunks: `MNFT` (JSON),
`IMAG`, `ASST`…, each with a CRC or hash.

**C. ISOBMFF / HEIF-style boxes**
Reuse the box structure used by MP4, HEIF and JPEG XL.

**D. Embedded profile (manifest inside the host image)**
Keep a normal JPEG/PNG/WebP and add the manifest as XMP, a PNG `iTXt`
chunk, a WebP chunk, or a JPEG APP segment.

**E. Constrained SVG or HTML**
Define LIMG as a profile of SVG (or a single HTML file).

### 4.2 Criteria and scores (1 = poor, 5 = excellent)

| Criterion | A. ZIP | B. Chunked | C. ISOBMFF | D. Embedded | E. SVG/HTML |
|---|---|---|---|---|---|
| Ease of independent implementation | 4 (libs everywhere) | 4 (tiny spec, but no libs) | 2 | 3 (per host format) | 2 (sanitiser needed) |
| Parser ambiguity / security | 2 raw → **4 with strict profile** | 5 | 3 | 3 | 1 |
| Multiple assets (icons, media, thumbnail) | 5 | 5 | 5 | 1 | 3 (base64) |
| Shown by ordinary viewers | 1 | 1 | 1 | **5** | 4 (browsers) |
| Survives upload/messaging platforms | 3 | 3 | 3 | 1 (metadata stripped) | 3 |
| Inspectable with common tools | 5 (`unzip`) | 2 | 2 | 3 | 5 |
| Random access / streaming read | 4 (central directory) | 5 | 5 | 4 | 2 |
| Tooling for signatures/provenance | 3 | 3 | 4 (C2PA) | 5 (C2PA) | 2 |
| Familiarity to adopters | 5 | 3 | 2 | 4 | 5 |

### 4.3 Analysis

- **ZIP's real weakness is ambiguity, not capability.** The 2025 ZipDiff study
  found that almost every pair of ZIP parsers disagrees on some input. Those
  disagreements come from optional or redundant features: data descriptors,
  local-vs-central header mismatch, duplicate names, ZIP64 quirks, prefixed
  or trailing data, overlapping entries, multiple end-of-central-directory
  records. A LIMG-specific **strict profile** that forbids all of these
  removes most of the attack surface while keeping universal tooling.
- **A custom chunked format (B) is the cleanest on paper.** It would be
  ~200 lines to parse in any language. But every adopter must write that
  parser, `unzip`-style inspection disappears, and the brief explicitly wants
  broad third-party adoption. The safety gain over a *profiled* ZIP is small.
- **ISOBMFF (C)** brings complexity without a matching benefit for a JSON
  manifest plus a few blobs.
- **Embedded (D)** is the only option where an unaware user still sees the
  picture. It fails as the canonical format: metadata is routinely stripped,
  JPEG segments cap at ~64 KB, and there is nowhere good to put icons and
  media. It is valuable as a **secondary, lossy distribution profile**.
- **SVG/HTML (E)** maximises reach but inherits a scripting-capable document
  language; it undermines the "data, not code" safety property. Best as an
  export.

### 4.4 Decision (recommended)

1. **Keep ZIP for v1, but only with the strict "LIMG ZIP Profile"** defined in
   SPECIFICATION.md §4. Readers must reject files that violate it rather than
   "being liberal in what they accept".
2. **Make the manifest the integrity root.** Every other entry is listed in
   the manifest with its SHA-256 and size, so signing the manifest bytes signs
   the whole package. Never rely on ZIP-level signing (the JAR failure mode).
3. **Plan an optional "LIMG Embedded" profile for v1.x** (manifest as XMP or a
   PNG/WebP chunk) for cases where showing the picture everywhere matters more
   than icons/media. Out of scope until the core format stabilises.
4. **Reserve the right to define a chunked binary container in a future major
   version** if the ZIP profile proves hard to enforce in practice. The
   manifest model is container-independent, so this would not change the
   data model.

## 5. Coordinate and rendering model

- One coordinate space: the stored image's pixel grid after any EXIF
  orientation has been baked in (writers must normalise orientation).
- Normalised coordinates `0.0 ≤ v ≤ 1.0`, origin top-left, `x` right,
  `y` down; `x` is relative to image width and `y` to image height.
- Renderers map normalised → device coordinates with the current zoom/pan
  transform. Hit testing runs in normalised space on the inverse transform.
- Z-order: later regions in the array are on top; the topmost hit wins.

### 5.1 Scenes (multiple images)

- A file can hold several images as **scenes** (SPECIFICATION.md §6A). The
  top-level image is scene `main`; `goToScene` regions link scenes into a
  graph, e.g. library floor plan → shelf → book cover and details.
- Data model: `LimgDocument` holds a map `sceneId → Scene(image, regions)`;
  the main scene is just the entry with id `main`. Hit testing and rendering
  work per scene, so no other module changes.
- Viewer state: current scene + a bounded history stack (≤ 100) for back
  navigation; "home" returns to `main`; breadcrumbs use scene titles.
- Memory: scene images decode lazily on navigation, with a small LRU cache
  of decoded images (current, previous, and optionally the scenes linked from
  the current one). The total-pixel limit (500 MP) bounds the worst case.
- Creator (Milestone 3, web): a scene list panel, "link region to scene" picker,
  and a graph view showing unreachable scenes.
- Exports (Milestone 4): HTML = one page section per scene with internal
  anchors; PDF = one page per scene with internal GoTo links; SVG and image
  maps = one file per scene; JPG/PNG = main scene only.

## 6. Versioning and extensions

- `version` is `MAJOR.MINOR`. A reader for major `N` must open any `N.x` file.
- Unknown properties are ignored (must-ignore), so minor versions can add
  optional fields.
- Optional features are named extensions (glTF-style):
  `extensionsUsed` lists every extension present; `extensionsRequired`
  lists those without which the file must not be shown as interactive.
- Every non-rectangular region carries `bounds`, so a reader that meets an
  unknown shape type can still offer a rectangular hot area.
- Unknown action types degrade to "show title and description, no action".

## 7. Viewer modes

- **Normal mode:** image only; regions invisible; pointer cursor and tooltip
  on hover; tap/click opens the link confirmation sheet.
- **Interactive mode:** region outlines and indicators visible; keyboard
  Tab/Shift-Tab traverses regions in document order; Enter/Space activates.
- **Discoverability without clutter:** a "show hotspots" toggle and a brief
  highlight pulse when the file is opened (user-configurable).
- Link activation always shows the destination (full URL, scheme, host in
  punycode if IDN) and asks for confirmation unless the user has opted out
  for that host.

## 8. Platform integration (planned, Milestone 7)

| Platform | Mechanism |
|---|---|
| Windows | ProgID + `.limg` association in the installer (MSIX or Inno Setup); "Open with" via registered application. |
| macOS | `CFBundleDocumentTypes` + exported UTI `org.limg.limg` conforming to `public.data` and `public.zip-archive`; Quick Look preview extension as a stretch goal. |
| Linux | Shared MIME-info XML (`application/vnd.limg`, glob `*.limg`, magic at offset 30), `.desktop` file with `MimeType=`. |
| Android | Intent filters for `ACTION_VIEW` / `ACTION_SEND` with `mimeType="application/vnd.limg"` plus a `content://` path-pattern fallback, since file managers often report `application/octet-stream` or `application/zip`. |

## 9. Technology choices and their reasons

| Choice | Reason | Alternative considered |
|---|---|---|
| Flutter/Dart for apps | One UI codebase for 5 platforms (brief) | Native per platform: too costly |
| Pure-Dart core | Testable without Flutter; usable from CLI | Rust core + FFI/WASM: one core for all, but heavier toolchain; revisit if implementations drift |
| TypeScript core for the web | Browsers need JS; Dart-to-JS output is large | Compile Dart to JS/WASM |
| JSON manifest | Universal; JSON Schema tooling | CBOR: smaller but less inspectable |
| JSON Schema 2020-12 | Current draft, good validator support | Hand-written validation only |
| SHA-256 | Universal, in every stdlib and WebCrypto | BLAKE3: faster, less ubiquitous |

## 10. Open questions for the project owner

1. Confirm normalised coordinates use the range **0–1** (the brief's example
   used 0–100).
2. Confirm the media type spelling: `application/vnd.limg` (as briefed) or
   `application/vnd.limg+zip` (RFC 6839 structured suffix, which tells generic
   tools it is a ZIP).
3. Licence: Apache-2.0 for code; Apache-2.0 or CC-BY-4.0 for the spec text.
4. Which reference implementation leads in Milestone 2: Dart (apps first) or
   TypeScript (web first). The roadmap now assumes TypeScript first (web viewer and creator), Dart later for native apps.
