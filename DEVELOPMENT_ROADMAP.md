# LIMG — Development Roadmap

Status: Milestones 1–4 done; Mac app (Flutter) in review · Date: 2026-12-13

## Strategy: product first, format underneath

A new file format only succeeds if people already want what it does. Nobody
installs a viewer for a format they have never received. So LIMG is built
in this order:

1. **A free web creator and web viewer** that work in any browser, with
   nothing to install.
2. **One-click exports** to formats everyone can already open: HTML, PDF,
   QR-code images (and later SVG and image-map HTML). This gives value on
   day one, even when the receiver has never heard of LIMG.
3. **Real users** (a few schools, shops and libraries) try it and tell us
   what they actually need.
4. Only then: native apps, file associations, more SDKs and a push for the
   `.limg` format itself.

The open specification still comes first and stays the source of truth, so
the web tools write real, conforming `.limg` files from the start.

Each milestone ends with: files created, architecture decisions, tests run
with real results, known gaps, and **owner approval before the next
milestone starts**. Nothing is called "production-ready" until its tests
pass in CI.

## Milestone 1 — Research and specification (done, PR 1)

| Deliverable | Status |
|---|---|
| PRIOR_ART.md | Draft |
| ARCHITECTURE.md (incl. ZIP vs alternatives) | Draft |
| SPECIFICATION.md (1.0 Working Draft 1) | Draft |
| FORMAT_SCHEMA.json (JSON Schema 2020-12) | Draft, tested against examples |
| SECURITY.md | Draft |
| DEVELOPMENT_ROADMAP.md | This file |
| Multi-image scenes (`scenes`, `goToScene`): library use case | Draft, in spec, schema and examples |
| `spec/examples/` (5 valid, 23 invalid manifests) | Seed of the conformance corpus |
| `tools/check_manifest.py` + tests | Manifest-level checker only (no ZIP) |

Exit criteria: owner reviews and answers the open questions below.

## Milestone 2 — TypeScript core library (done, PR 2)

Delivered in `packages/core` (`@limg/core`), `tools/limg_validate.py`,
`conformance/` and `samples/`. See the PR for test results.

- `@limg/core` (TypeScript, runs in browsers and Node): strict ZIP profile
  reader and writer, I-JSON parsing, schema and semantic validation, SHA-256
  via WebCrypto, hit testing, scenes, version and extension handling.
- Python validator (extends `tools/check_manifest.py` to full `.limg`
  files): a second, independent implementation that keeps the spec honest.
- Conformance corpus v0: `conformance/valid/*.limg` and
  `conformance/invalid/*.limg` with expected error codes, including the ZIP
  attack cases (header mismatch, duplicate names, data descriptors, prefixed
  data, overlapping entries, ZIP64, bombs).
- Sample files: meeting poster, business card, map, library with scenes.
- Tests: unit, round-trip (create → save → open → edit → save → reopen),
  hit-testing golden points, fuzzing smoke test. CI runs on every push.

## Milestone 3 — Web viewer and web creator (MVP, done, PR 2)

Delivered in `packages/viewer` (`@limg/viewer`) and `apps/web`. Tested with
unit tests (happy-dom) and Playwright browser tests (desktop and phone
sizes, keyboard, offline, creator save checked by the Python validator).
Not yet done: hosting (GitHub Pages), a standalone `limg-viewer.js` bundle
for other sites, screen-reader testing with real assistive technology,
Safari/Firefox runs.

- **Web viewer:** open a `.limg` from disk or a link; zoom and pan; normal
  and interactive modes; tooltips; keyboard and screen-reader support; link
  confirmation; scene navigation (back, home, breadcrumbs); works on phones;
  works offline after first load (PWA).
- **Web creator:** import JPG/PNG/WebP; draw rectangles, circles, polygons
  and freeform shapes; move, resize, delete, duplicate, undo/redo; add links,
  titles and descriptions; add scenes and link areas to them; preview and
  test links; save as `.limg`.
- **Embeddable viewer:** `LIMG.open(file)`, `LIMG.render(container, file)`,
  `LIMG.getLinks(file)` for websites.
- Everything runs in the browser. Files are not uploaded to any server.
- Static hosting (e.g. GitHub Pages). No accounts in the MVP.

