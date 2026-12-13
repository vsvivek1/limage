import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { describeLink, LIMG } from "../src/index.js";

const SAMPLES = join(import.meta.dirname, "..", "..", "..", "samples");
const CORPUS = join(import.meta.dirname, "..", "..", "..", "conformance");
const bytes = (p: string) => new Uint8Array(readFileSync(p));

function host() {
  const el = document.createElement("div");
  document.body.append(el);
  return el;
}

describe("describeLink", () => {
  it("shows IDN hosts in Punycode", () => {
    const d = describeLink("https://bücher.example/a?b=1");
    expect(d.host).toBe("xn--bcher-kva.example");
    expect(d.display).toBe("https://xn--bcher-kva.example/a?b=1");
  });
  it("flags http and recognises mailto / tel", () => {
    expect(describeLink("http://example.com/").insecure).toBe(true);
    expect(describeLink("mailto:a@example.com")).toMatchObject({ kind: "email", display: "a@example.com" });
    expect(describeLink("tel:+15550100")).toMatchObject({ kind: "phone", display: "+15550100" });
  });
});

describe("LIMG.render", () => {
  it("draws one focusable element per region, labelled with its title", async () => {
    const el = host();
    const v = await LIMG.render(el, bytes(join(SAMPLES, "business-card.limg")));
    expect(v).not.toBeNull();
    const regions = el.shadowRoot!.querySelectorAll(".region");
    expect(regions.length).toBe(3);
    expect([...regions].map((r) => r.getAttribute("aria-label"))).toEqual(["Call +1 555 0100", "Email A. Example", "Website"]);
    expect(regions[0]!.getAttribute("tabindex")).toBe("0");
  });

  it("asks before opening a link, and opens only after confirming", async () => {
    const el = host();
    const openUrl = vi.fn();
    await LIMG.render(el, bytes(join(SAMPLES, "meeting-poster.limg")), { openUrl });
    const region = el.shadowRoot!.querySelector(".region") as SVGElement;
    region.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const dest = el.shadowRoot!.querySelector('[data-testid="destination"]')!;
    expect(dest.textContent).toBe("https://example.com/meeting");
    expect(openUrl).not.toHaveBeenCalled();
    (el.shadowRoot!.querySelector(".sheet button.primary") as HTMLButtonElement).click();
    expect(openUrl).toHaveBeenCalledWith("https://example.com/meeting");
  });

  it("cancel does not open the link", async () => {
    const el = host();
    const openUrl = vi.fn();
    await LIMG.render(el, bytes(join(SAMPLES, "meeting-poster.limg")), { openUrl });
    el.shadowRoot!.querySelector(".region")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    (el.shadowRoot!.querySelector(".sheet button:not(.primary)") as HTMLButtonElement).click();
    expect(openUrl).not.toHaveBeenCalled();
    expect((el.shadowRoot!.querySelector(".sheet-backdrop") as HTMLElement).hidden).toBe(true);
  });

  it("navigates scenes with goToScene, back and home", async () => {
    const el = host();
    const v = (await LIMG.render(el, bytes(join(SAMPLES, "library-scenes.limg"))))!;
    const doc = v.doc;
    v.activate(doc.scene("main")!.regions.find((r) => r.id === "shelfA")!);
    expect(v.currentScene).toBe("shelf-a");
    v.activate(doc.scene("shelf-a")!.regions.find((r) => r.id === "mobyDick")!);
    expect(v.currentScene).toBe("book-moby-dick");
    expect(el.shadowRoot!.querySelector(".scene-info")!.textContent).toContain("1851 novel");
    v.back();
    expect(v.currentScene).toBe("shelf-a");
    v.home();
    expect(v.currentScene).toBe("main");
  });

  it("caps navigation history at 100 entries", async () => {
    const el = host();
    const v = (await LIMG.render(el, bytes(join(SAMPLES, "library-scenes.limg"))))!;
    for (let i = 0; i < 150; i++) v.showScene(i % 2 ? "main" : "shelf-a");
    let backs = 0;
    while (!(el.shadowRoot!.querySelector('[data-action="back"]') as HTMLButtonElement).disabled) {
      v.back();
      backs++;
    }
    expect(backs).toBe(100);
  });

  it("shows a plain-language error for invalid files", async () => {
    const el = host();
    const v = await LIMG.render(el, bytes(join(CORPUS, "invalid", "E006-crc-mismatch.limg")));
    expect(v).toBeNull();
    const alert = el.shadowRoot!.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain("damaged");
    expect(alert.textContent).toContain("E006");
  });

  it("getLinks lists links across scenes", async () => {
    expect(await LIMG.getLinks(bytes(join(SAMPLES, "library-scenes.limg")))).toEqual([
      { sceneId: "main", regionId: "catalogue", title: "Online catalogue", url: "https://library.example/catalogue" },
    ]);
  });
});
