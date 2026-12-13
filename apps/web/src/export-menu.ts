/**
 * "Export" menu shared by the viewer and the creator. Everything happens in
 * the browser; nothing is uploaded.
 */
import type { LimgDocument } from "@limg/core";
import {
  drawQrSheet,
  exportFilename,
  plainImage,
  planQrSheet,
  qrLinks,
  toHtml,
  toImageMapHtml,
  toPdf,
  toSvg,
  type Ctx2D,
} from "@limg/export";

type Kind = "html" | "pdf" | "qr" | "image" | "svg" | "imagemap";

const ITEMS: { kind: Kind; label: string; hint: string }[] = [
  { kind: "html", label: "Web page (.html)", hint: "One offline file with clickable areas; opens in any browser" },
  { kind: "pdf", label: "PDF with links", hint: "One page per scene; areas are clickable in PDF readers" },
  { kind: "qr", label: "Picture with QR codes (.png)", hint: "For print and chat apps: numbered areas plus a QR code per link" },
  { kind: "image", label: "Picture only", hint: "The original image, without links" },
  { kind: "svg", label: "SVG (this scene)", hint: "Vector file with web links; scene links are not kept" },
  { kind: "imagemap", label: "Image-map HTML", hint: "Classic <map>/<area> for old sites and e-mail builders" },
];

function download(data: Uint8Array | string | Blob, name: string, type: string) {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

async function decode(bytes: Uint8Array, mime: string): Promise<ImageBitmap> {
  return createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("canvas export failed"))), type, q));

/** WebP and other formats → baseline JPEG on white, for the PDF writer. */
async function rasterize(bytes: Uint8Array, mime: string): Promise<Uint8Array> {
  const bmp = await decode(bytes, mime);
  const c = canvas(bmp.width, bmp.height);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return new Uint8Array(await (await toBlob(c, "image/jpeg", 0.92)).arrayBuffer());
}

export async function runExport(kind: Kind, doc: LimgDocument, sceneId: string): Promise<string> {
  const scene = doc.scene(sceneId) ?? doc.scenes[0]!;
  const suffix = scene.id === "main" ? "" : scene.id;
  switch (kind) {
    case "html": {
      const name = exportFilename(doc, "html");
      download(await toHtml(doc), name, "text/html");
      return name;
    }
    case "pdf": {
      const name = exportFilename(doc, "pdf");
      download(await toPdf(doc, { rasterize }), name, "application/pdf");
      return name;
    }
    case "imagemap": {
      const name = exportFilename(doc, "html", "imagemap");
      download(await toImageMapHtml(doc), name, "text/html");
      return name;
    }
    case "svg": {
      const name = exportFilename(doc, "svg", suffix);
      download(toSvg(doc, scene.id), name, "image/svg+xml");
      return name;
    }
    case "image": {
      const p = plainImage(doc, scene.id);
      const name = exportFilename(doc, p.ext, suffix);
      download(p.bytes, name, p.mime);
      return name;
    }
    case "qr": {
      const links = qrLinks(doc, scene.id);
      if (!links.length) throw new Error("This picture has no web, e-mail or phone links to turn into QR codes.");
      const plan = planQrSheet(doc, scene.id, links);
      const bmp = await decode(doc.entry(scene.image.path), scene.image.mime);
      const c = canvas(plan.width, plan.height);
      drawQrSheet(c.getContext("2d") as unknown as Ctx2D, plan, bmp);
      bmp.close();
      const name = exportFilename(doc, "png", suffix ? suffix + "-qr" : "qr");
      download(await toBlob(c, "image/png"), name, "image/png");
      return name;
    }
  }
}

/**
 * A <details> menu. `getDoc` returns the document to export (the creator
 * builds and validates it first); `sceneId` is the scene on screen.
 */
export function exportMenu(
  getDoc: () => Promise<LimgDocument | null>,
  sceneId: () => string,
  say: (msg: string, kind?: "error") => void,
): HTMLDetailsElement {
  const menu = document.createElement("details");
  menu.className = "export-menu";
  const summary = document.createElement("summary");
  summary.className = "button";
  summary.textContent = "Export";
  summary.dataset.testid = "export";
  const list = document.createElement("div");
  list.className = "export-list";
  list.setAttribute("role", "menu");
  for (const it of ITEMS) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.dataset.testid = "export-" + it.kind;
    b.innerHTML = `<strong></strong><small></small>`;
    b.querySelector("strong")!.textContent = it.label;
    b.querySelector("small")!.textContent = it.hint;
    b.addEventListener("click", async () => {
      menu.open = false;
      try {
        const doc = await getDoc();
        if (!doc) return;
        const name = await runExport(it.kind, doc, sceneId());
        say(`Exported ${name}.`);
      } catch (e) {
        say(`Export failed: ${(e as Error).message}`, "error");
      }
    });
    list.append(b);
  }
  menu.append(summary, list);
  menu.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { menu.open = false; summary.focus(); }
  });
  return menu;
}
