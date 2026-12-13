/**
 * PDF export: one page per scene, the image filling the page, and a link
 * annotation for every area with a link.
 *
 * - openUrl → URI action (http/https/mailto/tel only).
 * - goToScene → jump to that scene's page.
 * - The PDF has bookmarks (one per scene) when there are several scenes.
 * - Link annotations are rectangles. For non-rectangular areas we also
 *   write QuadPoints (horizontal bands that follow the shape). Some viewers
 *   honour QuadPoints; others click on the whole bounding box. This is a
 *   documented loss.
 * - No JavaScript, no forms, no embedded files.
 */
import { type LimgDocument, type ResolvedScene } from "@limg/core";
import { docTitle, LimgExportError, pixelBox, regionPolygons, safeUrl, sceneImage, targetScene, type Pt } from "./common.js";
import { nativePdfImage, jpegImage, type PdfImage } from "./pdf-image.js";

export interface PdfExportOptions {
  /**
   * Convert an image the PDF writer cannot embed directly (e.g. WebP) into
   * a baseline RGB JPEG. The web app passes a canvas-based function.
   */
  rasterize?: (bytes: Uint8Array, mime: string) => Promise<Uint8Array>;
  /** Pixels per inch used for page size. Default 96 (1 px = 0.75 pt). */
  dpi?: number;
  /** Bands used for QuadPoints of non-rectangular areas. Default 24. */
  quadBands?: number;
}

/** PDF pages may not exceed 14 400 units in either direction. */
const MAX_PAGE_PT = 14_400;

const num = (n: number) => (Math.round(n * 1000) / 1000).toString();

/** A PDF text string: literal for printable ASCII, else UTF-16BE hex. */
export function pdfString(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return "(" + s.replace(/[\\()]/g, (c) => "\\" + c) + ")";
  let hex = "FEFF";
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return "<" + hex + ">";
}

/** Horizontal spans of polygons along y (even-odd pairing), in pixels. */
function spansAt(polys: Pt[][], y: number): [number, number][] {
  const xs: number[] = [];
  for (const p of polys) {
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xi, yi] = p[i]!, [xj, yj] = p[j]!;
      if ((yi > y) !== (yj > y)) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
    }
  }
  xs.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i]!, xs[i + 1]!]);
  return out;
}

/** QuadPoints approximating the polygons, in pixel coordinates (y down). */
export function quadBands(polys: Pt[][], box: [number, number, number, number], bands: number): [number, number, number, number][] {
  const [, y0, , y1] = box;
  const out: [number, number, number, number][] = [];
  const h = (y1 - y0) / bands;
  for (let i = 0; i < bands; i++) {
    const top = y0 + i * h, bottom = top + h;
    // Widest of the spans at the band's top, middle and bottom, so the band covers the shape.
    const samples = [top + h * 0.01, top + h / 2, bottom - h * 0.01].map((y) => spansAt(polys, y));
    const base = samples[1]!.length ? samples[1]! : samples.find((s) => s.length) ?? [];
    for (const [a, b] of base) {
      let lo = a, hi = b;
      for (const s of samples) for (const [c, d] of s) if (d >= a && c <= b) { lo = Math.min(lo, c); hi = Math.max(hi, d); }
      out.push([lo, top, hi, bottom]);
    }
  }
  return out;
}

class PdfBuilder {
  private parts: Uint8Array[] = [];
  private size = 0;
  private offsets: number[] = [];
  private enc = new TextEncoder();
  next = 1;

