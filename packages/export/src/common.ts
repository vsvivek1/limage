/**
 * Shared helpers for the exporters. Everything here is pure: no DOM, so it
 * runs in browsers, workers and Node.
 */
import { checkActionUrl, flattenPath, KNOWN_SHAPES, type LimgDocument, type Region, type ResolvedScene } from "@limg/core";

export class LimgExportError extends Error {
  override name = "LimgExportError";
}

export type Pt = [number, number];

const XML_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Escape text for HTML/XML text content and double- or single-quoted attributes. */
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => XML_ESC[c]!);

/** Base64 without Node's Buffer. */
export function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function dataUri(mime: string, bytes: Uint8Array): string {
  return `data:${mime};base64,${base64(bytes)}`;
}

export async function sha256Base64(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return base64(new Uint8Array(d));
}

/** Round to 2 decimals for compact output. */
export const r2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * The URL an exported link may point to, or null. Only http(s), mailto and
 * tel pass (SECURITY.md §4); the URL is re-serialised so it is ASCII
 * (Punycode hosts, percent-encoding).
 */
export function safeUrl(region: Region): string | null {
  const a = region.action as { type?: string; url?: unknown } | undefined;
  if (a?.type !== "openUrl" || typeof a.url !== "string") return null;
  if (checkActionUrl(a.url) !== null) return null;
  return new URL(a.url).href;
}

/** Target scene of a goToScene action, if that scene exists. */
export function targetScene(doc: LimgDocument, region: Region): string | null {
  const a = region.action as { type?: string; sceneId?: unknown } | undefined;
  if (a?.type !== "goToScene" || typeof a.sceneId !== "string") return null;
  return doc.scene(a.sceneId) ? a.sceneId : null;
}

/** A stable, HTML-id-safe anchor for a scene. */
export const sceneAnchor = (id: string): string => "scene-" + id.replace(/[^A-Za-z0-9_-]/g, "_");

/** Max deviation (px) when turning circles/ellipses into polygons. */
export const POLY_TOLERANCE_PX = 0.5;

function ellipsePoints(cx: number, cy: number, rx: number, ry: number): Pt[] {
  // Segment count so the chord error stays under POLY_TOLERANCE_PX.
  const r = Math.max(rx, ry, 1);
  const n = Math.min(256, Math.max(12, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - POLY_TOLERANCE_PX / r)))));
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return out;
}

/**
 * The region as closed polygons in image pixels. Curves are approximated;
 * holes (even-odd or nested subpaths) are returned as separate polygons, so
 * callers that cannot express holes must document that loss.
 */
export function regionPolygons(region: Region, w: number, h: number): Pt[][] {
  const c = region.coordinates as Record<string, any>;
  const shape = KNOWN_SHAPES.has(region.shape) ? region.shape : "unknown";
  switch (shape) {
    case "rectangle":
      return [rectPts(c.x * w, c.y * h, c.width * w, c.height * h)];
    case "circle":
      return [ellipsePoints(c.cx * w, c.cy * h, c.r * w, c.r * w)];
    case "ellipse":
      return [ellipsePoints(c.cx * w, c.cy * h, c.rx * w, c.ry * h)];
    case "polygon":
      return [(c.points as Pt[]).map(([x, y]) => [x * w, y * h] as Pt)];
    case "path":
      return flattenPath(c.commands, w, h, POLY_TOLERANCE_PX).filter((p) => p.length >= 3);
    default: {
      const b = region.bounds;
      return b ? [rectPts(b.x * w, b.y * h, b.width * w, b.height * h)] : [];
    }
  }
}

function rectPts(x: number, y: number, w: number, h: number): Pt[] {
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
}

/** Pixel bounding box of a region: [x0, y0, x1, y1]. */
export function pixelBox(region: Region, w: number, h: number): [number, number, number, number] | null {
  const polys = regionPolygons(region, w, h);
  if (polys.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return [Math.max(0, x0), Math.max(0, y0), Math.min(w, x1), Math.min(h, y1)];
}

export function sceneImage(doc: LimgDocument, scene: ResolvedScene): Uint8Array {
  return doc.entry(scene.image.path);
}

export function docTitle(doc: LimgDocument): string {
  return doc.manifest.metadata?.title ?? doc.scenes[0]?.title ?? "LIMG image";
}

/** A download name like "town-library-guide.pdf". */
export function exportFilename(doc: LimgDocument, ext: string, suffix = ""): string {
  const base = docTitle(doc).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "limg";
  return `${base}${suffix ? "-" + suffix : ""}.${ext}`;
}
