// End-to-end tests for exports: download from the real app, then open or
// check each exported file independently.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import jsQR from "jsqr";
import { chromium } from "playwright";
import { serve } from "./serve.mjs";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const IMG = join(REPO, "conformance", "fixtures", "photo.jpg");
const OUT = mkdtempSync(join(tmpdir(), "limg-export-e2e-"));
let server, base, browser;

before(async () => {
  ({ server, url: base } = await serve());
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function page(opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true, ...opts });
  const p = await context.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("console", (m) => (m.type() === "error" || /Content Security Policy|Refused/.test(m.text())) && errors.push(m.text()));
  p.errors = errors;
  return p;
}

/** Open a sample in the viewer and export it; returns the saved path. */
async function exportFrom(p, kind) {
  await p.getByTestId("export").click();
  const [download] = await Promise.all([p.waitForEvent("download"), p.getByTestId("export-" + kind).click()]);
  const out = join(OUT, download.suggestedFilename());
  await download.saveAs(out);
  return out;
}

async function openSample(p, name) {
  await p.goto(base + `view.html?src=samples/${name}.limg`);
  await p.locator(".viewer-host .region").first().waitFor({ state: "attached" });
}

/** Click at normalised coordinates of the visible scene image in an exported page. */
async function clickIn(p, selector, nx, ny) {
  const box = await p.locator(selector).boundingBox();
  await p.mouse.click(box.x + nx * box.width, box.y + ny * box.height);
}