## Milestone 4 — One-click exports (in the browser) (done, PR 3)

Delivered in `packages/export` (`@limg/export`) and the web app's Export
menu: HTML, PDF, QR picture (PNG), picture only, SVG, image-map HTML.
Losses and tests: [docs/EXPORTS.md](docs/EXPORTS.md).

- HTML (single offline file with a strict CSP), PDF with clickable areas
  (one page per scene), QR-code images (JPG/PNG with QR codes for chosen
  links), plain JPG/PNG.
- Then SVG and image-map HTML.
- Tests that every export keeps coordinates and link targets accurate;
  documented losses (e.g. curves become polygons in image maps).

## Mac viewer + maker app (Flutter) (in review)

Owner decision (2026-12-13): skip the pilot for now; build a desktop
viewer-and-maker app, Mac first, in Flutter.

- `packages/limg_dart` (`package:limg`): pure-Dart reader, writer, validator
  and hit testing. Passes the same conformance corpus as TypeScript and
  Python, and the shared hit-test golden grid (`conformance/hit-golden.json`).
- `apps/limg_app`: macOS app. Open/view (zoom, back, hotspots, keyboard,
  link confirmation), maker (rectangle, circle, ellipse, polygon, freehand,
  move/resize, undo/redo, scenes, preview, save). Finder double-click opens
  `.limg` files (UTI `org.limg.limg`).
- Not yet in the app: exports, recent files, autosave, drag-and-drop.
- The `.app` must be built on macOS (`flutter build macos`).

## Milestone 5 — Pilot with real users (deferred by the owner)

- Recruit 3–5 pilot groups: e.g. a school (interactive diagrams), a shop
  (catalogue or poster with buy links), a library (floor plan → shelf → book).
- Watch them create and share real files. Measure: time to make a first
  file, which exports they use, whether receivers can open what they get,
  what confused them.
- Decide from evidence: spec changes, which exports matter most, whether the
  `.limg` file itself is used or people mostly share exports.
- Output: pilot report and a list of spec changes for 1.0 Candidate.

## Milestone 6 — Native apps (only if pilots justify them)

- Flutter apps for Android, Windows, macOS and Linux, using a pure-Dart core
  (`limg_container`, `limg_core`) that passes the same conformance corpus.
- Viewer first, creator second.

## Milestone 7 — Platform integration

- Windows ProgID and installer association; macOS UTI and document types
  (Quick Look as a stretch goal); Linux shared-MIME-info and desktop entry;
  Android intent filters (VIEW, SEND) with content-URI handling.

## Milestone 8 — SDKs, docs, conformance, release

- Publish the JS/TS and Python SDKs; API_REFERENCE.md, CONFORMANCE.md,
  VERSIONING.md, CONTRIBUTING.md; conformance runner for third parties.
- Kotlin, Swift and C# SDKs only after the spec reaches 1.0 final.
- Release builds and CI/CD for all platforms (APK/AAB, Windows installer,
  macOS Intel and Apple Silicon, AppImage, DEB, web).
- IANA media-type registration request once the spec is final.

## Decisions (confirmed by the owner, 2026-12-12)

1. Coordinates 0–1.
2. `regions[]` with an `action` object.
3. Media type `application/vnd.limg`.
4. Licence Apache-2.0.
5. TypeScript first.

Still open: the schema `$id` domain (`limg.org` is a placeholder).

## Risks

| Risk | Mitigation |
|---|---|
| Nobody wants a new format | Exports give value without it; pilots test demand before native apps |
| Receivers cannot open `.limg` files | Share exports (HTML/PDF/QR) or a web-viewer link; the viewer needs no install |
| Users expect `.limg` to open in ordinary photo apps | Clear messaging; thumbnails/Quick Look later; possible embedded profile |
| Web and native implementations drift | Shared conformance corpus is mandatory in CI for both |
| ZIP libraries cannot enforce the strict profile | Write a small dedicated ZIP reader (~300 lines) rather than trusting generic libraries |
| Scope creep toward a document format | Keep core to images + regions + actions + scenes; everything else via extensions |
| MIME type stays unregistered | Content sniffing; register after 1.0 final |
