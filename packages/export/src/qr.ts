/**
 * QR-code image export: the scene image with numbered badges on each linked
 * area, and below it a panel of numbered QR codes, one per link. The result
 * is a plain PNG/JPG, so it works when printed or sent through apps that
 * strip everything else.
 *
 * Layout and QR matrices are pure functions; `drawQrSheet` paints a plan on
 * any 2D canvas context (browser canvas or OffscreenCanvas).
 */
import { encode } from "uqr";
import { type LimgDocument } from "@limg/core";
import { pixelBox, safeUrl } from "./common.js";

export interface QrLink {
  n: number;
  regionId: string;
  title: string;
  url: string;
  /** Badge centre, image pixels. */
  cx: number;
  cy: number;
}

/** Links on a scene that can become QR codes (web, e-mail, phone). */
export function qrLinks(doc: LimgDocument, sceneId = "main", regionIds?: string[]): QrLink[] {
  const scene = doc.scene(sceneId);
  if (!scene) throw new Error(`no scene ${sceneId}`);
  const want = regionIds ? new Set(regionIds) : null;
  const out: QrLink[] = [];
  for (const r of scene.regions) {
    if (want && !want.has(r.id)) continue;
    const url = safeUrl(r);
    const box = pixelBox(r, scene.image.width, scene.image.height);
    if (!url || !box) continue;
    out.push({ n: out.length + 1, regionId: r.id, title: r.title, url, cx: (box[0] + box[2]) / 2, cy: (box[1] + box[3]) / 2 });
  }
  return out;
}

export interface QrMatrix {
  size: number;
  /** true = dark module; no quiet zone included. */
  data: boolean[][];
}

/** QR matrix with error correction M (15%). */
export function qrMatrix(text: string): QrMatrix {
  const q = encode(text, { ecc: "M", border: 0 });
  return { size: q.size, data: q.data };
}

/** RGBA pixels of a QR code with a 4-module quiet zone. */
export function qrRgba(m: QrMatrix, scale: number): { width: number; height: number; data: Uint8ClampedArray } {
  const quiet = 4, n = m.size + 2 * quiet, side = n * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) {
    if (!m.data[y]![x]) continue;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const i = (((y + quiet) * scale + dy) * side + (x + quiet) * scale + dx) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
  }
  return { width: side, height: side, data };
}

export interface QrSheetPlan {
  width: number;
  height: number;
  image: { x: number; y: number; width: number; height: number; scale: number };
  badges: { n: number; x: number; y: number; r: number }[];
  codes: { n: number; x: number; y: number; labelX: number; labelY: number; moduleSize: number; side: number; matrix: QrMatrix; title: string; url: string }[];
  title: string;
}

export interface QrSheetOptions {
  /** Max output width in px (image is scaled down to fit). Default 1600. */
  maxWidth?: number;
  /** Target QR size in px (rounded to whole modules). Default 200. */
  codeSize?: number;
}

export function planQrSheet(doc: LimgDocument, sceneId = "main", links = qrLinks(doc, sceneId), opts: QrSheetOptions = {}): QrSheetPlan {
  const scene = doc.scene(sceneId)!;
  const maxW = opts.maxWidth ?? 1600, target = opts.codeSize ?? 200;
  const pad = 24, cellW = target + 2 * pad, labelH = 64;
  const scale = Math.min(1, maxW / scene.image.width);
  const iw = Math.round(scene.image.width * scale), ih = Math.round(scene.image.height * scale);
  const width = Math.max(iw, Math.min(maxW, pad + cellW * Math.max(1, Math.min(links.length, 3))));
  const cols = Math.max(1, Math.floor((width - pad) / cellW));
  const codes = links.map((l, i) => {
    const matrix = qrMatrix(l.url);
    const moduleSize = Math.max(2, Math.floor(target / (matrix.size + 8)));
    const side = (matrix.size + 8) * moduleSize;
    const col = i % cols, row = Math.floor(i / cols);
    const cellX = pad + col * cellW, cellY = ih + pad + row * (target + labelH + pad);
    const inset = Math.max(0, Math.floor((target - side) / 2));
    return { n: l.n, x: cellX + inset, y: cellY + inset, labelX: cellX, labelY: cellY + target + 8, moduleSize, side, matrix, title: l.title, url: l.url };
  });
  const rows = Math.ceil(links.length / cols);
  const height = ih + (rows ? pad + rows * (target + labelH + pad) : 0);
  const r = Math.max(12, Math.round(Math.min(iw, ih) * 0.025));
  return {
    width, height, title: scene.title,
    image: { x: Math.round((width - iw) / 2), y: 0, width: iw, height: ih, scale },
    badges: links.map((l) => ({ n: l.n, x: Math.round((width - iw) / 2 + l.cx * scale), y: Math.round(l.cy * scale), r })),
    codes,
  };
}

/** The subset of CanvasRenderingContext2D the renderer uses. */
export interface Ctx2D {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  fill(): void;
  stroke(): void;
  fillText(t: string, x: number, y: number, maxWidth?: number): void;
  drawImage(img: any, x: number, y: number, w: number, h: number): void;
}

const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Paint a plan; `image` is a decoded scene image (ImageBitmap/HTMLImageElement). */
export function drawQrSheet(ctx: Ctx2D, plan: QrSheetPlan, image: unknown): void {
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, plan.width, plan.height);
  ctx.drawImage(image, plan.image.x, plan.image.y, plan.image.width, plan.image.height);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const b of plan.badges) {
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fillStyle = "#1d4ed8";
    ctx.fill();
    ctx.lineWidth = Math.max(2, b.r / 6);
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${Math.round(b.r * 1.1)}px system-ui, sans-serif`;
    ctx.fillText(String(b.n), b.x, b.y + 1);
  }
  for (const c of plan.codes) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(c.x, c.y, c.side, c.side);
    ctx.fillStyle = "#000000";
    const q = c.moduleSize, off = 4 * q;
    c.matrix.data.forEach((row, y) => row.forEach((on, x) => { if (on) ctx.fillRect(c.x + off + x * q, c.y + off + y * q, q, q); }));
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "#111827";
    ctx.font = "bold 16px system-ui, sans-serif";
    ctx.fillText(short(`${c.n}. ${c.title}`, 28), c.labelX, c.labelY, 230);
    ctx.fillStyle = "#4b5563";
    ctx.font = "13px system-ui, sans-serif";
    ctx.fillText(short(c.url.replace(/^https?:\/\//, "").replace(/^mailto:|^tel:/, ""), 34), c.labelX, c.labelY + 22, 230);
  }
}