describe("exports", () => {
  it("HTML: opens offline, styles pass the CSP, scene links navigate, web links point to the right place", async () => {
    const p = await page();
    await openSample(p, "library-scenes");
    const file = await exportFrom(p, "html");
    assert.match(file, /town-library-guide\.html$/);

    for (const viewport of [{ width: 1200, height: 800 }, { width: 390, height: 844 }]) {
      const q = await page({ viewport, offline: true });
      await q.goto(pathToFileURL(file).href);
      // Stylesheet applied (its hash is in the CSP): only the main scene shows.
      assert.equal(await q.locator("#scene-main").isVisible(), true);
      assert.equal(await q.locator("#scene-shelf-a").isVisible(), false);
      // Catalogue area (top right) is a web link.
      const href = await q.evaluate(() => {
        const img = document.querySelector("#scene-main img").getBoundingClientRect();
        const el = document.elementFromPoint(img.x + 0.8 * img.width, img.y + 0.9 * img.height);
        return el?.closest("a")?.getAttribute("href");
      });
      assert.equal(href, "https://library.example/catalogue");
      await clickIn(q, "#scene-main img", 0.2, 0.5); // Shelf A
      await q.waitForFunction(() => location.hash === "#scene-shelf-a");
      assert.equal(await q.locator("#scene-shelf-a").isVisible(), true);
      assert.equal(await q.locator("#scene-main").isVisible(), false);
      await clickIn(q, "#scene-shelf-a img", 0.07, 0.25); // Moby-Dick spine
      await q.waitForFunction(() => location.hash === "#scene-book-moby-dick");
      await q.getByRole("link", { name: "← Back to start" }).last().click();
      await q.waitForFunction(() => location.hash === "#scene-main");
      assert.deepEqual(q.errors, [], `viewport ${viewport.width}`);
      await q.context().close();
    }
    await p.context().close();
  });

  it("PDF: WebP image converted in the browser; links and pixels checked by Python + poppler", async () => {
    for (const name of ["map-all-shapes", "library-scenes"]) {
      const p = await page();
      await openSample(p, name);
      const file = await exportFrom(p, "pdf");
      const report = JSON.parse(execFileSync("python3", [join(REPO, "tools", "check_pdf_export.py"), join(REPO, "samples", name + ".limg"), file, "--render"], { encoding: "utf8" }));
      assert.deepEqual(report.errors, [], name);
      assert.deepEqual(p.errors, []);
      await p.context().close();
    }
  });

  it("QR image: every code in the picture scans to its link", async () => {
    const p = await page();
    await openSample(p, "business-card");
    const file = await exportFrom(p, "qr");
    const q = await page();
    await q.setContent("<p>decode</p>"); // a page without the app's CSP
    // Decode the PNG in the browser, then cut the code panel into cells.
    const cells = await q.evaluate(async (url) => {
      const blob = await (await fetch(url)).blob();
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext("2d");
      ctx.drawImage(bmp, 0, 0);
      const imgH = Math.round(bmp.height - 24 - (200 + 64 + 24)); // one row of codes
      const out = [];
      for (let i = 0; i < 3; i++) {
        const d = ctx.getImageData(24 + i * 248 - 8, imgH + 24 - 8, 216, 216);
        out.push({ w: d.width, h: d.height, data: Array.from(d.data) });
      }
      return out;
    }, await (async () => {
      // Serve the file to the page as a data URL.
      const { readFileSync } = await import("node:fs");
      return "data:image/png;base64," + readFileSync(file).toString("base64");
    })());
    const urls = cells.map((c) => jsQR(Uint8ClampedArray.from(c.data), c.w, c.h)?.data);
    assert.deepEqual(urls, ["tel:+15550100", "mailto:a@example.com", "https://example.com/"]);
    await p.context().close();
    await q.context().close();
  });

  it("image map: offline page, clicking an area follows its link", async () => {
    const p = await page();
    await openSample(p, "library-scenes");
    const file = await exportFrom(p, "imagemap");
    const q = await page({ offline: true });
    await q.goto(pathToFileURL(file).href);
    await clickIn(q, "#scene-main img", 0.2, 0.5);
    await q.waitForFunction(() => location.hash === "#scene-shelf-a");
    assert.deepEqual(q.errors, []);
    await p.context().close();
    await q.context().close();
  });

  it("SVG and plain picture download from the viewer", async () => {
    const p = await page();
    await openSample(p, "business-card");
    const svg = await exportFrom(p, "svg");
    assert.match(svg, /\.svg$/);
    const img = await exportFrom(p, "image");
    assert.match(img, /\.png$/);
    const q = await page();
    await q.goto(pathToFileURL(svg).href);
    assert.equal(await q.locator("a").count(), 3);
    await p.context().close();
    await q.context().close();
  });

  it("creator: exports what you drew, and blocks export while a link is unsafe", async () => {
    const p = await page();
    await p.goto(base + "create.html");
    await p.setInputFiles('[data-testid="import-image"]', IMG);
    const box = await p.locator(".canvas .stage img").boundingBox();
    await p.mouse.move(box.x + 0.1 * box.width, box.y + 0.1 * box.height);
    await p.mouse.down();
    await p.mouse.move(box.x + 0.4 * box.width, box.y + 0.4 * box.height, { steps: 5 });
    await p.mouse.up();
    await p.fill('[data-testid="region-url"]', "javascript:alert(1)");
    await p.press('[data-testid="region-url"]', "Tab");
    await p.getByTestId("export").click();
    await p.getByTestId("export-html").click();
    assert.match(await p.locator(".status").textContent(), /Fix this before saving/);
    await p.fill('[data-testid="region-url"]', "https://example.com/drawn");
    await p.press('[data-testid="region-url"]', "Tab");
    const file = await exportFrom(p, "html");
    const q = await page({ offline: true });
    await q.goto(pathToFileURL(file).href);
    const href = await q.evaluate(() => {
      const img = document.querySelector("#scene-main img").getBoundingClientRect();
      return document.elementFromPoint(img.x + 0.25 * img.width, img.y + 0.25 * img.height)?.closest("a")?.getAttribute("href");
    });
    assert.equal(href, "https://example.com/drawn");
    assert.deepEqual(p.errors, []);
    await p.context().close();
    await q.context().close();
  });
});
