# LIMG — Prior Art and Technical Research

Status: Milestone 1 draft · Date: 2026-12-11

This document surveys existing technology that overlaps with LIMG (Linked
Image), states what LIMG does and does not add, and recommends what to reuse
instead of reinventing. It deliberately makes **no claim of novelty or
patentability**: this is an engineering survey, not a legal prior-art search.
Anyone considering a patent filing must commission a professional search.

---

## 1. Summary of findings

- Every individual capability LIMG wants (clickable regions on a raster image,
  multiple links, tooltips, metadata, single-file packaging) **already exists**
  in at least one widely deployed technology.
- The closest existing equivalents are:
  - **SVG** with an embedded raster image and `<a>` elements — single file,
    opens in every browser, supports arbitrary shapes.
  - **HTML image maps** (`<map>`/`<area>`) — rectangles, circles, polygons,
    since HTML 3.2.
  - **PDF link annotations** — rectangles, quadrilaterals and (PDF 2.0
    extension) arbitrary paths.
  - **Hosted interactive-image platforms** (e.g. ThingLink, Genially) — rich
    authoring UX, but proprietary and online.
  - **IPTC Image Regions** and the **W3C Web Annotation** model — standard
    ways to *describe* regions of an image, without an interaction model.
- What is *different* about LIMG is not a new capability but a **constrained,
  declarative, data-only package**: a single offline file whose interactive
  layer is a small, schema-validated JSON document with no scripting, no
  styling language and no network access on open. Its value proposition is
  safety, simplicity and implementability, not expressiveness.
- Recommendation: **reuse** ZIP/OCF packaging conventions, JSON + JSON Schema,
  IPTC-compatible relative coordinates, the glTF extension mechanism, PDF's
  "bounding-rectangle fallback" idea and (later) C2PA for provenance. Treat
  SVG, HTML and PDF as **export targets**, not competitors.

---

## 2. Technologies surveyed

### 2.1 SVG hyperlinks with embedded raster images

- **What it is:** SVG 1.1/2 allows `<image href="data:image/jpeg;base64,...">`
  plus `<a href="...">` wrapping any shape (`rect`, `circle`, `ellipse`,
  `polygon`, `path`).
- **Strengths:** W3C standard; renders in every browser; arbitrary shapes;
  `viewBox` gives resolution-independent coordinates; single file.
- **Weaknesses for LIMG's goals:**
  - SVG is a full document language: scripts, CSS, `foreignObject`, external
    references, animations, XXE-style entity issues in some parsers. Safe SVG
    handling requires sanitisation and is a recurring source of CVEs.
  - Base64 raster embedding adds ~33% size overhead.
  - "Opening" an SVG means opening a browser or an editor; desktop photo
    viewers usually ignore links.
  - Authoring semantics (region titles, accessibility, link metadata) are not
    standardised; every tool invents its own.
- **Lesson:** LIMG should export to SVG, and should *not* allow SVG as the
  primary image (see SECURITY.md).

### 2.2 HTML image maps

- **What it is:** `<img usemap>` + `<map>` + `<area shape="rect|circle|poly"
  coords="..." href="..." alt="...">` ([WHATWG HTML §4.8.12–4.8.14][html-map]).
- **Strengths:** ubiquitous; keyboard focusable; `alt` gives accessible names.
- **Weaknesses:** coordinates are in **CSS pixels of the intrinsic image**,
  so responsive layouts need JavaScript to rescale; only three shapes; not a
  file format (needs an HTML page plus a separate image).
- **Lesson:** LIMG's shape set should be a superset of image-map shapes so
  "Image-map HTML" export is lossless for rect/circle/polygon. LIMG uses
  normalised coordinates to avoid the responsive-scaling problem.

### 2.3 Interactive PDF

- **What it is:** Link annotations (`/Subtype /Link`) with a `/Rect` hot area
  and a `/URI` action. PDF 1.6 added `/QuadPoints` (several quadrilaterals);
  a PDF 2.0 extension (ISO/TS 24654) adds `/Path` for arbitrary line/Bézier
  regions, with fallback to `QuadPoints` and then `Rect` in viewers that do
  not support it ([PDF Association][pdf-links]).
- **Strengths:** ubiquitous viewers; printable; single file.
- **Weaknesses:** heavy format; non-rectangular links are poorly supported by
  viewers; PDF can carry JavaScript and launch actions (security history).
- **Lessons:**
  - Export polygons/paths to PDF as `Rect` + `QuadPoints` approximations, and
    document the loss.
  - Adopt PDF's **fallback-bounding-box** pattern: every non-rectangular
    LIMG region carries a `bounds` rectangle that older readers can use.

