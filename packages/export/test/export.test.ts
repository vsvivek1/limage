import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { hitTest, readLimg, writeLimg, type LimgDocument, type Region } from "@limg/core";
import {
  imageMapAreas,
  planQrSheet,
  pdfString,
  plainImage,
  qrLinks,
  qrMatrix,
  qrRgba,
  quadBands,
  regionPolygons,
  safeUrl,
  toHtml,
  toImageMapHtml,
  toPdf,
  toSvg,
} from "../src/index.js";

const ROOT = resolve(__dirname, "../../..");
const SAMPLES = ["meeting-poster", "business-card", "map-all-shapes", "library-scenes"];
const tmp = mkdtempSync(join(tmpdir(), "limg-export-"));

async function load(name: string): Promise<{ doc: LimgDocument; path: string }> {
  const path = join(ROOT, "samples", name + ".limg");
  const res = await readLimg(new Uint8Array(readFileSync(path)));
  expect(res.errors).toEqual([]);
  return { doc: res.document!, path };
}

/** Stand-in for the browser's canvas conversion: Pillow → baseline JPEG. */
const rasterize = async (bytes: Uint8Array) =>
  new Uint8Array(
    execFileSync("python3", ["-c", "import sys,io;from PIL import Image;im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGB');b=io.BytesIO();im.save(b,'JPEG',quality=95);sys.stdout.buffer.write(b.getvalue())"], { input: bytes }),
  );

function checkPdf(limgPath: string, pdf: Uint8Array) {
  const out = join(tmp, Math.random().toString(36).slice(2) + ".pdf");
  writeFileSync(out, pdf);
  let text: string;
  try {
    text = execFileSync("python3", [join(ROOT, "tools/check_pdf_export.py"), limgPath, out, "--render"], { encoding: "utf8" });
  } catch (e: any) {
    text = e.stdout;
  }
  return JSON.parse(text) as { errors: string[]; pages: { renderDiff?: number }[] };
}

describe("PDF export", () => {
  for (const name of SAMPLES) {
    it(`${name}: pages, link rectangles, targets and pixels match (checked by Python + poppler)`, async () => {
      const { doc, path } = await load(name);
      const pdf = await toPdf(doc, { rasterize });
      const res = checkPdf(path, pdf);
      expect(res.errors).toEqual([]);
      expect(res.pages).toHaveLength(doc.scenes.length);
      for (const p of res.pages) expect(p.renderDiff).toBeLessThan(8);
    });
  }

  it("embeds PNGs with transparency (colour + soft mask)", async () => {
    const png = new Uint8Array(
      execFileSync("python3", ["-c", "import sys,io;from PIL import Image,ImageDraw;im=Image.new('RGBA',(120,80),(0,0,0,0));d=ImageDraw.Draw(im);d.rectangle([10,10,110,70],fill=(200,30,30,255));d.ellipse([40,20,80,60],fill=(30,30,200,128));b=io.BytesIO();im.save(b,'PNG');sys.stdout.buffer.write(b.getvalue())"]),
    );
    const bytes = await writeLimg({
      manifest: { format: "LIMG", version: "1.0", image: { path: "image/a.png" }, regions: [{ id: "a", title: "A", shape: "rectangle", coordinates: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 }, action: { type: "openUrl", url: "https://example.org/a" } }] } as never,
      files: { "image/a.png": png },
    });
    const p = join(tmp, "alpha.limg");
    writeFileSync(p, bytes);
    const doc = (await readLimg(bytes)).document!;
    const pdf = await toPdf(doc);
    expect(new TextDecoder("latin1").decode(pdf)).toContain("/SMask");
    expect(checkPdf(p, pdf).errors).toEqual([]);
  });

  it("refuses formats it cannot embed unless given a converter", async () => {
    const { doc } = await load("map-all-shapes"); // WebP
    await expect(toPdf(doc)).rejects.toThrow(/rasterize/);
  });

  it("encodes PDF strings safely", () => {
    expect(pdfString("a(b)\\c")).toBe("(a\\(b\\)\\\\c)");
    expect(pdfString("Café")).toBe("<FEFF0043006100660065>".replace("0065>", "00E9>"));
    expect(pdfString("x\ny")).toMatch(/^<FEFF/);
  });

  it("QuadPoints bands cover a circle and stay close to it", async () => {
    const r = { id: "c", title: "c", shape: "circle", coordinates: { cx: 0.5, cy: 0.5, r: 0.25 } } as Region;
    const polys = regionPolygons(r, 400, 400);
    const quads = quadBands(polys, [100, 100, 300, 300], 24);
    let inside = 0, covered = 0, quadArea = 0;
    for (const [a, t, b, btm] of quads) quadArea += (b - a) * (btm - t);
    for (let y = 101; y < 300; y += 3) for (let x = 101; x < 300; x += 3) {
      if (Math.hypot(x - 200, y - 200) > 99) continue;
      inside++;
      if (quads.some(([a, t, b, btm]) => x >= a && x <= b && y >= t && y <= btm)) covered++;
    }
    expect(covered).toBe(inside);
    // Bands hug the circle: far less than its 200×200 bounding box.
    expect(quadArea / (Math.PI * 100 * 100)).toBeLessThan(1.1);
  });
});

