import { describe, expect, it } from "vitest";
import { clampView, fitView, MAX_ZOOM, pan, toNormalized, zoomAt, zoomLevel } from "../src/transform.js";

const C = { width: 800, height: 600 };
const I = { width: 1600, height: 800 };

describe("zoom and pan math", () => {
  it("fits and centres the image", () => {
    const v = fitView(C, I);
    expect(v.scale).toBe(0.5);
    expect(v.tx).toBe(0);
    expect(v.ty).toBe(100);
  });
  it("keeps the point under the cursor fixed while zooming", () => {
    const v0 = fitView(C, I);
    const before = toNormalized(v0, 200, 300, I);
    const v1 = zoomAt(v0, 2, 200, 300, C, I);
    const after = toNormalized(v1, 200, 300, I);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(zoomLevel(v1, C, I)).toBeCloseTo(2);
  });
  it("never zooms out past fit or in past the maximum", () => {
    const v0 = fitView(C, I);
    expect(zoomLevel(zoomAt(v0, 0.1, 0, 0, C, I), C, I)).toBe(1);
    expect(zoomLevel(zoomAt(v0, 1000, 0, 0, C, I), C, I)).toBe(MAX_ZOOM);
  });
  it("cannot pan the image away from the edges", () => {
    const v = zoomAt(fitView(C, I), 4, 400, 300, C, I);
    const far = pan(v, 10000, 10000, C, I);
    expect(far.tx).toBe(0);
    expect(far.ty).toBe(0);
    const unzoomed = clampView({ ...fitView(C, I), tx: 500 }, C, I);
    expect(unzoomed.tx).toBe(0);
  });
});
