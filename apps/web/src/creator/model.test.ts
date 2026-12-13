import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readLimg, writeLimg } from "@limg/core";
import { EditorModel, freeformCommands, sanitizeEntryName, simplify, withBounds } from "./model.js";

const JPG = new Uint8Array(readFileSync(resolve(__dirname, "../../../../conformance/fixtures/photo.jpg")));
const photo = { name: "Photo One.jpg", bytes: JPG, width: 800, height: 600, ext: "jpg" };

function fresh() {
  const m = new EditorModel();
  m.reset(photo);
  return m;
}

describe("EditorModel", () => {
  it("starts a document from an image", () => {
    const m = fresh();
    expect(m.title).toBe("Photo One");
    expect(m.scene.imagePath).toBe("image/photo-one.jpg");
    expect(m.canUndo).toBe(false);
  });

  it("undo and redo restore regions and the selection", () => {
    const m = fresh();
    const r = m.addRegion({ shape: "rectangle", coordinates: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } });
    m.duplicate();
    const copyId = m.selectedId;
    expect(m.scene.regions).toHaveLength(2);
    m.undo();
    expect(m.scene.regions).toHaveLength(1);
    expect(m.selectedId).toBe(r.id);
    m.redo();
    expect(m.scene.regions).toHaveLength(2);
    expect(m.selectedId).toBe(copyId);
  });

  it("keeps moved regions inside the image", () => {
    const m = fresh();
    const r = m.addRegion({ shape: "rectangle", coordinates: { x: 0.8, y: 0.8, width: 0.1, height: 0.1 } });
    m.moveRegion(r.id, 0.5, 0.5);
    expect(m.scene.regions[0]!.coordinates).toEqual({ x: 0.9, y: 0.9, width: 0.1, height: 0.1 });
  });

  it("keeps circles round when resized", () => {
    const m = fresh();
    const r = m.addRegion({ shape: "circle", coordinates: { cx: 0.5, cy: 0.5, r: 0.1 } });
    m.resizeRegion(r.id, { x: 0.2, y: 0.2, width: 0.4, height: 0.1 });
    const c = m.scene.regions[0]!.coordinates as { r: number };
    // height 0.1 of 600px = 60px is the limit, so diameter 60px => r = 30/800
    expect(c.r).toBeCloseTo(30 / 800, 5);
  });

  it("reports problems that block saving", () => {
    const m = fresh();
    const r = m.addRegion({ shape: "rectangle", coordinates: { x: 0, y: 0, width: 0.1, height: 0.1 } });
    expect(m.regionProblems(m.selected!)).toEqual(["Enter a link (https://, mailto: or tel:)."]);
    m.updateRegion(r.id, { action: { type: "openUrl", url: "javascript:alert(1)" } } as never);
    expect(m.regionProblems(m.selected!)[0]).toMatch(/^Link:/);
    m.updateRegion(r.id, { action: { type: "openUrl", url: "https://example.org/" } } as never);
    expect(m.regionProblems(m.selected!)).toEqual([]);
  });

  it("saves a file that the strict reader accepts, scenes included", async () => {
    const m = fresh();
    m.addRegion({ shape: "rectangle", coordinates: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } });
    m.updateRegion(m.selectedId!, { action: { type: "openUrl", url: "https://example.org/" } } as never);
    m.addRegion({ shape: "ellipse", coordinates: { cx: 0.5, cy: 0.5, rx: 0.1, ry: 0.2 } });
    const sceneId = m.addScene({ ...photo, name: "Photo One.jpg" });
    m.selectScene("main");
    m.updateRegion(m.selectedId ?? m.scene.regions[1]!.id, { action: { type: "goToScene", sceneId } } as never);
    const { manifest, files } = m.toDraft();
    const bytes = await writeLimg({ manifest, files });
    const res = await readLimg(bytes);
    expect(res.errors).toEqual([]);
    expect(res.document!.scenes).toHaveLength(2);
    // The second scene's image got its own, non-clashing name.
    expect(Object.keys(files).sort()).toEqual(["image/photo-one.jpg", "image/scenes/photo-one.jpg"]);

    const again = new EditorModel();
    again.load(res.document!);
    expect(again.scenes.map((s) => s.regions.length)).toEqual([2, 0]);
  });

  it("removing a scene is undoable", () => {
    const m = fresh();
    const id = m.addScene(photo);
    m.removeScene(id);
    expect(m.scenes).toHaveLength(1);
    m.undo();
    expect(m.scenes.map((s) => s.id)).toContain(id);
  });
});

describe("helpers", () => {
  it("sanitizes entry names", () => {
    expect(sanitizeEntryName("../Évil Name!!.PNG")).toBe("vil-name-");
    expect(sanitizeEntryName("...")).toBe("image");
  });

  it("simplifies a straight stroke to its ends", () => {
    const pts: [number, number][] = Array.from({ length: 50 }, (_, i) => [i, i * 2]);
    expect(simplify(pts, 0.5)).toEqual([[0, 0], [49, 98]]);
  });

  it("turns a freehand stroke into a closed path", () => {
    const cmds = freeformCommands([[0.1, 0.1], [0.5, 0.1], [0.5, 0.5], [0.1, 0.5]], 800, 600);
    expect(cmds[0]![0]).toBe("M");
    expect(cmds.at(-1)).toEqual(["Z"]);
  });

  it("gives curved paths bounds from the exact curve, which the Python validator accepts", async () => {
    const { execFileSync } = await import("node:child_process");
    const { writeFileSync, mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const m = fresh();
    m.addRegion({ shape: "path", coordinates: { commands: [["M", 0.6, 0.6], ["Q", 0.7, 0.5, 0.8, 0.6], ["C", 0.85, 0.7, 0.75, 0.9, 0.7, 0.8], ["Z"]] } } as never);
    m.updateRegion(m.selectedId!, { action: { type: "none" } } as never);
    const b = m.toDraft().manifest.regions[0]!.bounds!;
    expect(b.y).toBeLessThanOrEqual(0.55);
    const out = resolve(mkdtempSync(resolve(tmpdir(), "limg-")), "c.limg");
    const { manifest, files } = m.toDraft();
    writeFileSync(out, await writeLimg({ manifest, files }));
    expect(execFileSync("python3", ["-I", resolve(__dirname, "../../../../tools/limg_validate.py"), out], { encoding: "utf8" })).toContain(": valid");
  });

  it("gives non-rectangles bounds that contain the shape", () => {
    const r = withBounds({ id: "a", title: "a", shape: "circle", coordinates: { cx: 0.5, cy: 0.5, r: 0.1 } } as never, 800, 600);
    const b = r.bounds!;
    expect(b.x).toBeLessThanOrEqual(0.4);
    expect(b.x + b.width).toBeGreaterThanOrEqual(0.6);
    // r is a fraction of width: 80px => 80/600 of height
    expect(b.y).toBeLessThanOrEqual(0.5 - 80 / 600);
  });
});
