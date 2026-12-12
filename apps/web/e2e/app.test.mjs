// End-to-end tests: real Chromium against the built site (run `vite build` first).
//   node --test e2e/
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { serve } from "./serve.mjs";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const IMG = join(REPO, "conformance", "fixtures", "photo.jpg");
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
  p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  p.errors = errors;
  return p;
}

/** Click at normalised image coordinates inside the viewer. */
async function clickImage(p, nx, ny) {
  const box = await p.locator(".viewer-host .stage img").boundingBox();
  await p.mouse.click(box.x + nx * box.width, box.y + ny * box.height);
}

describe("viewer", () => {
  it("asks before opening a link and shows the real destination", async () => {
    const p = await page();
    await p.goto(base + "view.html?src=samples/meeting-poster.limg");
    await p.locator(".viewer-host .region").first().waitFor();
    await clickImage(p, 0.5, 0.86);
    const dest = p.locator('[data-testid="destination"]');
    await dest.waitFor();
    assert.equal(await dest.textContent(), "https://example.com/meeting");
    // Cancel closes the sheet and opens nothing.
    const popups = [];
    p.context().on("page", (np) => popups.push(np));
    await p.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await dest.count(), 0);
    assert.equal(popups.length, 0);
    assert.deepEqual(p.errors, []);
    await p.context().close();
  });

  it("clicking outside any area does nothing", async () => {
    const p = await page();
    await p.goto(base + "view.html?src=samples/meeting-poster.limg");
    await p.locator(".viewer-host .region").first().waitFor();
    await clickImage(p, 0.5, 0.3);
    assert.equal(await p.locator('[data-testid="destination"]').count(), 0);
    await p.context().close();
  });

  it("navigates library scenes by clicking, with back and home", async () => {
    const p = await page();
    await p.goto(base + "view.html?src=samples/library-scenes.limg");
    const title = p.locator(".viewer-host .bar .title");
    await title.waitFor();
    assert.equal(await title.textContent(), "Town library guide");
    await clickImage(p, 0.2, 0.5); // Shelf A
    await p.waitForFunction(() => document.querySelector(".viewer-host").shadowRoot.querySelector(".title").textContent === "Shelf A: Fiction");
    await clickImage(p, 0.07, 0.25); // Moby-Dick spine
    await p.waitForFunction(() => document.querySelector(".viewer-host").shadowRoot.querySelector(".title").textContent.startsWith("Moby-Dick"));
    assert.match(await p.locator(".viewer-host .scene-info").textContent(), /1851 novel/);
    await p.getByRole("button", { name: "Back", exact: true }).click();
    assert.equal(await title.textContent(), "Shelf A: Fiction");
    await p.getByRole("button", { name: "Home", exact: true }).click();
    assert.equal(await title.textContent(), "Town library guide");
    await p.context().close();
  });

  it("works with the keyboard: Tab to an area, Enter to activate", async () => {
    const p = await page();
    await p.goto(base + "view.html?src=samples/business-card.limg");
    await p.locator(".viewer-host .region").first().waitFor();
    await p.locator(".viewer-host .viewport").focus();
    await p.keyboard.press("Tab");
    await p.keyboard.press("Enter");
    const dest = p.locator('[data-testid="destination"]');
    await dest.waitFor();
    assert.equal(await dest.textContent(), "+15550100");
    await p.keyboard.press("Escape");
    assert.equal(await dest.count(), 0);
    await p.context().close();
  });

  it("refuses a damaged file with a clear message", async () => {
    const p = await page();
    await p.goto(base + "view.html");
    await p.setInputFiles("#open-file", join(REPO, "conformance", "invalid", "E005-path-traversal-name.limg"));
    const alert = p.locator('.viewer-host [role="alert"]');
    await alert.waitFor();
    assert.match(await alert.textContent(), /E005/);
    await p.context().close();
  });

  it("works on a phone-sized screen with touch", async () => {
    const p = await page({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
    await p.goto(base + "view.html?src=samples/meeting-poster.limg");
    await p.locator(".viewer-host .region").first().waitFor();
    const box = await p.locator(".viewer-host .stage img").boundingBox();
    await p.touchscreen.tap(box.x + 0.5 * box.width, box.y + 0.86 * box.height);
    await p.locator('[data-testid="destination"]').waitFor();
    await p.context().close();
  });

  it("keeps working offline after the first visit", async () => {
    const p = await page();
    await p.goto(base);
    await p.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return !!reg.active;
    });
    // Wait until the precache has been filled.
    await p.waitForFunction(async () => (await (await caches.open("limg-v1")).keys()).length > 5, null, { timeout: 10000 });
    await p.context().setOffline(true);
    await p.goto(base + "view.html?src=samples/library-scenes.limg");
    await p.locator(".viewer-host .region").first().waitFor();
    assert.equal(await p.locator(".viewer-host .region").count(), 2);
    await p.context().close();
  });
});

