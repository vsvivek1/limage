# LIMG — Linked Image

An open, interactive image-container format: a raster image plus clickable
regions, links, tooltips and metadata, in a single self-contained `.limg`
file. A file can also hold several linked images ("scenes"), for example a
library floor plan → a shelf → a book's cover and details. Ordinary JPG/PNG viewers do **not** understand LIMG links; a LIMG
viewer or one of the exports (SVG, HTML, PDF) is needed.

**Status:** Milestone 1 — research and draft specification. No application
code yet.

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

## Checking the examples

```sh
pip install jsonschema
python3 tools/check_manifest.py spec/examples/valid/*.json
python3 -m unittest discover -s tools -p 'test_*.py'
```

## Licence

To be decided in licence review (proposed: Apache-2.0).
