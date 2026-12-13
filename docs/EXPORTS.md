# LIMG exports

`@limg/export` (in `packages/export`) turns a validated LIMG document into
formats that ordinary software already understands. All exports run in the
browser (the web app's **Export** menu) or in Node. Nothing is uploaded.

Only links that pass LIMG's link rules (`https:`, `http:`, `mailto:`,
`tel:`, no user info) are written to any export. Text from the file is
always escaped.

| Export | Function | Links | Scenes | What is lost |
|---|---|---|---|---|
| Web page (.html) | `toHtml(doc)` | `<a>` over the image (SVG) and a list of every link with its full address | All scenes in one file; `goToScene` → in-page link, CSS `:target` shows the scene | No confirmation dialog (no JavaScript); the address list under each picture replaces it. `showInfo` text is listed, not popped up. |
| PDF | `toPdf(doc, { rasterize })` | Link annotations: URI actions; `goToScene` → jump to the scene's page | One page per scene, plus bookmarks | Non-rectangular areas: `/Rect` is the bounding box; `/QuadPoints` (24 bands) follow the shape in viewers that use them, others click on the whole box. WebP and CMYK JPEG are converted to JPEG first. |
| Picture with QR codes (.png) | `planQrSheet` + `drawQrSheet` | One numbered QR code per web/e-mail/phone link; matching numbered badges on the picture | One scene per export | Scene links (QR codes can't open a scene). Long labels are shortened. |
| Picture only | `plainImage(doc, scene)` | None | One scene | All links and metadata. Bytes are the original image. |
| SVG | `toSvg(doc, scene)` | `<a>` elements | One scene | Scene links keep their title but are not links. |
| Image-map HTML | `toImageMapHtml(doc)`, `imageMapSnippet` | `<area>` | All scenes; scene links → in-page anchors | Ellipses and curves become polygons (≤ 0.5 px error); holes are lost; coordinates are whole pixels; the map only lines up when the image is shown at its stored size. Areas are written in reverse order because browsers use the first match and LIMG the last. |

## Security of exported files

- HTML exports contain no scripts. Their CSP is
  `default-src 'none'; img-src data:; style-src 'sha256-…'; base-uri 'none'; form-action 'none'`,
  and `<meta name="referrer" content="no-referrer">`. Web links open in a
  new tab with `rel="noopener noreferrer"`. `http:` links are marked
  "not secure" in the list.
- PDFs contain no JavaScript, forms, launch actions, open actions or
  embedded files (checked by `tools/check_pdf_export.py`).

## How accuracy is tested

- `packages/export/test/export.test.ts`
  - PDF for every sample, checked by an **independent Python checker**
    (`tools/check_pdf_export.py`: zipfile + pypdf + its own geometry):
    page count and aspect, one annotation per linked area, rectangles within
    1 pt, QuadPoints inside the rectangle, URI and page targets, no active
    content; pages rendered with poppler and compared to the source image
    (mean pixel difference < 8/255). A deliberate Y-axis bug was caught.
  - Transparent PNG → colour + soft mask.
  - QuadPoints cover every interior point of a circle and add < 10 % area.
  - HTML: no scripts, CSP hash matches the stylesheet, one link per linked
    area with the right target, text escaped.
  - Image map vs LIMG hit testing on a grid of > 10 000 points per run
    (points within 2 px of an edge and even-odd shapes skipped): all agree.
  - Every QR code decodes (jsQR) back to its link.
- `apps/web/e2e/export.test.mjs` (Chromium): exports from the real app,
  opens HTML and image-map files offline from disk at desktop and phone
  sizes, clicks areas and follows scene links, checks the PDF made in the
  browser (WebP converted by canvas) with the Python checker, and scans the
  QR codes in the downloaded PNG.

## Not done yet

- JPG output for the QR picture (PNG only).
- Choosing which links get QR codes in the UI (the API takes `regionIds`).
- Tagged/accessible PDF (PDF/UA) and PDF/A.
- Testing PDFs in Acrobat, Preview and mobile readers (only poppler/pypdf
  are used in tests).
