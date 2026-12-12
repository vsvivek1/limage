import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getLinks, LimgWriteError, readLimg, writeLimg, type ManifestDraft } from "../src/index.js";

const SAMPLES = join(import.meta.dirname, "..", "..", "..", "samples");

async function loadSample(name: string) {
  const r = await readLimg(new Uint8Array(readFileSync(join(SAMPLES, name))));
  expect(r.ok).toBe(true);
  return r.document!;
}

describe("writer", () => {
  it("round-trips: create -> save -> open -> edit -> save -> reopen", async () => {
    const src = await loadSample("library-scenes.limg");
    const files: Record<string, Uint8Array> = {};
    for (const s of src.scenes) files[s.image.path] = src.entry(s.image.path);

    // Create from a draft: no sizes, hashes or dimensions given.
    const draft: ManifestDraft = {
      format: "LIMG",
      version: "1.0",
      image: { path: "image/floor-plan.jpg", alt: "Floor plan" },
      regions: [
        { id: "a", title: "Shelf A", shape: "rectangle", coordinates: { x: 0.1, y: 0.2, width: 0.2, height: 0.6 }, action: { type: "goToScene", sceneId: "shelf" } },
      ],
      scenes: [{ id: "shelf", title: "Shelf A", image: { path: "image/scenes/shelf-a.jpg" }, regions: [] }],
    };
    const first = await writeLimg({ manifest: draft, files: { "image/floor-plan.jpg": files["image/floor-plan.jpg"]!, "image/scenes/shelf-a.jpg": files["image/scenes/shelf-a.jpg"]! } });

    const opened = await readLimg(first);
    expect(opened.ok).toBe(true);
    const doc = opened.document!;
    expect(doc.manifest.image.width).toBe(900);
    expect(doc.manifest.image.height).toBe(600);
    expect(doc.scene("shelf")?.image.width).toBe(480);

    // Edit: add a link, save again.
    const edited = structuredClone(doc.manifest) as ManifestDraft;
    edited.regions.push({ id: "web", title: "Catalogue", shape: "rectangle", coordinates: { x: 0.7, y: 0.85, width: 0.25, height: 0.1 }, action: { type: "openUrl", url: "https://library.example/" } });
    const second = await writeLimg({ manifest: edited, files: { "image/floor-plan.jpg": doc.entry("image/floor-plan.jpg"), "image/scenes/shelf-a.jpg": doc.entry("image/scenes/shelf-a.jpg") } });

    const reopened = await readLimg(second);
    expect(reopened.ok).toBe(true);
    expect(getLinks(reopened.document!)).toEqual([{ sceneId: "main", regionId: "web", title: "Catalogue", url: "https://library.example/" }]);
    // Image bytes survive unchanged.
    expect(reopened.document!.entry("image/floor-plan.jpg")).toEqual(files["image/floor-plan.jpg"]);
  });

  it("is deterministic", async () => {
    const doc = await loadSample("meeting-poster.limg");
    const input = { manifest: doc.manifest as ManifestDraft, files: { "image/original.jpg": doc.entry("image/original.jpg") } };
    expect(await writeLimg(input)).toEqual(await writeLimg(input));
  });

  it("puts the media type at byte offset 38", async () => {
    const doc = await loadSample("meeting-poster.limg");
    const out = await writeLimg({ manifest: doc.manifest as ManifestDraft, files: { "image/original.jpg": doc.entry("image/original.jpg") } });
    expect(new TextDecoder().decode(out.subarray(30, 58))).toBe("mimetypeapplication/vnd.limg");
  });

  it("refuses to write invalid files", async () => {
    const doc = await loadSample("meeting-poster.limg");
    const img = doc.entry("image/original.jpg");
    const bad = structuredClone(doc.manifest) as ManifestDraft;
    (bad.regions[0]!.action as { url: string }).url = "javascript:alert(1)";
    await expect(writeLimg({ manifest: bad, files: { "image/original.jpg": img } })).rejects.toBeInstanceOf(LimgWriteError);
    await expect(writeLimg({ manifest: doc.manifest as ManifestDraft, files: { "image/original.jpg": img, "assets/x.bin": new Uint8Array(1) } })).rejects.toThrow(/not referenced/);
    await expect(writeLimg({ manifest: doc.manifest as ManifestDraft, files: { "image/original.jpg": new Uint8Array([1, 2, 3]) } })).rejects.toThrow(/not a JPEG/);
  });
});
