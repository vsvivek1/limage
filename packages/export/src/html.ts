/**
 * Single-file HTML export: one offline page, no JavaScript, strict CSP.
 *
 * Each scene is a <section>; areas are SVG <a> links laid over the image.
 * goToScene becomes an in-page link (#scene-id) and CSS :target shows that
 * scene. Below each image a plain list repeats every link with its full
 * address, so readers can see where a link goes before using it (there is
 * no confirmation dialog without JavaScript) and screen-reader users get a
 * simple list.
 */
import { type LimgDocument, type ResolvedScene } from "@limg/core";
import { shapeSvg } from "./svg.js";
import { dataUri, docTitle, esc, safeUrl, sceneAnchor, sceneImage, sha256Base64, targetScene } from "./common.js";

const CSS = `*{box-sizing:border-box}
body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1f2937;background:#f9fafb}
.limg{max-width:1100px;margin:0 auto;padding:16px}
h1{font-size:1.4rem;margin:.2em 0}h2{font-size:1.15rem;margin:.6em 0 .3em}
.scene{display:none}.scene:target,#scene-main{display:block}
.limg:has(.scene:target) #scene-main:not(:target){display:none}
.crumbs a{color:#1d4ed8}
.frame{position:relative;border-radius:8px;overflow:hidden;background:#e5e7eb}
.frame img{display:block;width:100%;height:auto}
.frame svg{position:absolute;inset:0;width:100%;height:100%}
.frame svg .area>*{fill:transparent;stroke:transparent}
.frame svg a.area:hover>*,.frame svg a.area:focus>*{fill:rgba(37,99,235,.2);stroke:#1d4ed8;stroke-width:2px;vector-effect:non-scaling-stroke}
.frame svg a.area:focus{outline:none}
.links{padding-left:1.4em}.links li{margin:.3em 0}
.url{color:#4b5563;word-break:break-all;font-size:.9em}
.warn{color:#b45309}
footer{margin-top:2em;color:#6b7280;font-size:.85em}
@media (prefers-color-scheme:dark){body{background:#111827;color:#e5e7eb}.crumbs a,.links a{color:#93c5fd}.url{color:#9ca3af}.frame{background:#1f2937}}`;

export interface HtmlExportOptions {
  /** Page language; defaults to the manifest's `lang` or "en". */
  lang?: string;
}

function sceneHtml(doc: LimgDocument, scene: ResolvedScene, multi: boolean): string {
  const { width: w, height: h } = scene.image;
  const areas: string[] = [];
  const items: string[] = [];
  // SVG paints later elements on top, which matches LIMG's "last region wins".
  for (const r of scene.regions) {
    const shape = shapeSvg(r, w, h);
    if (!shape) continue;
    const label = r.tooltip || r.title;
    const url = safeUrl(r);
    const to = targetScene(doc, r);
    const desc = r.description ? ` — ${esc(r.description)}` : "";
    if (url) {
      const insecure = url.startsWith("http:") ? ` <span class="warn">(not secure: http)</span>` : "";
      areas.push(`<a class="area" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(r.title)}"><title>${esc(label)}\n${esc(url)}</title>${shape}</a>`);
      items.push(`<li><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a>${desc}<br><span class="url">${esc(url)}</span>${insecure}</li>`);
    } else if (to) {
      const t = doc.scene(to)!;
      areas.push(`<a class="area" href="#${sceneAnchor(to)}" aria-label="${esc(r.title)}"><title>${esc(label)}</title>${shape}</a>`);
      items.push(`<li><a href="#${sceneAnchor(to)}">${esc(r.title)}</a>${desc} <span class="url">(opens “${esc(t.title)}”)</span></li>`);
    } else {
      areas.push(`<g class="area"><title>${esc(label)}</title>${shape}</g>`);
      items.push(`<li>${esc(r.title)}${desc}</li>`);
    }
  }
  const img = sceneImage(doc, scene);
  const alt = scene.image.alt ?? scene.title;
  const crumbs = scene.id !== "main" ? `<nav class="crumbs"><a href="#scene-main">← Back to start</a></nav>` : "";
  const heading = (multi || scene.id !== "main") && scene.title !== docTitle(doc) ? `<h2>${esc(scene.title)}</h2>` : "";
  const about = scene.description ? `<p>${esc(scene.description)}</p>` : "";
  return `<section class="scene" id="${sceneAnchor(scene.id)}">${crumbs}${heading}${about}
<div class="frame"><img src="${dataUri(scene.image.mime, img)}" width="${w}" height="${h}" alt="${esc(alt)}">
<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${areas.join("")}</svg></div>
${items.length ? `<ol class="links">${items.join("\n")}</ol>` : ""}</section>`;
}

/** Export the whole document (all scenes) as one self-contained HTML page. */
export async function toHtml(doc: LimgDocument, options: HtmlExportOptions = {}): Promise<string> {
  const title = docTitle(doc);
  const lang = options.lang ?? doc.manifest.lang ?? "en";
  const multi = doc.scenes.length > 1;
  const desc = doc.manifest.metadata?.description;
  const csp = `default-src 'none'; img-src data:; style-src 'sha256-${await sha256Base64(CSS)}'; base-uri 'none'; form-action 'none'`;
  return `<!DOCTYPE html>
<html lang="${esc(lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="LIMG export 0.1">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main class="limg">
<h1>${esc(title)}</h1>${desc ? `<p>${esc(desc)}</p>` : ""}
${doc.scenes.map((s) => sceneHtml(doc, s, multi)).join("\n")}
<footer>Exported from a LIMG (.limg) file. Links open only when you click them; the full address of each link is listed under the picture.</footer>
</main>
</body>
</html>
`;
}
