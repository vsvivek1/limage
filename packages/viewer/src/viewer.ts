/**
 * LimgViewer: renders a validated LimgDocument into a host element.
 *
 * - Hit testing uses @limg/core's hitTest, so results match the spec in
 *   every implementation; SVG shapes are only drawn, never hit-tested.
 * - Links open only after an explicit click/tap/Enter and a confirmation
 *   sheet that shows the real destination (SECURITY.md §4).
 * - No network access: images are shown from in-memory blob URLs.
 */
import { hitTest, type LimgDocument, type Region, type ResolvedScene } from "@limg/core";
import { VIEWER_CSS } from "./styles.js";
import { describeLink, regionElement, svgRoot } from "./svg.js";
import { clampView, fitView, pan, toNormalized, zoomAt, zoomLevel, type Size, type View } from "./transform.js";

export interface ViewerOptions {
  /** Start with hotspots visible (interactive mode). Default false. */
  interactive?: boolean;
  /** Briefly highlight all regions when a scene opens. Default true. */
  pulseOnOpen?: boolean;
  /** Called to open a confirmed link. Default: open in a new tab/handler. */
  openUrl?: (url: string) => void;
  /** Force a colour theme; default follows the system. */
  theme?: "light" | "dark";
}

const HISTORY_LIMIT = 100;
const IMAGE_CACHE = 3;
const CLICK_SLOP = 6;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

export class LimgViewer {
  readonly root: ShadowRoot;
  private readonly el: HTMLDivElement;
  private readonly viewport: HTMLDivElement;
  private readonly stage: HTMLDivElement;
  private readonly img: HTMLImageElement;
  private svg: SVGSVGElement | null = null;
  private readonly tooltip: HTMLDivElement;
  private readonly info: HTMLDivElement;
  private readonly backdrop: HTMLDivElement;
  private readonly live: HTMLDivElement;
  private readonly title: HTMLSpanElement;
  private readonly buttons: Record<string, HTMLButtonElement> = {};
  private regionEls = new Map<string, SVGElement>();
  private scene!: ResolvedScene;
  private history: string[] = [];
  private view: View = { scale: 1, tx: 0, ty: 0 };
  private hotspots: boolean;
  private urls = new Map<string, string>();
  private pointers = new Map<number, { x: number; y: number }>();
  private gesture: { startX: number; startY: number; moved: boolean; pinch?: number } | null = null;
  private resize: ResizeObserver | null = null;
  private returnFocus: Element | null = null;

  constructor(private readonly host: HTMLElement, readonly doc: LimgDocument, private readonly options: ViewerOptions = {}) {
    this.root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    this.root.replaceChildren();
    const style = document.createElement("style");
    style.textContent = VIEWER_CSS;
    this.el = h("div", { class: "limg" });
    if (options.theme) this.el.dataset.theme = options.theme;
    this.hotspots = options.interactive ?? false;

    const bar = h("div", { class: "bar", role: "toolbar", "aria-label": "Image controls" });
    const btn = (name: string, label: string, text: string) => {
      const b = h("button", { type: "button", "aria-label": label, title: label, "data-action": name }, text);
      this.buttons[name] = b;
      return b;
    };
    this.title = h("span", { class: "title" });
    bar.append(
      btn("back", "Back", "‹"),
      btn("home", "Home", "⌂"),
      this.title,
      btn("zoomOut", "Zoom out", "−"),
      btn("zoomReset", "Fit to screen", "⤢"),
      btn("zoomIn", "Zoom in", "+"),
      btn("hotspots", "Show clickable areas", "◎"),
      btn("fullscreen", "Full screen", "⛶"),
    );
    this.buttons.hotspots!.setAttribute("aria-pressed", String(this.hotspots));

    this.viewport = h("div", { class: "viewport", tabindex: "0" });
    this.stage = h("div", { class: "stage" });
    this.img = h("img", { draggable: "false" });
    this.stage.append(this.img);
    this.tooltip = h("div", { class: "tooltip", role: "tooltip", hidden: "" });
    this.viewport.append(this.stage, this.tooltip);
    this.info = h("div", { class: "scene-info", hidden: "" });
    this.backdrop = h("div", { class: "sheet-backdrop", hidden: "" });
    this.live = h("div", { class: "sr", "aria-live": "polite" });
    this.el.append(bar, this.viewport, this.info, this.backdrop, this.live);
    this.root.append(style, this.el);

    this.wire();
    this.showScene("main", false);
  }

  // ------------------------------------------------------------ public API

  get currentScene(): string {
    return this.scene.id;
  }