### 2.4 JPEG APP markers and XMP

- **What it is:** JPEG stores metadata in APPn segments (EXIF in APP1, XMP in
  APP1 with the Adobe namespace, ICC in APP2, JUMBF/C2PA in APP11). Each
  segment is limited to ~64 KB; larger XMP uses the "Extended XMP" split
  convention. XMP itself is ISO 16684-1 ([Adobe XMP][xmp]).
- **Strengths:** the image stays a normal JPEG; every viewer still displays it.
- **Weaknesses:** social networks and messaging apps routinely strip metadata;
  64 KB segment limit; only one image, so no embedded icons/media; editing
  tools may silently drop unknown segments.
- **Lesson:** useful as an *optional, lossy* "embedded profile" (see
  ARCHITECTURE.md §4) but not reliable as the canonical carrier.

### 2.5 PNG ancillary chunks

- **What it is:** PNG chunks are typed; lowercase first letter = ancillary
  (safe to ignore). Text goes in `tEXt`/`zTXt`/`iTXt`; `eXIf` carries EXIF.
  The PNG Third Edition became a W3C Recommendation in 2025 ([W3C PNG][png]).
  Private chunk types are allowed by the naming rules.
- **Strengths:** clean, robust extension mechanism; CRC per chunk; normal
  viewers ignore unknown ancillary chunks.
- **Weaknesses:** same stripping problem as JPEG; PNG-only.
- **Lesson:** PNG's "critical vs ancillary" bit is the model for LIMG's
  `extensionsRequired` vs `extensionsUsed`.

### 2.6 WebP RIFF container

- **What it is:** RIFF chunks; the extended format (`VP8X`) has flags for
  `EXIF` and `XMP ` chunks, and readers are told to ignore unknown chunks
  ([WebP container spec][webp]; media type registered as RFC 9649).
- **Lesson:** another viable host for an embedded profile; same caveats.

### 2.7 OpenDocument, EPUB and other ZIP-based containers

- **What it is:** OpenDocument (ODF), EPUB OCF, Office Open XML (OPC), JAR,
  APK, glTF-adjacent `.usdz`, `.kmz`. ODF and EPUB put an uncompressed
  `mimetype` entry first so the media type appears at a fixed byte offset
  ([EPUB OCF 3.2][ocf]).
- **Strengths:** universal library support; inspectable with any unzip tool;
  multiple files per package.