  alloc(): number {
    return this.next++;
  }
  private push(b: Uint8Array | string) {
    const u = typeof b === "string" ? this.enc.encode(b) : b;
    this.parts.push(u);
    this.size += u.length;
  }
  header() {
    this.push("%PDF-1.7\n");
    this.push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // binary-file marker comment
  }
  obj(id: number, body: string) {
    this.offsets[id] = this.size;
    this.push(`${id} 0 obj\n${body}\nendobj\n`);
  }
  stream(id: number, dict: string, data: Uint8Array) {
    this.offsets[id] = this.size;
    this.push(`${id} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`);
    this.push(data);
    this.push("\nendstream\nendobj\n");
  }
  finish(root: number, info: number): Uint8Array {
    const xref = this.size;
    let t = `xref\n0 ${this.next}\n0000000000 65535 f \n`;
    for (let i = 1; i < this.next; i++) {
      const o = this.offsets[i];
      if (o === undefined) throw new Error(`object ${i} not written`);
      t += String(o).padStart(10, "0") + " 00000 n \n";
    }
    t += `trailer\n<< /Size ${this.next} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    this.push(t);
    const out = new Uint8Array(this.size);
    let p = 0;
    for (const part of this.parts) { out.set(part, p); p += part.length; }
    return out;
  }
}

async function imageFor(scene: ResolvedScene, doc: LimgDocument, opts: PdfExportOptions): Promise<PdfImage> {
  const bytes = sceneImage(doc, scene);
  let img = nativePdfImage(bytes, scene.image.mime);
  if (!img) {
    if (!opts.rasterize) throw new LimgExportError(`${scene.image.path}: ${scene.image.mime} needs conversion; pass a rasterize function`);
    img = jpegImage(await opts.rasterize(bytes, scene.image.mime));
    if (!img) throw new LimgExportError(`${scene.image.path}: rasterize did not return an RGB JPEG`);
  }
  return img;
}

export async function toPdf(doc: LimgDocument, options: PdfExportOptions = {}): Promise<Uint8Array> {
  const pdf = new PdfBuilder();
  const dpi = options.dpi ?? 96;
  const bands = options.quadBands ?? 24;
  const catalog = pdf.alloc(), pages = pdf.alloc(), info = pdf.alloc();
  const outlines = doc.scenes.length > 1 ? pdf.alloc() : 0;
  const pageIds = new Map(doc.scenes.map((s) => [s.id, pdf.alloc()] as const));
  pdf.header();

  const kids: string[] = [];
  const outlineItems: { id: number; title: string; page: number }[] = [];
  for (const scene of doc.scenes) {
    const pageId = pageIds.get(scene.id)!;
    kids.push(`${pageId} 0 R`);
    const { width: w, height: h } = scene.image;
    let s = 72 / dpi;
    s = Math.min(s, MAX_PAGE_PT / w, MAX_PAGE_PT / h);
    const W = w * s, H = h * s;
    const X = (x: number) => num(x * s), Y = (y: number) => num(H - y * s);

    const img = await imageFor(scene, doc, options);
    const imgId = pdf.alloc();
    let smaskRef = "";
    if (img.smask) {
      const sm = pdf.alloc();
      pdf.stream(sm, img.smask.dict, img.smask.data);
      smaskRef = ` /SMask ${sm} 0 R`;
    }
    pdf.stream(imgId, img.dict + smaskRef, img.data);
    const contentId = pdf.alloc();
    pdf.stream(contentId, "", new TextEncoder().encode(`q ${num(W)} 0 0 ${num(H)} 0 0 cm /Im0 Do Q\n`));

    const annots: number[] = [];
    for (const r of scene.regions) {
      const url = safeUrl(r);
      const to = targetScene(doc, r);
      if (!url && !to) continue;
      const box = pixelBox(r, w, h);
      if (!box || box[2] <= box[0] || box[3] <= box[1]) continue;
      const [x0, y0, x1, y1] = box;
      let quads = "";
      if (r.shape !== "rectangle") {
        const q = quadBands(regionPolygons(r, w, h), box, bands)
          .map(([a, t, b, btm]) => [X(a), Y(t), X(b), Y(t), X(a), Y(btm), X(b), Y(btm)].join(" "));
        if (q.length) quads = ` /QuadPoints [${q.join(" ")}]`;
      }
      const act = url
        ? `/A << /S /URI /URI ${pdfString(url)} >>`
        : `/Dest [${pageIds.get(to!)} 0 R /Fit]`;
      const id = pdf.alloc();
      pdf.obj(id, `<< /Type /Annot /Subtype /Link /Rect [${X(x0)} ${Y(y1)} ${X(x1)} ${Y(y0)}]${quads} /Border [0 0 0] /F 4 /Contents ${pdfString(r.tooltip || r.title)} /NM ${pdfString(r.id)} ${act} >>`);
      annots.push(id);
    }
    pdf.obj(pageId, `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${num(W)} ${num(H)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R${
      annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(" ")}]` : ""
    } >>`);
    if (outlines) outlineItems.push({ id: pdf.alloc(), title: scene.title, page: pageId });
  }

  pdf.obj(pages, `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`);
  if (outlines) {
    outlineItems.forEach((o, i) => {
      const prev = i > 0 ? ` /Prev ${outlineItems[i - 1]!.id} 0 R` : "";
      const next = i < outlineItems.length - 1 ? ` /Next ${outlineItems[i + 1]!.id} 0 R` : "";
      pdf.obj(o.id, `<< /Title ${pdfString(o.title)} /Parent ${outlines} 0 R${prev}${next} /Dest [${o.page} 0 R /Fit] >>`);
    });
    pdf.obj(outlines, `<< /Type /Outlines /First ${outlineItems[0]!.id} 0 R /Last ${outlineItems.at(-1)!.id} 0 R /Count ${outlineItems.length} >>`);
  }
  const lang = doc.manifest.lang ? ` /Lang ${pdfString(doc.manifest.lang)}` : "";
  pdf.obj(catalog, `<< /Type /Catalog /Pages ${pages} 0 R${outlines ? ` /Outlines ${outlines} 0 R /PageMode /UseOutlines` : ""}${lang} /ViewerPreferences << /DisplayDocTitle true >> >>`);
  const m = doc.manifest.metadata ?? {};
  pdf.obj(info, `<< /Title ${pdfString(docTitle(doc))}${m.author?.name ? ` /Author ${pdfString(m.author.name)}` : ""}${m.description ? ` /Subject ${pdfString(m.description)}` : ""} /Producer (LIMG export 0.1) >>`);
  return pdf.finish(catalog, info);
}
