# LIMG — Linked Image

An open, interactive image-container format: a raster image plus clickable
regions, links, tooltips and metadata, in a single self-contained `.limg`
file. A file can also hold several linked images ("scenes"), for example a
library floor plan → a shelf → a book's cover and details. Ordinary JPG/PNG viewers do **not** understand LIMG links; a LIMG
viewer or one of the exports (SVG, HTML, PDF) is needed.

**Status:** Milestone 4: web viewer, web creator, embeddable viewer and
exports (HTML, PDF, QR picture, SVG, image map), all in the browser. Not
hosted yet and not production-ready.

## Documents

| File | Contents |
|---|---|
| [PRIOR_ART.md](PRIOR_ART.md) | Survey of SVG, image maps, PDF, XMP, PNG/WebP chunks, ZIP containers, platforms, metadata standards |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Modules, data flow, container evaluation (ZIP vs alternatives) |
| [SPECIFICATION.md](SPECIFICATION.md) | LIMG 1.0 Working Draft 1 |
| [FORMAT_SCHEMA.json](FORMAT_SCHEMA.json) | JSON Schema (2020-12) for `manifest.json` |
| [SECURITY.md](SECURITY.md) | Threat model and mandatory controls |
| [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) | Milestones 1–8, open questions |
| [spec/examples/](spec/examples/) | Valid and invalid example manifests |

## Code

| Path | Contents |
|---|---|
| [packages/core](packages/core) | `@limg/core`: TypeScript reader, writer, validator and hit testing (browser and Node) |
| [packages/viewer](packages/viewer) | `@limg/viewer`: embeddable viewer (`LIMG.open`, `LIMG.render`, `LIMG.getLinks`) |
| [packages/export](packages/export) | `@limg/export`: HTML, PDF, QR picture, SVG, image-map exports ([docs/EXPORTS.md](docs/EXPORTS.md)) |
| [packages/limg_dart](packages/limg_dart) | `package:limg`: Dart reader, writer, validator and hit testing (same corpus) |
| [apps/limg_app](apps/limg_app) | Mac app (Flutter): view and make `.limg` files |
| [apps/web](apps/web) | Web app: viewer (`view.html`), creator (`create.html`), embed demo; works offline after first visit |
| [tools/limg_validate.py](tools/limg_validate.py) | Independent Python validator for `.limg` files |
| [conformance/](conformance) | Conformance corpus: valid and invalid `.limg` files with expected error codes |
| [samples/](samples) | Sample files: meeting poster, business card, park map, library with scenes |

## Running the tests

```sh
# TypeScript (Node 20+), from the repo root
npm ci
npm run typecheck && npm test

# Export tests also need: pip install pypdf pillow; poppler-utils (pdftoppm)

# Browser tests (Playwright + Chromium; also needs Python + jsonschema)
npx playwright install chromium
npm run e2e

# Run the web app locally
npm run dev -w apps/web

# Python (3.10+)
pip install jsonschema
python3 -m unittest discover -s tools -p 'test_*.py'

# Dart core and Mac app (Flutter 3.50+)
(cd packages/limg_dart && dart test)
(cd apps/limg_app && flutter test)
# Build the Mac app (on macOS only)
(cd apps/limg_app && flutter build macos)

# Validate a file
python3 tools/limg_validate.py samples/library-scenes.limg
```

## Licence

Apache-2.0. See [LICENSE](LICENSE).