  showScene(id: string, pushHistory = true): void {
    const next = this.doc.scene(id);
    if (!next) return;
    if (pushHistory && this.scene && this.scene.id !== id) {
      this.history.push(this.scene.id);
      if (this.history.length > HISTORY_LIMIT) this.history.shift();
    }
    this.scene = next;
    this.render();
    this.host.dispatchEvent(new CustomEvent("limg-scene", { detail: { sceneId: id }, bubbles: true, composed: true }));
  }

  back(): void {
    const prev = this.history.pop();
    if (prev !== undefined) this.showScene(prev, false);
  }

  home(): void {
    if (this.scene.id !== "main") this.showScene("main");
  }

  setHotspots(on: boolean): void {
    this.hotspots = on;
    this.svg?.classList.toggle("hotspots", on);
    this.buttons.hotspots!.setAttribute("aria-pressed", String(on));
    this.announce(on ? "Clickable areas shown" : "Clickable areas hidden");
  }

  zoom(factor: number, cx?: number, cy?: number): void {
    const c = this.containerSize();
    this.view = zoomAt(this.view, factor, cx ?? c.width / 2, cy ?? c.height / 2, c, this.imageSize());
    this.applyView();
  }

  resetZoom(): void {
    this.view = fitView(this.containerSize(), this.imageSize());
    this.applyView();
  }

  /** Activate a region as if the user clicked it. */
  activate(region: Region): void {
    const a = region.action as { type: string; url?: string; sceneId?: string } | undefined;
    this.host.dispatchEvent(new CustomEvent("limg-activate", { detail: { sceneId: this.scene.id, regionId: region.id }, bubbles: true, composed: true }));
    if (!a || a.type === "none") {
      if (region.description) this.showInfoSheet(region);
      return;
    }
    if (a.type === "openUrl" && a.url) return this.showLinkSheet(region, a.url);
    if (a.type === "goToScene" && a.sceneId && this.doc.scene(a.sceneId)) return this.showScene(a.sceneId);
    this.showInfoSheet(region); // showInfo and unknown action types (spec §8.1.4)
  }

  destroy(): void {
    this.resize?.disconnect();
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
    this.root.replaceChildren();
  }

  // ------------------------------------------------------------ rendering

  private imageSize(): Size {
    return { width: this.scene.image.width, height: this.scene.image.height };
  }

  private containerSize(): Size {
    const r = this.viewport.getBoundingClientRect();
    return { width: r.width || 1, height: r.height || 1 };
  }

  private imageUrl(path: string, mime: string): string {
    let u = this.urls.get(path);
    if (u) {
      this.urls.delete(path); // refresh LRU position
    } else {
      u = URL.createObjectURL(new Blob([this.doc.entry(path) as Uint8Array<ArrayBuffer>], { type: mime }));
    }
    this.urls.set(path, u);
    while (this.urls.size > IMAGE_CACHE) {
      const [oldPath, oldUrl] = this.urls.entries().next().value as [string, string];
      URL.revokeObjectURL(oldUrl);
      this.urls.delete(oldPath);
    }
    return u;
  }

