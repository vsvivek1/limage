/**
 * Geometry and hit testing (SPECIFICATION.md §6–§7).
 *
 * All tests run in the pixel space of the scene's stored image, so circles
 * are round and results match across implementations.
 */
import type { FillRule, PathCommand, Rect, Region } from "./model.js";

export const KNOWN_SHAPES = new Set(["rectangle", "circle", "ellipse", "polygon", "path"]);

/** Max deviation (pixels) when flattening curves for hit testing. */
export const FLATTEN_TOLERANCE_PX = 0.25;

type Pt = [number, number];

/** Flattens a path into closed polygons, in pixel space. */
export function flattenPath(commands: PathCommand[], width: number, height: number, tol = FLATTEN_TOLERANCE_PX): Pt[][] {
  const polys: Pt[][] = [];
  let cur: Pt[] = [];
  let pos: Pt = [0, 0];
  const P = (x: number, y: number): Pt => [x * width, y * height];
  const push = () => {
    if (cur.length >= 2) polys.push(cur);
    cur = [];
  };
  for (const c of commands) {
    switch (c[0]) {
      case "M":
        push();
        pos = P(c[1], c[2]);
        cur.push(pos);
        break;
      case "L":
        pos = P(c[1], c[2]);
        cur.push(pos);
        break;
      case "Q": {
        const p0 = pos, p1 = P(c[1], c[2]), p2 = P(c[3], c[4]);
        // Max deviation of a quadratic: |p0 - 2p1 + p2| / 4 per subdivision^2.
        const d = Math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]);
        const n = Math.max(1, Math.ceil(Math.sqrt(d / (4 * tol))));
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          cur.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
        }
        pos = p2;
        break;
      }
      case "C": {
        const p0 = pos, p1 = P(c[1], c[2]), p2 = P(c[3], c[4]), p3 = P(c[5], c[6]);
        const dd = Math.max(
          Math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]),
          Math.hypot(p1[0] - 2 * p2[0] + p3[0], p1[1] - 2 * p2[1] + p3[1]),
        );
        // Standard bound: n >= sqrt(3 * dd / (4 * tol)).
        const n = Math.max(1, Math.ceil(Math.sqrt((3 * dd) / (4 * tol))));
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          const a = u * u * u, b = 3 * u * u * t, cc = 3 * u * t * t, e = t * t * t;
          cur.push([a * p0[0] + b * p1[0] + cc * p2[0] + e * p3[0], a * p0[1] + b * p1[1] + cc * p2[1] + e * p3[1]]);
        }
        pos = p3;
        break;
      }
      case "Z":
        push();
        break;
    }
  }
  push();
  return polys;
}

/** Winding number / crossing test over several closed polygons. */
export function pointInPolygons(polys: Pt[][], px: number, py: number, rule: FillRule = "nonzero"): boolean {
  let winding = 0;
  let crossings = 0;
  for (const poly of polys) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i]!;
      const [xj, yj] = poly[j]!;
      if ((yj <= py) !== (yi <= py)) {
        const x = xj + ((py - yj) * (xi - xj)) / (yi - yj);
        if (px < x) {
          crossings++;
          winding += yi > yj ? 1 : -1;
        }
      }
    }
  }
  return rule === "evenodd" ? crossings % 2 === 1 : winding !== 0;
}

/** Normalised axis-aligned extent of a known shape, or null for unknown shapes. */
export function shapeExtent(region: Region, width: number, height: number): Rect | null {
  const c = region.coordinates as Record<string, any>;
  switch (region.shape) {
    case "rectangle":
      return { x: c.x, y: c.y, width: c.width, height: c.height };
    case "circle": {
      const ry = (c.r * width) / height;
      return { x: c.cx - c.r, y: c.cy - ry, width: 2 * c.r, height: 2 * ry };
    }
    case "ellipse":
      return { x: c.cx - c.rx, y: c.cy - c.ry, width: 2 * c.rx, height: 2 * c.ry };
    case "polygon":
    case "path": {
      const pts: Pt[] =
        region.shape === "polygon"
          ? (c.points as Pt[])
          : flattenPath(c.commands, width, height).flat().map(([x, y]) => [x / width, y / height] as Pt);
      if (pts.length === 0) return null;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of pts) {
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
      return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    }
    default:
      return null;
  }
}

/**
 * Does the region contain the normalised point (nx, ny)?
 * `width`/`height` are the pixel dimensions of the region's scene image.
 */
export function regionContains(region: Region, nx: number, ny: number, width: number, height: number): boolean {
  const px = nx * width, py = ny * height;
  const c = region.coordinates as Record<string, any>;
  const inRect = (r: Rect) =>
    px >= r.x * width && px <= (r.x + r.width) * width && py >= r.y * height && py <= (r.y + r.height) * height;
  switch (region.shape) {
    case "rectangle":
      return inRect(c as Rect);
    case "circle": {
      const dx = px - c.cx * width, dy = py - c.cy * height, r = c.r * width;
      return dx * dx + dy * dy <= r * r;
    }
    case "ellipse": {
      const dx = (px - c.cx * width) / (c.rx * width), dy = (py - c.cy * height) / (c.ry * height);
      return dx * dx + dy * dy <= 1;
    }
    case "polygon": {
      const poly = (c.points as Pt[]).map(([x, y]) => [x * width, y * height] as Pt);
      return pointInPolygons([poly], px, py, c.fillRule ?? "nonzero");
    }
    case "path":
      return pointInPolygons(flattenPath(c.commands, width, height), px, py, c.fillRule ?? "nonzero");
    default:
      return region.bounds ? inRect(region.bounds) : false;
  }
}

/** Topmost region (last in array order) containing the point, or null. */
export function hitTest(regions: Region[], nx: number, ny: number, width: number, height: number): Region | null {
  for (let i = regions.length - 1; i >= 0; i--) {
    const r = regions[i]!;
    if (r.bounds && r.shape !== "rectangle" && KNOWN_SHAPES.has(r.shape)) {
      // Cheap reject using the (validated) bounds of non-rectangle shapes.
      const b = r.bounds;
      if (nx < b.x - 1e-9 || nx > b.x + b.width + 1e-9 || ny < b.y - 1e-9 || ny > b.y + b.height + 1e-9) continue;
    }
    if (regionContains(r, nx, ny, width, height)) return r;
  }
  return null;
}
