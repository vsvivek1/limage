import { describe, expect, it } from "vitest";
import { hitTest, regionContains, shapeExtent, type Region } from "../src/index.js";

const W = 400, H = 200; // non-square on purpose

const rect: Region = { id: "r", title: "r", shape: "rectangle", coordinates: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } };
const circle: Region = { id: "c", title: "c", shape: "circle", coordinates: { cx: 0.5, cy: 0.5, r: 0.1 }, bounds: { x: 0.4, y: 0.3, width: 0.2, height: 0.4 } };

describe("hit testing (golden points)", () => {
  it("rectangle edges are inclusive", () => {
    expect(regionContains(rect, 0.1, 0.1, W, H)).toBe(true);
    expect(regionContains(rect, 0.3, 0.3, W, H)).toBe(true);
    expect(regionContains(rect, 0.31, 0.2, W, H)).toBe(false);
  });

  it("circle radius is a fraction of width, so it is round in pixels", () => {
    // r = 0.1 * 400 = 40 px. Centre (200,100). Point 35 px below the centre: y = 135 px = 0.675.
    expect(regionContains(circle, 0.5, 0.675, W, H)).toBe(true);
    // 45 px below the centre: outside.
    expect(regionContains(circle, 0.5, 0.725, W, H)).toBe(false);
    const e = shapeExtent(circle, W, H)!;
    expect(e.height).toBeCloseTo(0.4);
  });

  it("ellipse", () => {
    const el: Region = { id: "e", title: "e", shape: "ellipse", coordinates: { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1 }, bounds: { x: 0.3, y: 0.4, width: 0.4, height: 0.2 } };
    expect(regionContains(el, 0.69, 0.5, W, H)).toBe(true);
    expect(regionContains(el, 0.5, 0.61, W, H)).toBe(false);
    expect(regionContains(el, 0.65, 0.58, W, H)).toBe(false);
  });

  it("polygon fill rules differ for a self-overlapping shape", () => {
    // Pentagram: centre is covered twice by winding (nonzero = in, evenodd = out).
    const star: [number, number][] = [[0.5, 0.05], [0.7, 0.95], [0.1, 0.35], [0.9, 0.35], [0.3, 0.95]];
    const base = { id: "s", title: "s", shape: "polygon" as const, bounds: { x: 0.1, y: 0.05, width: 0.8, height: 0.9 } };
    const nz: Region = { ...base, coordinates: { points: star } };
    const eo: Region = { ...base, coordinates: { points: star, fillRule: "evenodd" } };
    expect(regionContains(nz, 0.5, 0.5, W, H)).toBe(true);
    expect(regionContains(eo, 0.5, 0.5, W, H)).toBe(false);
    expect(regionContains(nz, 0.5, 0.15, W, H)).toBe(true); // a tip
    expect(regionContains(nz, 0.05, 0.9, W, H)).toBe(false);
  });

  it("path with curves", () => {
    const p: Region = {
      id: "p", title: "p", shape: "path",
      coordinates: { commands: [["M", 0.1, 0.5], ["C", 0.1, 0.0, 0.9, 0.0, 0.9, 0.5], ["L", 0.1, 0.5], ["Z"]] },
      bounds: { x: 0.1, y: 0.125, width: 0.8, height: 0.375 },
    };
    expect(regionContains(p, 0.5, 0.3, W, H)).toBe(true); // under the arch
    expect(regionContains(p, 0.5, 0.1, W, H)).toBe(false); // above the curve's peak (y = 0.125)
    expect(regionContains(p, 0.5, 0.6, W, H)).toBe(false); // below the base line
    const e = shapeExtent(p, W, H)!;
    expect(e.y).toBeCloseTo(0.125, 3);
  });

  it("topmost (last) region wins; unknown shapes use bounds", () => {
    const top: Region = { id: "top", title: "t", shape: "rectangle", coordinates: { x: 0.15, y: 0.15, width: 0.05, height: 0.05 } };
    expect(hitTest([rect, top], 0.17, 0.17, W, H)?.id).toBe("top");
    expect(hitTest([top, rect], 0.17, 0.17, W, H)?.id).toBe("r");
    const star: Region = { id: "x", title: "x", shape: "com.example.star", coordinates: {}, bounds: { x: 0.6, y: 0.6, width: 0.1, height: 0.1 } };
    expect(hitTest([star], 0.65, 0.65, W, H)?.id).toBe("x");
    expect(hitTest([star, rect], 0.9, 0.9, W, H)).toBeNull();
  });
});