- **Weaknesses:** ZIP is under-specified and parsers disagree. A 2025 USENIX
  Security paper tested 50 ZIP parsers in 19 languages and found 14 classes
  of parsing ambiguity, including attacks on signed JARs and office documents
  ([My ZIP isn't your ZIP][zipdiff]). Overlapping-entry "zip bombs" reach
  extreme ratios ([A better zip bomb][fifield]).
- **Lesson:** ZIP is acceptable **only with a strict profile** that rules
  out the ambiguous features. See ARCHITECTURE.md §4 and SPECIFICATION.md §4.

### 2.8 Other binary containers considered

- **glTF / GLB:** a 12-byte header followed by a JSON chunk and a BIN chunk.
  Simple, streamable, very easy to parse. Its `extensionsUsed` /
  `extensionsRequired` mechanism is a proven compatibility model.
- **ISOBMFF / HEIF / JPEG XL container:** box-based, powerful, heavy; overkill
  for a JSON manifest plus a handful of assets.
- **Motion Photo (Android):** a JPEG with an MP4 appended after the image
  data, located via XMP ([Motion Photo format][motion]). Shows that
  "normal image + trailing payload" polyglots are deployable, and also why
  they are fragile (editors truncate trailing data).

### 2.9 Existing interactive-image platforms

- **ThingLink, Genially, H5P "Image Hotspots", Canva/Adobe Express interactive
  exports** and similar tools offer hotspot authoring, tooltips, media and
  links ([ThingLink tagging][thinglink]).
- They are **hosted, proprietary, online-first**; content is viewed through
  the vendor's web player or embed code. Exports, where available, are
  HTML/iframe embeds rather than an open single-file format.
- Several of these platforms also link images together (multi-scene
  "tours"), and PDF does the same with internal GoTo links between pages.
  LIMG scenes follow the same idea, offline and in an open format.
- **Lesson:** the authoring UX is well understood; the gap is an open,
  offline, vendor-neutral file.

### 2.10 Image-metadata and annotation standards

- **IPTC Photo Metadata — Image Regions** (added in IPTC 2019.1): regions with
  rectangle, circle or polygon boundaries, in `pixel` or `relative` units,
  with role and content-type vocabularies ([IPTC][iptc]). No interaction
  model (no links/actions).
- **W3C Web Annotation Data Model** (2017 Recommendation): targets image
  regions via `FragmentSelector` (`xywh=` media fragments) or `SvgSelector`;
  IIIF uses it for manuscript annotation ([W3C][anno], [IIIF][iiif]).
- **EXIF, XMP, Dublin Core:** descriptive metadata.
- **C2PA Content Credentials:** cryptographically signed provenance manifests
  in JUMBF, embeddable in JPEG, PNG, WebP and others ([C2PA 2.2][c2pa]).
- **Lessons:**
  - Use IPTC-compatible relative coordinates (origin top-left, 0–1).
  - Map LIMG regions to Web Annotation for interoperability later.
  - Prefer C2PA over a home-grown signature scheme for provenance, once its
    tooling suits a ZIP container; until then sign the manifest (see
    SECURITY.md §7).

---

## 3. Comparison matrix

| Capability | SVG | HTML map | PDF | XMP/PNG chunk | Hosted platforms | **LIMG v1** |
|---|---|---|---|---|---|---|
| Single self-contained file | Yes | No | Yes | Yes | No | Yes |
| Works offline | Yes | Yes | Yes | Yes | No | Yes |
| Shown by ordinary image viewers | Partly | No | No | **Yes (image only)** | No | No (thumbnail only via OS plug-ins) |
| Rect / circle / polygon | Yes | Yes | Rect, quads | IPTC: yes | Yes | Yes |
| Freeform curves | Yes | No | PDF 2.0 ext. | No | Varies | Yes (restricted path) |
| Resolution-independent coords | viewBox | No | Page units | IPTC relative | Yes | Yes (normalised) |
| Scripting possible | **Yes** | Page can | **Yes** | No | Vendor | **No, by design** |
| Formal schema for interactive layer | No | No | Yes | Partial | No | Yes |
| Embedded icons/media | Yes | No | Yes | No | Yes | Yes |
| Open specification | Yes | Yes | ISO | Yes | No | Yes |

---

## 4. What is technically different about LIMG

1. **Data-only interactive layer.** No script, no CSS, no markup; a closed set
   of action types. Viewers can be safe by construction rather than by
   sanitisation.
2. **No network traffic on open.** Opening a file never fetches anything.
   Links are opened only on explicit user activation.
3. **Normalised geometry with mandatory fallback bounds**, so new shape types
   degrade predictably in older viewers.
4. **Strict ZIP profile** that forbids the ambiguous ZIP features known to
   cause parser differentials.
5. **Per-asset SHA-256 integrity** inside the manifest, so a single signature
   over the manifest covers every byte that matters.
6. **One schema, many exports:** the same model round-trips to SVG, HTML image
   map, interactive PDF and QR-annotated rasters.

## 5. What might be novel in the combination

- Individually, none of the above is new. The *combination* — a dedicated,
  strictly profiled, signed-manifest, data-only interactive-raster container
  with a conformance suite — is not something this survey found as an open
  standard. That is a statement about this survey only. **It is not a
  novelty or patentability opinion.** Prior work in e-learning formats
  (SCORM/H5P packages), map formats (KMZ) and vendor formats may overlap and
  was not exhaustively examined.

## 6. Interoperability problems to expect

- **Ordinary viewers will not show links.** A `.limg` opened in Photos,
  Preview or Windows Photos shows nothing (it is a ZIP). Mitigations: OS
  thumbnail/Quick Look providers, and exports.
- **Platforms strip unknown files and metadata.** Email gateways and chat apps
  may block or re-encode ZIP-based files; some flag unknown ZIP types.
- **MIME type is unregistered.** `application/vnd.limg` is a *proposal* until
  registered with IANA under the vendor tree ([RFC 6838][rfc6838]); servers
  will send `application/octet-stream` or `application/zip` meanwhile.
- **EXIF orientation.** Browsers apply EXIF orientation by default; native
  decoders may not. Region coordinates break if viewers disagree, so the
  spec requires orientation to be baked into pixels.
- **Colour management** (ICC profiles, HDR gain maps) differs across
  decoders; visual only, does not affect hit testing.
- **Curve flattening** for hit testing differs slightly between
  implementations; the spec defines a tolerance.
- **Export lossiness:** image maps have no curves; PDF viewers often ignore
  non-rectangular link areas; QR exports capture only URLs.

## 7. Security concerns (overview)

Full treatment in SECURITY.md. Key categories: ZIP parser differentials,
decompression bombs, path traversal ("zip slip"), image-decoder exploits,
malicious or deceptive URLs (homographs, `javascript:`), privacy leaks via
automatic fetching, and forged authorship.

## 8. Relevant open-source licences (to be confirmed in licence review)

| Component | Typical licence | Note |
|---|---|---|
| LIMG code (proposed) | Apache-2.0 | Patent grant; permissive |
| LIMG specification text (proposed) | CC-BY-4.0 or Apache-2.0 | Decide in licence review |
| Flutter / Dart SDK | BSD-3-Clause | Permissive |
| Dart `archive` package | MIT | ZIP read/write |
| fflate (JS) | MIT | ZIP/DEFLATE in browsers |
| JSZip (JS) | MIT or GPLv3 (dual) | Choose MIT |
| pdf-lib (JS) / Dart `pdf` package | MIT / Apache-2.0 | PDF export |
| Python `zipfile`, `json` | PSF | stdlib |
| `jsonschema` (Python) | MIT | Validation |
| zlib | zlib licence | DEFLATE |
| C2PA SDKs (`c2pa-rs` etc.) | MIT / Apache-2.0 | Future provenance |

All versions and licences must be re-checked when dependencies are actually
added (Milestone 2 onward). Avoid GPL/AGPL in the core libraries so third
parties can embed them.

## 9. Should LIMG reuse an existing format instead?

| Option | Verdict |
|---|---|
| Use SVG as "the" LIMG format | **No as canonical** (attack surface, inconsistent viewers, no authoring semantics); **yes as export**. |
| Use HTML image map | No: not a file format. Yes as export. |
| Use PDF | No: heavy, scriptable, poor non-rect links. Yes as export. |
| Put the manifest in XMP / PNG chunk | Not as canonical (stripping, size limits). **Worth an optional "embedded profile" later.** |
| Reuse an e-learning package (H5P) | No: requires a JS runtime; scripting by design. |
| New ZIP-based container with strict profile | **Recommended for v1**, reusing OCF conventions, JSON Schema, IPTC coordinates and glTF-style extensions. |

---

## References

- [html-map]: https://html.spec.whatwg.org/multipage/image-maps.html
- [pdf-links]: https://www.pdfa.org/introducing-non-rectangular-links-to-pdf/
- [xmp]: https://developer.adobe.com/xmp/docs/xmp-specifications/
- [png]: https://www.w3.org/TR/png-3/
- [webp]: https://developers.google.com/speed/webp/docs/riff_container
- [ocf]: https://w3.org/publishing/epub32/epub-ocf.html
- [zipdiff]: https://www.usenix.org/conference/usenixsecurity25/presentation/you
- [fifield]: https://www.usenix.org/conference/woot19/presentation/fifield
- [motion]: https://developer.android.com/media/platform/motion-photo-format
- [thinglink]: https://support.thinglink.com/hc/en-us/articles/360021500733-Tagging-Images
- [iptc]: https://iptc.org/standards/photo-metadata/iptc-standard/
- [anno]: https://www.w3.org/TR/annotation-model
- [iiif]: https://iiif.io/api/annex/openannotation/
- [c2pa]: https://c2pa.org/specifications/specifications/2.2/specs/C2PA_Specification.html
- [rfc6838]: https://rfc-editor.org/rfc/rfc6838.html

[html-map]: https://html.spec.whatwg.org/multipage/image-maps.html
[pdf-links]: https://www.pdfa.org/introducing-non-rectangular-links-to-pdf/
[xmp]: https://developer.adobe.com/xmp/docs/xmp-specifications/
[png]: https://www.w3.org/TR/png-3/
[webp]: https://developers.google.com/speed/webp/docs/riff_container
[ocf]: https://w3.org/publishing/epub32/epub-ocf.html
[zipdiff]: https://www.usenix.org/conference/usenixsecurity25/presentation/you
[fifield]: https://www.usenix.org/conference/woot19/presentation/fifield
[motion]: https://developer.android.com/media/platform/motion-photo-format
[thinglink]: https://support.thinglink.com/hc/en-us/articles/360021500733-Tagging-Images
[iptc]: https://iptc.org/standards/photo-metadata/iptc-standard/
[anno]: https://www.w3.org/TR/annotation-model
[iiif]: https://iiif.io/api/annex/openannotation/
[c2pa]: https://c2pa.org/specifications/specifications/2.2/specs/C2PA_Specification.html
[rfc6838]: https://rfc-editor.org/rfc/rfc6838.html