describe("HTML export", () => {
  it("is self-contained, script-free and its CSP hash matches the stylesheet", async () => {
    const { doc } = await load("library-scenes");
    const html = await toHtml(doc);
    const page = new DOMParser().parseFromString(html, "text/html");
    expect(page.querySelectorAll("script")).toHaveLength(0);
    const csp = page.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute("content")!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain("unsafe");
    const css = page.querySelector("style")!.textContent!;
    const hash = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(css))).toString("base64");
    expect(csp).toContain(`'sha256-${hash}'`);
    expect(html).not.toMatch(/(src|href)="(?!data:|#|https:|http:|mailto:|tel:)/);
    for (const img of page.querySelectorAll("img")) expect(img.getAttribute("src")).toMatch(/^data:image\//);
  });

  it("has one link per linked area with the right target, scene links stay in the page", async () => {
    for (const name of SAMPLES) {
      const { doc } = await load(name);
      const page = new DOMParser().parseFromString(await toHtml(doc), "text/html");
      for (const scene of doc.scenes) {
        const section = page.getElementById("scene-" + scene.id)!;
        expect(section, scene.id).toBeTruthy();
        const anchors = [...section.querySelectorAll("svg a")];
        const linked = scene.regions.filter((r) => safeUrl(r) || (r.action as { type?: string })?.type === "goToScene");
        expect(anchors.map((a) => a.getAttribute("aria-label"))).toEqual(linked.map((r) => r.title));
        anchors.forEach((a, i) => {
          const r = linked[i]!;
          const href = a.getAttribute("href")!;
          const url = safeUrl(r);
          if (url) {
            expect(href).toBe(url);
            expect(a.getAttribute("rel")).toBe("noopener noreferrer");
          } else {
            expect(href).toBe("#scene-" + (r.action as { sceneId: string }).sceneId);
            expect(page.querySelector(href)).toBeTruthy();
          }
        });
      }
    }
  });

  it("escapes text from the file", async () => {
    const { doc } = await load("meeting-poster");
    doc.manifest.metadata = { ...doc.manifest.metadata, title: '<img src=x onerror="alert(1)">' };
    const html = await toHtml(doc);
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });
});

describe("safe links", () => {
  it("drops anything but http(s), mailto and tel", () => {
    const r = (url: string) => ({ id: "a", title: "a", shape: "rectangle", coordinates: { x: 0, y: 0, width: 1, height: 1 }, action: { type: "openUrl", url } }) as Region;
    expect(safeUrl(r("javascript:alert(1)"))).toBeNull();
    expect(safeUrl(r("data:text/html,hi"))).toBeNull();
    expect(safeUrl(r("https://user:pw@example.com/"))).toBeNull();
    expect(safeUrl(r("https://bücher.example/"))).toBe("https://xn--bcher-kva.example/");
  });
});

