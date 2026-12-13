/**
 * Standalone SVG export of one scene: the image plus <a> links.
 *
 * Loss: goToScene links have nowhere to go in a single SVG file, so those
 * areas keep their title but are not links. Use the HTML export for scenes.
 */
import { type LimgDocument, type Region } from "@limg/core";
import { dataUri, esc, r2, safeUrl, sceneImage } from "./common.js";

/** SVG markup for a region's shape, in image pixels. */
export function shapeSvg(region: Region, w: number, h: number): string {
  const c = region.coordinates as Record<string, any>;
  switch (region.shape) {
    case "rectangle":
      return `<rect x="${r2(c.x * w)}" y="${r2(c.y * h)}" width="${r2(c.width * w)}" height="${r2(c.height * h)}"/>`;
    case "circle":
      return `<circle cx="${r2(c.cx * w)}" cy="${r2(c.cy * h)}" r="${r2(c.r * w)}"/>`;
    case "ellipse":
      return `<ellipse cx="${r2(c.cx * w)}" cy="${r2(c.cy * h)}" rx="${r2(c.rx * w)}" ry="${r2(c.ry * h)}"/>`;
    case "polygon":
      return `<polygon fill-rule="${c.fillRule === "evenodd" ? "evenodd" : "nonzero"}" points="${(c.points as [number, number][])
        .map(([x, y]) => `${r2(x * w)},${r2(y * h)}`)
        .join(" ")}"/>`;
    case "path":
      return `<path fill-rule="${c.fillRule === "evenodd" ? "evenodd" : "nonzero"}" d="${(c.commands as (string | number)[][])
        .map(([op, ...n]) => String(op) + (n as number[]).map((v, i) => r2(i % 2 === 0 ? v * w : v * h)).join(" "))
        .join(" ")}"/>`;
    default: {
      const b = region.bounds;
      return b ? `<rect x="${r2(b.x * w)}" y="${r2(b.y * h)}" width="${r2(b.width * w)}" height="${r2(b.height * h)}"/>` : "";
    }
  }
}

export function toSvg(doc: LimgDocument, sceneId = "main"): string {
  const scene = doc.scene(sceneId);
  if (!scene) throw new Error(`no scene ${sceneId}`);
  const { width: w, height: h } = scene.image;
  const body = scene.regions
    .map((r) => {
      const s = shapeSvg(r, w, h);
      if (!s) return "";
      const url = safeUrl(r);
      const t = `<title>${esc(r.tooltip || r.title)}</title>`;
      return url
        ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(r.title)}">${t}${s}</a>`
        : `<g>${t}${s}</g>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(scene.image.alt ?? scene.title)}">
<title>${esc(scene.title)}</title>
<image href="${dataUri(scene.image.mime, sceneImage(doc, scene))}" x="0" y="0" width="${w}" height="${h}"/>
<g fill="transparent" stroke="none">
${body}
</g>
</svg>
`;
}
