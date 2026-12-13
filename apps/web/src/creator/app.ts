import { readLimg, writeLimg, type Region } from "@limg/core";
import { LimgViewer } from "@limg/viewer";
import { exportMenu } from "../export-menu.js";
import { EditorCanvas, type Tool } from "./canvas.js";
import { importImage } from "./import.js";
import { EditorModel } from "./model.js";

type Props = Record<string, string | boolean | undefined>;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === "text") e.textContent = String(v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids) if (k) e.append(k);
  return e;
}

const TOOLS: { id: Tool; label: string; key: string; icon: string }[] = [
  { id: "select", label: "Select and move", key: "v", icon: "↖" },
  { id: "rectangle", label: "Rectangle", key: "r", icon: "▭" },
  { id: "circle", label: "Circle", key: "c", icon: "◯" },
  { id: "ellipse", label: "Ellipse", key: "e", icon: "⬭" },
  { id: "polygon", label: "Polygon (click points, double-click to finish)", key: "p", icon: "⬠" },
  { id: "freeform", label: "Freeform (drag to draw)", key: "f", icon: "✎" },
  { id: "hand", label: "Pan", key: "h", icon: "✋" },
];

export function startCreator(root: HTMLElement): EditorModel {
  const model = new EditorModel();
  const canvas = new EditorCanvas(model);
  let skipPanel = false;

  // ------------------------------------------------------------ layout
  const fileImage = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", hidden: true, "data-testid": "import-image" });
  const fileLimg = h("input", { type: "file", accept: ".limg,application/vnd.limg", hidden: true, "data-testid": "open-limg" });
  const fileScene = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", hidden: true, "data-testid": "add-scene-image" });
  const titleInput = h("input", { class: "doc-title", "aria-label": "Title", placeholder: "Untitled" });
  const btn = (label: string, text: string, extra: Props = {}) => h("button", { type: "button", title: label, "aria-label": label, ...extra }, text);
  const bNew = btn("Import image", "Import image", { class: "primary" });
  const bOpen = btn("Open .limg file", "Open");
  const bUndo = btn("Undo (Ctrl+Z)", "↶ Undo");
  const bRedo = btn("Redo (Ctrl+Shift+Z)", "↷ Redo");
  const bPreview = btn("Preview and test links", "Preview");
  const bSave = btn("Save as .limg", "Save .limg", { class: "primary" });
  const header = h("header", { class: "app-bar" },
    h("a", { href: "./", class: "brand", text: "LIMG" }), titleInput, h("span", { class: "spacer" }),
    bNew, bOpen, bUndo, bRedo, bPreview, bSave, fileImage, fileLimg, fileScene);

  const toolbar = h("nav", { class: "tools", "aria-label": "Drawing tools" });
  const toolButtons = new Map<Tool, HTMLButtonElement>();
  for (const t of TOOLS) {
    const b = btn(`${t.label} (${t.key.toUpperCase()})`, t.icon, { "data-tool": t.id });
    b.addEventListener("click", () => setTool(t.id));
    toolButtons.set(t.id, b);
    toolbar.append(b);
  }
  const bZoomIn = btn("Zoom in", "+"), bZoomOut = btn("Zoom out", "−"), bFit = btn("Fit", "⤢");
  bZoomIn.addEventListener("click", () => canvas.zoom(1.25));
  bZoomOut.addEventListener("click", () => canvas.zoom(0.8));
  bFit.addEventListener("click", () => canvas.fit());
  toolbar.append(h("hr"), bZoomIn, bZoomOut, bFit);

  const empty = h("div", { class: "empty" },
    h("h2", { text: "Start with an image" }),
    h("p", { text: "Choose a JPG, PNG or WebP picture, or drop it here. You can also open an existing .limg file." }),
    h("div", { class: "row" }, btn("Import image", "Choose image", { class: "primary", "data-act": "import" }), btn("Open .limg", "Open .limg", { "data-act": "open" })),
    h("p", { class: "muted", text: "Everything stays on your device. Nothing is uploaded." }));
  const center = h("main", { class: "center" }, empty, canvas.el);
  const panel = h("aside", { class: "panel", "aria-label": "Properties" });
  const status = h("div", { class: "status", role: "status", "aria-live": "polite" });
  root.append(header, h("div", { class: "workspace" }, toolbar, center, panel), status);

  const say = (msg: string, kind: "info" | "error" = "info") => {
    status.textContent = msg;
    status.dataset.kind = kind;
  };
  const exportBtn = exportMenu(async () => {
    const bytes = await build();
    if (!bytes) return null;
    const r = await readLimg(bytes);
    if (!r.document) throw new Error(r.errors[0]?.message ?? "file is not valid");
    return r.document;
  }, () => model.currentSceneId, say);
  bSave.after(exportBtn);

  function setTool(t: Tool) {
    canvas.setTool(t);
    for (const [id, b] of toolButtons) b.setAttribute("aria-pressed", String(id === t));
  }
  canvas.onToolDone = () => setTool("select");
  setTool("select");

  // ------------------------------------------------------------ panel
  function field(label: string, input: HTMLElement, hint?: string) {
    return h("label", { class: "field" }, h("span", { text: label }), input, hint ? h("small", { text: hint }) : null);
  }
  function commitField(fn: () => void) {
    skipPanel = true;
    fn();
    skipPanel = false;
  }

  function renderPanel() {
    panel.replaceChildren();
    if (!model.hasImage) return;
    const s = model.scene;

    // Scenes
    const scenes = h("section", {}, h("h3", { text: "Scenes" }));
    const list = h("div", { class: "scene-list", role: "tablist" });
    for (const sc of model.scenes) {
      const b = h("button", { type: "button", role: "tab", "aria-selected": String(sc.id === s.id), "data-scene": sc.id },
        sc.id === "main" ? `★ ${model.title || "Main"}` : sc.title);
      b.addEventListener("click", () => model.selectScene(sc.id));
      list.append(b);
    }
    const addScene = btn("Add a scene: another image that areas can link to", "+ Add scene", { "data-testid": "add-scene" });
    addScene.addEventListener("click", () => fileScene.click());
    scenes.append(list, addScene);

    const sTitle = h("input", { value: s.id === "main" ? model.title : s.title });
    sTitle.addEventListener("change", () => commitField(() => {
      if (s.id === "main") model.commit(() => { model.title = sTitle.value; });
      else model.updateScene({ title: sTitle.value });
    }));
    const sAlt = h("input", { value: s.alt ?? "", placeholder: "Describe the picture" });
    sAlt.addEventListener("change", () => commitField(() => model.updateScene({ alt: sAlt.value })));
    scenes.append(field(s.id === "main" ? "Title" : "Scene title", sTitle), field("Image description (for screen readers)", sAlt));
    if (s.id !== "main") {
      const sDesc = h("textarea", { rows: "3" });
      sDesc.value = s.description ?? "";
      sDesc.addEventListener("change", () => commitField(() => model.updateScene({ description: sDesc.value })));
      const del = btn("Delete this scene", "Delete scene", { class: "danger" });
      del.addEventListener("click", () => model.removeScene(s.id)); // undoable, so no confirm dialog
      scenes.append(field("Scene text (shown below the image)", sDesc), del);
    }
    panel.append(scenes);

    // Selected area
    const r = model.selected;
    const props = h("section", {}, h("h3", { text: r ? "Selected area" : "Areas" }));
    if (r) props.append(...regionFields(r));
    else props.append(h("p", { class: "muted", text: s.regions.length ? "Click an area to edit it, or draw a new one with the tools on the left." : "Draw an area with the tools on the left: rectangle, circle, polygon or freeform." }));
    panel.append(props);

    // Area list (drawing order)
    if (s.regions.length) {
      const layers = h("section", {}, h("h3", { text: `All areas (${s.regions.length})` }));
      const ol = h("ol", { class: "layers" });
      for (const reg of [...s.regions].reverse()) {
        const li = h("li", { "aria-selected": String(reg.id === model.selectedId) });
        const pick = h("button", { type: "button", class: "layer", "data-region": reg.id }, reg.title || reg.id);
        if (model.regionProblems(reg).length) pick.classList.add("problem");
        pick.addEventListener("click", () => model.select(reg.id));
        li.append(pick);
        ol.append(li);
      }
      layers.append(ol, h("p", { class: "muted", text: "Top of the list = on top in the image." }));
      panel.append(layers);
    }
  }

  function regionFields(r: Region): HTMLElement[] {
    const out: HTMLElement[] = [];
    const title = h("input", { value: r.title, "data-testid": "region-title", required: true });
    title.addEventListener("change", () => commitField(() => model.updateRegion(r.id, { title: title.value })));
    out.push(field("Title", title, "Shown before the link opens, and read by screen readers."));

    const a = (r.action ?? { type: "none" }) as { type: string; url?: string; sceneId?: string };
    const type = h("select", { "data-testid": "action-type" },
      ...[["openUrl", "Open a link"], ["goToScene", "Go to a scene"], ["showInfo", "Show text"], ["none", "Nothing (label only)"]]
        .map(([v, t]) => h("option", { value: v!, selected: a.type === v }, t!)));
    type.addEventListener("change", () => {
      const t = type.value;
      const next = t === "openUrl" ? { type: t, url: a.url ?? "" } : t === "goToScene" ? { type: t, sceneId: model.scenes.find((x) => x.id !== model.scene.id)?.id ?? "main" } : { type: t };
      model.updateRegion(r.id, { action: next as Region["action"] });
    });
    out.push(field("When clicked", type));

    if (a.type === "openUrl") {
      const url = h("input", { value: a.url ?? "", placeholder: "https://… or mailto:… or tel:…", inputmode: "url", "data-testid": "region-url" });
      const test = btn("Open this link in a new tab to test it", "Test link");
      url.addEventListener("change", () => commitField(() => model.updateRegion(r.id, { action: { type: "openUrl", url: url.value.trim() } })));
      test.addEventListener("click", () => {
        const u = url.value.trim();
        if (/^(https?:|mailto:|tel:)/i.test(u)) window.open(u, "_blank", "noopener,noreferrer");
      });
      out.push(field("Link", url), test);
    } else if (a.type === "goToScene") {
      const sel = h("select", { "data-testid": "region-scene" },
        ...model.scenes.map((s) => h("option", { value: s.id, selected: s.id === a.sceneId }, s.id === "main" ? `★ ${model.title || "Main"}` : s.title)));
      sel.addEventListener("change", () => model.updateRegion(r.id, { action: { type: "goToScene", sceneId: sel.value } }));
      out.push(field("Scene", sel, model.scenes.length < 2 ? "Add a scene first (Scenes section above)." : undefined));
    }

    const tip = h("input", { value: r.tooltip ?? "", placeholder: "Defaults to the title" });
    tip.addEventListener("change", () => commitField(() => model.updateRegion(r.id, { tooltip: tip.value })));
    const desc = h("textarea", { rows: "3" });
    desc.value = r.description ?? "";
    desc.addEventListener("change", () => commitField(() => model.updateRegion(r.id, { description: desc.value })));
    out.push(field("Tooltip", tip), field("Description", desc));

    const style = r.style ?? {};
    const color = h("input", { type: "color", value: (style.color ?? "#2563eb").slice(0, 7) });
    color.addEventListener("change", () => commitField(() => model.updateRegion(r.id, { style: { ...style, color: color.value } })));
    out.push(field("Highlight colour", color));

    const problems = model.regionProblems(r);
    if (problems.length) out.push(h("ul", { class: "problems" }, ...problems.map((p) => h("li", { text: p }))));

    const row = h("div", { class: "row wrap" });
    const act = (label: string, text: string, fn: () => void) => {
      const b = btn(label, text);
      b.addEventListener("click", fn);
      row.append(b);
    };
    act("Duplicate (Ctrl+D)", "Duplicate", () => model.duplicate());
    act("Bring forward (])", "Forward", () => model.reorder(r.id, 1));
    act("Send backward ([)", "Backward", () => model.reorder(r.id, -1));
    const del = btn("Delete (Del)", "Delete", { class: "danger", "data-testid": "delete-region" });
    del.addEventListener("click", () => model.deleteRegion(r.id));
    row.append(del);
    out.push(row);
    return out;
  }

  // ------------------------------------------------------------ sync
  function sync() {
    const has = model.hasImage;
    empty.hidden = has;
    canvas.el.hidden = !has;
    for (const b of [bPreview, bSave]) b.disabled = !has;
    exportBtn.hidden = !has;
    bUndo.disabled = !model.canUndo;
    bRedo.disabled = !model.canRedo;
    if (document.activeElement !== titleInput) titleInput.value = model.title;
    canvas.render();
    if (!skipPanel) renderPanel();
  }
  model.onChange(sync);
  sync();

  // ------------------------------------------------------------ actions
  async function loadImage(file: File) {
    try {
      const img = await importImage(file);
      model.reset(img);
      setTool("rectangle");
      say(`Imported ${file.name} (${img.width}×${img.height}). Draw an area on the image.`);
    } catch (e) {
      say((e as Error).message, "error");
    }
  }

  async function openLimg(file: File) {
    const r = await readLimg(new Uint8Array(await file.arrayBuffer()));
    if (!r.ok || !r.document) {
      say(`Cannot open ${file.name}: ${r.errors.map((e) => `${e.code} ${e.message}`).join("; ")}`, "error");
      return;
    }
    model.load(r.document);
    setTool("select");
    say(`Opened ${file.name}.`);
  }

  function problems(): string | null {
    for (const s of model.scenes) {
      for (const r of s.regions) {
        const p = model.regionProblems(r);
        if (p.length) {
          model.selectScene(s.id);
          model.select(r.id);
          return `"${r.title || r.id}": ${p[0]}`;
        }
      }
    }
    return null;
  }

  async function build(): Promise<Uint8Array | null> {
    const p = problems();
    if (p) {
      say(`Fix this before saving: ${p}`, "error");
      return null;
    }
    try {
      const { manifest, files } = model.toDraft();
      return await writeLimg({ manifest, files });
    } catch (e) {
      say(`Could not build the file: ${(e as Error).message}`, "error");
      return null;
    }
  }

  async function save() {
    const bytes = await build();
    if (!bytes) return;
    const name = `${(model.title || "image").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "image"}.limg`;
    const a = h("a", { href: URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/vnd.limg" })), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    model.dirty = false;
    say(`Saved ${name} (${Math.round(bytes.length / 1024)} KB).`);
  }

  async function preview() {
    const bytes = await build();
    if (!bytes) return;
    const r = await readLimg(bytes);
    if (!r.document) return say("Preview failed.", "error");
    const host = h("div", { class: "preview-viewer", "data-testid": "preview" });
    const close = btn("Close preview", "Close", { class: "primary" });
    const dlg = h("dialog", { class: "preview", "aria-label": "Preview" },
      h("div", { class: "row" }, h("strong", { text: "Preview: this is how people will see it" }), h("span", { class: "spacer" }), close), host);
    document.body.append(dlg);
    dlg.showModal();
    const viewer = new LimgViewer(host, r.document, { pulseOnOpen: true });
    const done = () => { viewer.destroy(); dlg.remove(); };
    close.addEventListener("click", () => dlg.close());
    dlg.addEventListener("close", done);
  }

  bNew.addEventListener("click", () => fileImage.click());
  bOpen.addEventListener("click", () => fileLimg.click());
  empty.querySelector('[data-act="import"]')!.addEventListener("click", () => fileImage.click());
  empty.querySelector('[data-act="open"]')!.addEventListener("click", () => fileLimg.click());
  fileImage.addEventListener("change", () => { const f = fileImage.files?.[0]; if (f) void loadImage(f); fileImage.value = ""; });
  fileLimg.addEventListener("change", () => { const f = fileLimg.files?.[0]; if (f) void openLimg(f); fileLimg.value = ""; });
  fileScene.addEventListener("change", async () => {
    const f = fileScene.files?.[0];
    fileScene.value = "";
    if (!f) return;
    try {
      model.addScene(await importImage(f));
      say(`Added scene from ${f.name}. Link an area to it with "When clicked: Go to a scene".`);
    } catch (e) {
      say((e as Error).message, "error");
    }
  });
  bUndo.addEventListener("click", () => model.undo());
  bRedo.addEventListener("click", () => model.redo());
  bSave.addEventListener("click", () => void save());
  bPreview.addEventListener("click", () => void preview());
  titleInput.addEventListener("change", () => model.commit(() => { model.title = titleInput.value; }));

  center.addEventListener("dragover", (e) => e.preventDefault());
  center.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    if (f.name.toLowerCase().endsWith(".limg")) void openLimg(f);
    else void loadImage(f);
  });

  window.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, dialog")) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === "z") { e.preventDefault(); if (e.shiftKey) model.redo(); else model.undo(); return; }
    if (mod && k === "y") { e.preventDefault(); model.redo(); return; }
    if (mod && k === "s") { e.preventDefault(); void save(); return; }
    if (mod && k === "c") { model.copy(); return; }
    if (mod && k === "v") { e.preventDefault(); model.paste(); return; }
    if (mod && k === "d") { e.preventDefault(); model.duplicate(); return; }
    if (mod) return;
    if (k === "delete" || k === "backspace") { if (model.selectedId) { e.preventDefault(); model.deleteRegion(); } return; }
    if (k === "]") return model.reorder(model.selectedId, 1);
    if (k === "[") return model.reorder(model.selectedId, -1);
    if (k.startsWith("arrow") && model.selectedId) {
      e.preventDefault();
      const s = model.scene;
      const step = (e.shiftKey ? 10 : 1);
      const dx = k === "arrowleft" ? -step / s.width : k === "arrowright" ? step / s.width : 0;
      const dy = k === "arrowup" ? -step / s.height : k === "arrowdown" ? step / s.height : 0;
      model.moveRegion(model.selectedId, dx, dy);
      return;
    }
    if (k === "escape") { model.select(null); return; }
    const tool = TOOLS.find((x) => x.key === k);
    if (tool && model.hasImage) setTool(tool.id);
  });
  window.addEventListener("beforeunload", (e) => { if (model.dirty) e.preventDefault(); });
  return model;
}
