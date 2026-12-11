# LIMG — Development Roadmap

Status: Milestone 1 draft · Date: 2026-12-11

Each milestone ends with: files created, architecture decisions, tests run
with real results, known gaps, and **owner approval before the next
milestone starts**. Nothing is called "production-ready" until its tests
pass in CI.

## Milestone 1 — Research and specification (this PR)

| Deliverable | Status |
|---|---|
| PRIOR_ART.md | Draft |
| ARCHITECTURE.md (incl. ZIP vs alternatives) | Draft |
| SPECIFICATION.md (1.0 Working Draft 1) | Draft |
| FORMAT_SCHEMA.json (JSON Schema 2020-12) | Draft, tested against examples |
| SECURITY.md | Draft |
| DEVELOPMENT_ROADMAP.md | This file |
| Multi-image scenes (`scenes`, `goToScene`) — library use case | Draft, in spec, schema and examples |
| `spec/examples/` (5 valid, 23 invalid manifests) | Seed of the conformance corpus |
| `tools/check_manifest.py` + tests | Manifest-level checker only (no ZIP) |

Exit criteria: owner reviews and answers the open questions below.

## Milestone 2 — Reader, writer, validator, samples

- `limg_container` (pure Dart): strict ZIP profile reader and writer.
- `limg_core` (pure Dart): model, I-JSON parsing, schema + semantic
  validation, hashes, hit testing, version/extension handling.
- `limg-py` validator CLI (reuses `tools/check_manifest.py`) extended to full
  containers — the second, independent implementation that keeps the spec
  honest.
- Conformance corpus v0: `conformance/valid/*.limg`,
  `conformance/invalid/*.limg` with `expected.json` (error codes), including
  ZIP differential cases (header mismatch, duplicate names, data descriptor,
  prefixed data, overlapping entries, ZIP64, bombs).
- Reference samples: meeting poster, business card, map, diagram.
- Tests: unit, round-trip (create → save → open → edit → save → reopen),
  hit-testing golden points, fuzzing smoke test.
- CI: GitHub Actions running Dart and Python tests.
- Risk: Dart SDK availability in the build environment; pin versions.

## Milestone 3 — Viewers

- Flutter `limg_renderer` + `limg_viewer` (desktop first): zoom/pan, normal
  and interactive modes, tooltips, keyboard traversal, screen-reader
  semantics, link confirmation sheet, corrupt-file messages, scene
  navigation (back, home, breadcrumbs) with lazy image decoding.
- TypeScript `@limg/core` + `@limg/viewer`: `LIMG.open`, `LIMG.render`,
  `LIMG.getLinks`; local file and URL loading; offline after load.
- Both implementations pass the same conformance corpus.
- Demo web page with sample files.

## Milestone 4 — Creator and editor

- Import JPG/PNG/WebP (orientation normalised, optional metadata stripping).
- Tools: rectangle, circle/ellipse, polygon, freeform path; move, resize,
  delete, duplicate, copy/paste, layer order, multi-select.
- Command-pattern undo/redo; properties panel; link validation; preview and
  "test link" mode; save as `.limg`.
- Scenes: add/remove/reorder scenes, link a region to a scene, warn about
  unreachable scenes.

## Milestone 5 — Exporters

- JPG/PNG (image only), SVG, HTML (offline, CSP), image-map HTML,
  interactive PDF (Rect + QuadPoints), QR-annotated raster (`limg.qr`).
- Multi-scene exports: HTML sections with anchors, PDF pages with GoTo
  links, one SVG per scene.
- Coordinate-fidelity tests per format; documented lossiness (e.g. curves in
  image maps become polygons).

## Milestone 6 — Platform integration

- Windows ProgID/installer association; macOS UTI + document types (Quick
  Look as stretch); Linux shared-MIME-info + desktop entry; Android intent
  filters (VIEW, SEND) with content-URI handling.

## Milestone 7 — SDKs, docs, conformance

- Publish JS/TS and Python SDKs (reader, writer, validator, export helpers).
- API_REFERENCE.md, CONFORMANCE.md, VERSIONING.md, CONTRIBUTING.md.
- Conformance suite v1 with a runner usable by third parties.
- Later SDKs (Kotlin, Swift, C#) only after the spec reaches 1.0 final.

## Milestone 8 — Release engineering

- CI/CD: builds for Android (APK/AAB), Windows installer, macOS app (Intel
  and Apple Silicon), Linux AppImage and DEB, web viewer.
- Reproducible build instructions; signing; release notes.
- IANA media-type registration request once the spec is final.

## Open questions for the owner (needed before Milestone 2)

1. **Coordinates 0–1** instead of the brief's 0–100? (Spec assumes 0–1.)
2. **Media type:** `application/vnd.limg` (as briefed) or
   `application/vnd.limg+zip`?
3. **Region model:** the spec uses `regions[]` with an `action` object
   instead of the brief's `links[]` with a bare `url`, so non-link regions
   (info, media) fit cleanly. OK?
4. **Licence:** Apache-2.0 for code; Apache-2.0 or CC-BY-4.0 for spec text.
5. **Milestone 2 lead language:** Dart core + Python validator (assumed), or
   TypeScript first for the web?
6. **Schema `$id` domain:** `limg.org` is a placeholder; the project needs a
   domain or should use the GitHub URL.

## Risks

| Risk | Mitigation |
|---|---|
| Users expect `.limg` to open in ordinary photo apps | Clear messaging; thumbnails/Quick Look; exports; possible embedded profile later |
| Two reference implementations drift | Shared conformance corpus is mandatory in CI for both |
| ZIP libraries cannot enforce the strict profile | Write a small dedicated ZIP reader (central-directory parsing is ~300 lines) rather than trusting generic libraries |
| Scope creep toward a document format | Keep core to image + regions + actions; everything else via extensions |
| MIME type stays unregistered | Content sniffing; register after 1.0 final |
