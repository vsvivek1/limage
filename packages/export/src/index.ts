export { LimgExportError, exportFilename, regionPolygons, pixelBox, safeUrl, POLY_TOLERANCE_PX } from "./common.js";
export { toHtml, type HtmlExportOptions } from "./html.js";
export { toSvg, shapeSvg } from "./svg.js";
export { toImageMapHtml, imageMapAreas, imageMapSnippet, type ImageMapArea } from "./imagemap.js";
export { toPdf, pdfString, quadBands, type PdfExportOptions } from "./pdf.js";
export { qrLinks, qrMatrix, qrRgba, planQrSheet, drawQrSheet, type QrLink, type QrMatrix, type QrSheetPlan, type Ctx2D } from "./qr.js";

import type { LimgDocument } from "@limg/core";
/** The scene's original image file, unchanged (plain JPG/PNG/WebP export). */
export function plainImage(doc: LimgDocument, sceneId = "main"): { bytes: Uint8Array; mime: string; ext: string } {
  const s = doc.scene(sceneId);
  if (!s) throw new Error(`no scene ${sceneId}`);
  const ext = s.image.mime === "image/jpeg" ? "jpg" : s.image.mime === "image/png" ? "png" : "webp";
  return { bytes: doc.entry(s.image.path), mime: s.image.mime, ext };
}
