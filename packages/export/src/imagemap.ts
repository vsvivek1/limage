/**
 * Classic HTML image-map export (<map>/<area>), for old web pages, e-mail
 * builders and CMSs that accept only image maps.
 *
 * Documented losses (see docs/EXPORTS.md):
 * - Circles keep their exact shape. Ellipses and curves become polygons
 *   (max 0.5 px error).
 * - Holes are lost: each subpath becomes its own clickable polygon.
 * - Coordinates are whole pixels (HTML requires integers in practice).
 * - Image maps do not scale with the image unless the page keeps the
 *   image at its natural size; we set width/height to the stored size.
 * - Browsers use the FIRST matching <area>, LIMG uses the LAST matching
 *   region, so areas are written in reverse order.
 */
import { type LimgDocument, type ResolvedScene } from "@limg/core";
import { dataUri, docTitle, esc, regionPolygons, safeUrl, sceneAnchor, sceneImage, sha256Base64, targetScene } from "./common.js";

export interface ImageMapArea {
  regionId: string;
  shape: "rect" | "circle" | "poly";
  coords: number[];
  href: string | null;
  title: string;
}

/** The <area> list for one scene, in browser (first-match) order. */
export function imageMapAreas(doc: LimgDocument, scene: ResolvedScene): ImageMapArea[] {
  const { width: w, height: h } = scene.image;
  const out: ImageMapArea[] = [];
  for (const r of [...scene.regions].reverse()) {
    const url = safeUrl(r);
    const to = targetScene(doc, r);
    const href = url ?? (to ? "#" + sceneAnchor(to) : null);
    const c = r.coordinates as Record<string, any>;
    const base = { regionId: r.id, href, title: r.tooltip || r.title };
    if (r.shape === "rectangle") {
      out.push({ ...base, shape: "rect", coords: [c.x * w, c.y * h, (c.x + c.width) * w, (c.y + c.height) * h].map(Math.round) });
    } else if (r.shape === "circle") {
      out.push({ ...base, shape: "circle", coords: [c.cx * w, c.cy * h, c.r * w].map(Math.round) });
    } else {
      for (const poly of regionPolygons(r, w, h)) {
        out.push({ ...base, shape: "poly", coords: poly.flat().map(Math.round) });
      }
    }
  }
  return out;
}

/** HTML for one scene: an <img usemap> and its <map>. */
export function imageMapSnippet(doc: LimgDocument, scene: ResolvedScene, imageSrc: string): string {
  const name = "limg-" + sceneAnchor(scene.id);
  const areas = imageMapAreas(doc, scene)
    .map((a) => {
      const link = a.href
        ? a.href.startsWith("#")
          ? ` href="${esc(a.href)}"`
          : ` href="${esc(a.href)}" target="_blank" rel="noopener noreferrer"`
        : " nohref";
      return `<area shape="${a.shape}" coords="${a.coords.join(",")}"${link} alt="${esc(a.title)}" title="${esc(a.title)}">`;
    })
    .join("\n");
  const { width, height } = scene.image;
  return `<img src="${esc(imageSrc)}" width="${width}" height="${height}" alt="${esc(scene.image.alt ?? scene.title)}" usemap="#${name}">
<map name="${name}">
${areas}
</map>`;
}

const CSS = `body{font:16px/1.5 system-ui,sans-serif;margin:16px}img{max-width:none}section{margin-bottom:2em}`;

/** A full offline page with every scene as an image map. */
export async function toImageMapHtml(doc: LimgDocument): Promise<string> {
  const title = docTitle(doc);
  const csp = `default-src 'none'; img-src data:; style-src 'sha256-${await sha256Base64(CSS)}'; base-uri 'none'; form-action 'none'`;
  const sections = doc.scenes
    .map((s) => `<section id="${sceneAnchor(s.id)}"><h2>${esc(s.title)}</h2>\n${imageMapSnippet(doc, s, dataUri(s.image.mime, sceneImage(doc, s)))}</section>`)
    .join("\n");
  return `<!DOCTYPE html>
<html lang="${esc(doc.manifest.lang ?? "en")}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<h1>${esc(title)}</h1>
${sections}
</body>
</html>
`;
}