describe("creator", () => {
  async function drawRect(p, x0, y0, x1, y1) {
    const box = await p.locator(".canvas .stage img").boundingBox();
    await p.mouse.move(box.x + x0 * box.width, box.y + y0 * box.height);
    await p.mouse.down();
    await p.mouse.move(box.x + x1 * box.width, box.y + y1 * box.height, { steps: 5 });
    await p.mouse.up();
  }

  it("imports an image, draws a linked area and saves a valid .limg", async () => {
    const p = await page();
    await p.goto(base + "create.html");
    await p.setInputFiles('[data-testid="import-image"]', IMG);
    await p.locator(".canvas .stage img").waitFor();
    await drawRect(p, 0.1, 0.1, 0.4, 0.3);
    assert.equal(await p.locator(".canvas .region").count(), 1);
    await p.fill('[data-testid="region-title"]', "Join the meeting");
    await p.press('[data-testid="region-title"]', "Tab");
    await p.fill('[data-testid="region-url"]', "https://example.com/join");
    await p.press('[data-testid="region-url"]', "Tab");

    const [download] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Save as .limg" }).click()]);
    const out = join(mkdtempSync(join(tmpdir(), "limg-")), download.suggestedFilename());
    await download.saveAs(out);
    // Independent check with the Python validator.
    const report = execFileSync("python3", ["-I", join(REPO, "tools", "limg_validate.py"), out], { encoding: "utf8" });
    assert.match(report, /: valid/);
    const manifest = JSON.parse(execFileSync("python3", ["-I", "-c",
      "import sys,zipfile,json; print(zipfile.ZipFile(sys.argv[1]).read('manifest.json').decode())", out], { encoding: "utf8" }));
    assert.equal(manifest.regions[0].title, "Join the meeting");
    assert.equal(manifest.regions[0].action.url, "https://example.com/join");
    assert.ok(Math.abs(manifest.regions[0].coordinates.x - 0.1) < 0.01);
    assert.ok(Math.abs(manifest.regions[0].coordinates.width - 0.3) < 0.01);
    assert.deepEqual(p.errors, []);
    await p.context().close();
  });

  it("will not save an area whose link is unsafe", async () => {
    const p = await page();
    await p.goto(base + "create.html");
    await p.setInputFiles('[data-testid="import-image"]', IMG);
    await p.locator(".canvas .stage img").waitFor();
    await drawRect(p, 0.5, 0.5, 0.7, 0.7);
    await p.fill('[data-testid="region-url"]', "javascript:alert(1)");
    await p.press('[data-testid="region-url"]', "Tab");
    await p.getByRole("button", { name: "Save as .limg" }).click();
    assert.match(await p.locator(".status").textContent(), /Fix this before saving/);
    await p.context().close();
  });

  it("supports undo, redo, duplicate and delete", async () => {
    const p = await page();
    await p.goto(base + "create.html");
    await p.setInputFiles('[data-testid="import-image"]', IMG);
    await p.locator(".canvas .stage img").waitFor();
    await drawRect(p, 0.1, 0.1, 0.3, 0.3);
    await p.locator(".canvas").focus();
    await p.keyboard.press("Control+d");
    assert.equal(await p.locator(".canvas .region").count(), 2);
    await p.keyboard.press("Control+z");
    assert.equal(await p.locator(".canvas .region").count(), 1);
    await p.keyboard.press("Control+Shift+z");
    assert.equal(await p.locator(".canvas .region").count(), 2);
    await p.keyboard.press("Delete");
    assert.equal(await p.locator(".canvas .region").count(), 1);
    await p.context().close();
  });

  it("draws circles, polygons and freeform shapes", async () => {
    const p = await page();
    await p.goto(base + "create.html");
    await p.setInputFiles('[data-testid="import-image"]', IMG);
    const img = p.locator(".canvas .stage img");
    await img.waitFor();
    const box = await img.boundingBox();
    const at = (x, y) => [box.x + x * box.width, box.y + y * box.height];
    await p.keyboard.press("c");
    await drawRect(p, 0.5, 0.5, 0.55, 0.55);
    await p.keyboard.press("p");
    for (const [x, y] of [[0.1, 0.6], [0.3, 0.6], [0.2, 0.8]]) await p.mouse.click(...at(x, y));
    await p.mouse.click(...at(0.1, 0.6)); // click the first point to close
    await p.keyboard.press("f");
    await p.mouse.move(...at(0.7, 0.1));
    await p.mouse.down();
    for (const [x, y] of [[0.8, 0.12], [0.85, 0.25], [0.75, 0.3], [0.7, 0.2]]) await p.mouse.move(...at(x, y), { steps: 4 });
    await p.mouse.up();
    const shapes = await p.evaluate(() => window.limgEditor.scene.regions.map((r) => r.shape));
    assert.deepEqual(shapes, ["circle", "polygon", "path"]);
    await p.context().close();
  });

  it("adds a scene and links an area to it", async () => {
    const p = await page();
    await p.goto(base + "create.html");
    await p.setInputFiles('[data-testid="import-image"]', IMG);
    await p.locator(".canvas .stage img").waitFor();
    await p.setInputFiles('[data-testid="add-scene-image"]', IMG);
    await p.waitForFunction(() => window.limgEditor.scenes.length === 2);
    await p.locator('[data-scene="main"]').click();
    await drawRect(p, 0.2, 0.2, 0.4, 0.4);
    await p.selectOption('[data-testid="action-type"]', "goToScene");
    const action = await p.evaluate(() => window.limgEditor.scene.regions[0].action);
    assert.deepEqual(action, { type: "goToScene", sceneId: "scene-1" });
    // Preview: clicking the area moves to the scene.
    await p.getByRole("button", { name: "Preview and test links" }).click();
    const prev = p.locator('[data-testid="preview"]');
    await prev.locator(".region").first().waitFor();
    const box = await prev.locator(".stage img").boundingBox();
    await p.mouse.click(box.x + 0.3 * box.width, box.y + 0.3 * box.height);
    await p.waitForFunction(() => document.querySelector('[data-testid="preview"]').shadowRoot.querySelector(".title").textContent === "photo");
    await p.context().close();
  });
});