describe("image map export", () => {
  /** Browser rule: first matching area wins. */
  function areaAt(areas: ReturnType<typeof imageMapAreas>, x: number, y: number) {
    for (const a of areas) {
      const c = a.coords;
      if (a.shape === "rect" && x >= c[0]! && x <= c[2]! && y >= c[1]! && y <= c[3]!) return a.regionId;
      if (a.shape === "circle" && Math.hypot(x - c[0]!, y - c[1]!) <= c[2]!) return a.regionId;
      if (a.shape === "poly") {
        let inside = false;
        for (let i = 0, j = c.length / 2 - 1; i < c.length / 2; j = i++) {
          const [xi, yi, xj, yj] = [c[2 * i]!, c[2 * i + 1]!, c[2 * j]!, c[2 * j + 1]!];
          if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) return a.regionId;
      }
    }
    return null;
  }

  it("agrees with LIMG hit testing away from shape edges", async () => {
    let checked = 0, agree = 0;
    const disagreements: string[] = [];
    for (const name of SAMPLES) {
      const { doc } = await load(name);
      for (const scene of doc.scenes) {
        const { width: w, height: h } = scene.image;
        const areas = imageMapAreas(doc, scene);
        const edges = scene.regions.flatMap((r) => regionPolygons(r, w, h));
        const nearEdge = (x: number, y: number) =>
          edges.some((p) => p.some((a, i) => {
            const b = p[(i + 1) % p.length]!;
            const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
            const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
            return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) < 2;
          }));
        for (let y = 2.5; y < h; y += h / 61) for (let x = 2.5; x < w; x += w / 61) {
          if (nearEdge(x, y)) continue;
          // Holes are a documented loss; skip even-odd shapes.
          const hit = hitTest(scene.regions, x / w, y / h, w, h);
          const want = hit && ((hit.coordinates as { fillRule?: string }).fillRule !== "evenodd") ? hit.id : hit ? "skip" : null;
          if (want === "skip") continue;
          checked++;
          const got = areaAt(areas, x, y);
          if (got === want) agree++;
          else disagreements.push(`${name}/${scene.id} (${x.toFixed(0)},${y.toFixed(0)}): ${got} vs ${want}`);
        }
      }
    }
    expect(disagreements).toEqual([]);
    expect(checked).toBeGreaterThan(10_000);
    expect(agree).toBe(checked);
  });

  it("writes a full offline page", async () => {
    const { doc } = await load("library-scenes");
    const html = await toImageMapHtml(doc);
    expect(html).toContain('usemap="#limg-scene-main"');
    expect(html).toMatch(/<area shape="rect" coords="\d+,\d+,\d+,\d+" href="#scene-/);
  });
});

describe("SVG export", () => {
  it("wraps each web link in <a> over the embedded image", async () => {
    const { doc } = await load("business-card");
    const svg = new DOMParser().parseFromString(toSvg(doc), "image/svg+xml");
    const root = svg.documentElement;
    expect(root.getAttribute("viewBox")).toBe(`0 0 ${doc.scenes[0]!.image.width} ${doc.scenes[0]!.image.height}`);
    expect([...svg.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["tel:+15550100", "mailto:a@example.com", "https://example.com/"]);
    expect(svg.querySelector("image")!.getAttribute("href")).toMatch(/^data:image\/png;base64,/);
  });
});

describe("QR export", () => {
  it("every QR code decodes back to its link", async () => {
    let n = 0;
    for (const name of SAMPLES) {
      const { doc } = await load(name);
      for (const scene of doc.scenes) {
        for (const l of qrLinks(doc, scene.id)) {
          const img = qrRgba(qrMatrix(l.url), 4);
          const out = jsQR(img.data, img.width, img.height);
          expect(out?.data, `${name}/${l.regionId}`).toBe(l.url);
          n++;
        }
      }
    }
    expect(n).toBeGreaterThan(3);
  });

  it("lays codes out below the image without overlaps, badges on the areas", async () => {
    const { doc } = await load("business-card");
    const plan = planQrSheet(doc);
    expect(plan.codes).toHaveLength(3);
    expect(new Set(plan.codes.map((c) => c.labelY)).size).toBe(1); // three codes fit on one row
    for (const c of plan.codes) {
      expect(c.y).toBeGreaterThanOrEqual(plan.image.height);
      expect(c.x + c.side).toBeLessThanOrEqual(plan.width);
      expect(c.y + c.side).toBeLessThanOrEqual(plan.height);
    }
    for (let i = 0; i < plan.codes.length; i++) for (let j = i + 1; j < plan.codes.length; j++) {
      const [a, b] = [plan.codes[i]!, plan.codes[j]!];
      expect(a.x + a.side <= b.x || b.x + b.side <= a.x || a.y + a.side <= b.y || b.y + b.side <= a.y).toBe(true);
    }
    const scene = doc.scenes[0]!;
    plan.badges.forEach((b, i) => {
      const r = scene.regions.find((x) => x.id === qrLinks(doc)[i]!.regionId)!;
      const hit = hitTest(scene.regions, (b.x - plan.image.x) / plan.image.scale / scene.image.width, b.y / plan.image.scale / scene.image.height, scene.image.width, scene.image.height);
      expect(hit?.id).toBe(r.id);
    });
  });
});

describe("plain image", () => {
  it("returns the original bytes", async () => {
    const { doc } = await load("meeting-poster");
    const p = plainImage(doc);
    expect(p.ext).toBe("jpg");
    expect(p.bytes).toEqual(doc.entry(doc.scenes[0]!.image.path));
  });
});