  private render(): void {
    const { image, regions } = this.scene;
    const W = image.width, H = image.height;
    this.stage.style.width = `${W}px`;
    this.stage.style.height = `${H}px`;
    this.img.src = this.imageUrl(image.path, image.mime);
    this.img.alt = image.alt ?? "";

    this.svg?.remove();
    const svg = svgRoot(document, W, H);
    svg.setAttribute("role", "group");
    svg.setAttribute("aria-label", `${this.scene.title}: ${regions.length} clickable areas`);
    this.regionEls.clear();
    for (const r of regions) {
      const e = regionElement(document, r, W, H);
      e.classList.add("region");
      e.setAttribute("tabindex", "0");
      const a = r.action as { type: string } | undefined;
      e.setAttribute("role", a?.type === "openUrl" ? "link" : "button");
      e.setAttribute("aria-label", r.title);
      e.dataset.regionId = r.id;
      if (r.style?.color) e.style.setProperty("--region-color", r.style.color);
      e.addEventListener("focus", () => this.showTooltip(r));
      e.addEventListener("blur", () => this.hideTooltip());
      e.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          this.returnFocus = e;
          this.activate(r);
        }
      });
      svg.append(e);
      this.regionEls.set(r.id, e);
    }
    svg.classList.toggle("hotspots", this.hotspots);
    if (this.options.pulseOnOpen ?? true) {
      svg.classList.add("pulse");
      setTimeout(() => svg.classList.remove("pulse"), 1700);
    }
    this.stage.append(svg);
    this.svg = svg;

    this.title.textContent = this.scene.title;
    this.buttons.back!.disabled = this.history.length === 0;
    this.buttons.home!.disabled = this.scene.id === "main";
    const hasScenes = this.doc.scenes.length > 1;
    this.buttons.back!.hidden = !hasScenes;
    this.buttons.home!.hidden = !hasScenes;
    this.info.textContent = this.scene.description ?? "";
    this.info.hidden = !this.scene.description;
    this.hideTooltip();
    this.closeSheet(false);
    this.announce(`${this.scene.title}. ${regions.length} clickable areas. Press Tab to move between them.`);
    this.resetZoom();
  }

  private applyView(): void {
    const v = clampView(this.view, this.containerSize(), this.imageSize());
    this.view = v;
    this.stage.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.scale})`;
    const level = zoomLevel(v, this.containerSize(), this.imageSize());
    this.viewport.classList.toggle("can-pan", level > 1.001);
    this.buttons.zoomOut!.disabled = level <= 1.001;
    this.buttons.zoomReset!.disabled = level <= 1.001;
  }

  // ------------------------------------------------------------ interaction

  private regionAt(clientX: number, clientY: number): Region | null {
    const r = this.viewport.getBoundingClientRect();
    const p = toNormalized(this.view, clientX - r.left, clientY - r.top, this.imageSize());
    if (p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1) return null;
    return hitTest(this.scene.regions, p.x, p.y, this.scene.image.width, this.scene.image.height);
  }

  private hover: string | null = null;
  private setHover(r: Region | null, clientX?: number, clientY?: number): void {
    const id = r?.id ?? null;
    if (id !== this.hover) {
      if (this.hover) this.regionEls.get(this.hover)?.classList.remove("hover");
      if (id) this.regionEls.get(id)?.classList.add("hover");
      this.hover = id;
    }
    this.viewport.classList.toggle("over-region", !!r);
    if (r && clientX !== undefined && clientY !== undefined) {
      const vr = this.viewport.getBoundingClientRect();
      this.showTooltip(r, clientX - vr.left, clientY - vr.top);
    } else if (!r) this.hideTooltip();
  }

  private showTooltip(r: Region, x?: number, y?: number): void {
    const text = r.tooltip ?? r.title;
    this.tooltip.textContent = text;
    if (x === undefined || y === undefined) {
      const box = this.regionEls.get(r.id)?.getBoundingClientRect();
      const vr = this.viewport.getBoundingClientRect();
      x = box ? box.left + box.width / 2 - vr.left : 0;
      y = box ? box.top - vr.top : 0;
    }
    const c = this.containerSize();
    this.tooltip.style.left = `${Math.min(Math.max(x, 80), Math.max(80, c.width - 80))}px`;
    this.tooltip.style.top = `${Math.max(y, 40)}px`;
    this.tooltip.hidden = false;
  }

  private hideTooltip(): void {
    this.tooltip.hidden = true;
  }

  private wire(): void {
    const vp = this.viewport;
    for (const [name, b] of Object.entries(this.buttons)) {
      b.addEventListener("click", () => {
        if (name === "back") this.back();
        else if (name === "home") this.home();
        else if (name === "zoomIn") this.zoom(1.5);
        else if (name === "zoomOut") this.zoom(1 / 1.5);
        else if (name === "zoomReset") this.resetZoom();
        else if (name === "hotspots") this.setHotspots(!this.hotspots);
        else if (name === "fullscreen") {
          if (document.fullscreenElement) void document.exitFullscreen();
          else void this.host.requestFullscreen?.();
        }
      });
    }

    vp.addEventListener("pointerdown", (e) => {
      vp.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) this.gesture = { startX: e.clientX, startY: e.clientY, moved: false };
      else if (this.pointers.size === 2 && this.gesture) {
        const [a, b] = [...this.pointers.values()];
        this.gesture.pinch = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        this.gesture.moved = true;
      }
    });
    vp.addEventListener("pointermove", (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev || !this.gesture) {
        if (e.pointerType === "mouse") this.setHover(this.regionAt(e.clientX, e.clientY), e.clientX, e.clientY);
        return;
      }
      const g = this.gesture;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2 && g.pinch) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        const r = vp.getBoundingClientRect();
        this.zoom(d / g.pinch, (a!.x + b!.x) / 2 - r.left, (a!.y + b!.y) / 2 - r.top);
        g.pinch = d;
        return;
      }
      if (!g.moved && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > CLICK_SLOP) g.moved = true;
      if (g.moved) {
        vp.classList.add("dragging");
        this.view = pan(this.view, e.clientX - prev.x, e.clientY - prev.y, this.containerSize(), this.imageSize());
        this.applyView();
      }
    });
    const end = (e: PointerEvent) => {
      const g = this.gesture;
      this.pointers.delete(e.pointerId);
      vp.classList.remove("dragging");
      if (this.pointers.size > 0) return;
      this.gesture = null;
      if (e.type === "pointerup" && g && !g.moved) {
        const r = this.regionAt(e.clientX, e.clientY);
        if (r) {
          this.returnFocus = this.regionEls.get(r.id) ?? null;
          this.activate(r);
        }
      }
    };
    vp.addEventListener("pointerup", end);
    vp.addEventListener("pointercancel", end);
    vp.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse" && !this.gesture) this.setHover(null);
    });
    vp.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const r = vp.getBoundingClientRect();
        this.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false },
    );
    this.el.addEventListener("keydown", (e) => {
      if (!this.backdrop.hidden) {
        if (e.key === "Escape") this.closeSheet();
        return;
      }
      const step = 60;
      const k = e.key;
      let handled = true;
      if (k === "+" || k === "=") this.zoom(1.25);
      else if (k === "-") this.zoom(0.8);
      else if (k === "0") this.resetZoom();
      else if (k === "h" || k === "H") this.setHotspots(!this.hotspots);
      else if ((k === "ArrowLeft" && e.altKey) || (k === "Backspace" && this.history.length)) this.back();
      else if (k === "Home" && e.altKey) this.home();
      else if (k.startsWith("Arrow") && zoomLevel(this.view, this.containerSize(), this.imageSize()) > 1.001) {
        const dx = k === "ArrowLeft" ? step : k === "ArrowRight" ? -step : 0;
        const dy = k === "ArrowUp" ? step : k === "ArrowDown" ? -step : 0;
        this.view = pan(this.view, dx, dy, this.containerSize(), this.imageSize());
        this.applyView();
      } else handled = false;
      if (handled) e.preventDefault();
    });
    if (typeof ResizeObserver !== "undefined") {
      this.resize = new ResizeObserver(() => this.resetZoom());
      this.resize.observe(vp);
    }
  }

  // ------------------------------------------------------------ sheets

  private openSheet(content: HTMLElement): void {
    this.hideTooltip();
    this.backdrop.replaceChildren(content);
    this.backdrop.hidden = false;
    (content.querySelector("button.primary, button") as HTMLButtonElement | null)?.focus();
  }

  private closeSheet(restore = true): void {
    if (this.backdrop.hidden) return;
    this.backdrop.hidden = true;
    this.backdrop.replaceChildren();
    if (restore) (this.returnFocus as HTMLElement | null)?.focus?.();
  }

  private showLinkSheet(region: Region, url: string): void {
    let info;
    try {
      info = describeLink(url);
    } catch {
      return this.showInfoSheet(region);
    }
    const sheet = h("div", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "limg-sheet-title" });
    const heading = { web: "Open this link?", email: "Write an email?", phone: "Call this number?" }[info.kind];
    sheet.append(h("h2", { id: "limg-sheet-title" }, heading));
    sheet.append(h("div", { class: "label" }, "Label in the image"), h("div", { class: "desc" }, region.title));
    sheet.append(h("div", { class: "label" }, info.kind === "web" ? "Destination" : info.kind === "email" ? "Email address" : "Phone number"));
    const dest = h("div", { class: "dest", "data-testid": "destination" });
    if (info.host) {
      const i = info.display.indexOf(info.host);
      dest.append(info.display.slice(0, i), h("b", {}, info.host), info.display.slice(i + info.host.length));
    } else dest.textContent = info.display;
    sheet.append(dest);
    if (info.insecure) sheet.append(h("div", { class: "warn" }, "This link is not secure (http)."));
    const actions = h("div", { class: "actions" });
    const cancel = h("button", { type: "button" }, "Cancel");
    const open = h("button", { type: "button", class: "primary" }, info.kind === "web" ? "Open link" : info.kind === "email" ? "Write email" : "Call");
    cancel.addEventListener("click", () => this.closeSheet());
    open.addEventListener("click", () => {
      this.closeSheet();
      this.openExternal(url);
    });
    actions.append(cancel, open);
    sheet.append(actions);
    this.openSheet(sheet);
  }

  private showInfoSheet(region: Region): void {
    const sheet = h("div", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "limg-sheet-title" });
    sheet.append(h("h2", { id: "limg-sheet-title" }, region.title));
    if (region.description) sheet.append(h("div", { class: "desc" }, region.description));
    const actions = h("div", { class: "actions" });
    const close = h("button", { type: "button", class: "primary" }, "Close");
    close.addEventListener("click", () => this.closeSheet());
    actions.append(close);
    sheet.append(actions);
    this.openSheet(sheet);
  }

  private openExternal(url: string): void {
    if (this.options.openUrl) return this.options.openUrl(url);
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.click();
  }

  private announce(text: string): void {
    this.live.textContent = text;
  }
}
