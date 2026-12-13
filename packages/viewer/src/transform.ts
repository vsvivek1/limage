/**
 * Pure zoom/pan math. A View maps image pixels to container CSS pixels:
 *   screenX = tx + imageX * scale,  screenY = ty + imageY * scale.
 */
export interface View {
  scale: number;
  tx: number;
  ty: number;
}

export interface Size {
  width: number;
  height: number;
}

export const MAX_ZOOM = 8;

/** Scale at which the whole image fits the container, centred. */
export function fitView(container: Size, image: Size): View {
  const scale = Math.min(container.width / image.width, container.height / image.height);
  return {
    scale,
    tx: (container.width - image.width * scale) / 2,
    ty: (container.height - image.height * scale) / 2,
  };
}

/** Keep the image covering the container where it can; centre it where it is smaller. */
export function clampView(v: View, container: Size, image: Size): View {
  const w = image.width * v.scale;
  const h = image.height * v.scale;
  const tx = w <= container.width ? (container.width - w) / 2 : Math.min(0, Math.max(container.width - w, v.tx));
  const ty = h <= container.height ? (container.height - h) / 2 : Math.min(0, Math.max(container.height - h, v.ty));
  return { scale: v.scale, tx, ty };
}

/** Zoom by `factor` keeping the container point (cx, cy) fixed. */
export function zoomAt(v: View, factor: number, cx: number, cy: number, container: Size, image: Size): View {
  const fit = fitView(container, image).scale;
  const scale = Math.min(fit * MAX_ZOOM, Math.max(fit, v.scale * factor));
  const k = scale / v.scale;
  return clampView({ scale, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k }, container, image);
}

export function pan(v: View, dx: number, dy: number, container: Size, image: Size): View {
  return clampView({ scale: v.scale, tx: v.tx + dx, ty: v.ty + dy }, container, image);
}

/** Container point → normalised image coordinates (may be outside 0..1). */
export function toNormalized(v: View, sx: number, sy: number, image: Size): { x: number; y: number } {
  return { x: (sx - v.tx) / v.scale / image.width, y: (sy - v.ty) / v.scale / image.height };
}

/** Zoom level relative to "fit" (1 = whole image visible). */
export function zoomLevel(v: View, container: Size, image: Size): number {
  return v.scale / fitView(container, image).scale;
}
