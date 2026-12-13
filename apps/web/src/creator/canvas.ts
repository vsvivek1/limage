/**
 * Editing surface: the current scene's image with an SVG overlay for
 * drawing, selecting, moving and resizing regions.
 */
import { hitTest, type Rect, type Region } from "@limg/core";
import { clampView, fitView, pan, toNormalized, zoomAt, type View } from "@limg/viewer";
import { regionElement, svgRoot } from "@limg/viewer";
import { EditorModel, freeformCommands, regionBounds } from "./model.js";

export type Tool = "select" | "rectangle" | "circle" | "ellipse" | "polygon" | "freeform" | "hand";

type Drag =
  | { kind: "move"; id: string; last: { x: number; y: number }; started: boolean }
  | { kind: "resize"; id: string; handle: string; start: Rect; started: boolean }
  | { kind: "create"; tool: "rectangle" | "circle" | "ellipse"; start: { x: number; y: number }; cur: { x: number; y: number } }
  | { kind: "freeform"; points: [number, number][] }
  | { kind: "pan"; last: { x: number; y: number } };

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;

export class EditorCanvas {
  tool: Tool = "select";
  readonly el: HTMLDivElement;
  private stage: HTMLDivElement;
  private img: HTMLImageElement;
  private svg: SVGSVGElement | null = null;
  private view: View = { scale: 1, tx: 0, ty: 0 };
  private drag: Drag | null = null;
  private polygon: [number, number][] = [];
  private hoverPoint: [number, number] | null = null;
  private urls = new Map<string, string>();
  private shownScene = "";
  onToolDone: () => void = () => {};

  constructor(private readonly model: EditorModel) {
    this.el = document.createElement("div");
    this.el.className = "canvas";
    this.el.tabIndex = 0;
    this.el.setAttribute("aria-label", "Image canvas. Draw clickable areas here.");
    this.stage = document.createElement("div");
    this.stage.className = "stage";
    this.img = document.createElement("img");
    this.img.alt = "";
    this.img.draggable = false;
    this.stage.append(this.img);
    this.el.append(this.stage);
    this.wire();
    new ResizeObserver(() => this.fit()).observe(this.el);
  }

  private size() {
    const r = this.el.getBoundingClientRect();
    return { width: r.width || 1, height: r.height || 1 };
  }
  private imageSize() {
    const s = this.model.scene;
    return { width: s.width, height: s.height };
  }

  setTool(t: Tool): void {
    this.tool = t;
    this.polygon = [];
    this.el.dataset.tool = t;
    this.redraw();
  }

  fit(): void {
    if (!this.model.hasImage) return;
    // Leave a margin so handles at the image edge stay reachable.
    const s = this.size();
    const inner = { width: Math.max(1, s.width - 32), height: Math.max(1, s.height - 32) };
    const v = fitView(inner, this.imageSize());
    this.view = { scale: v.scale, tx: v.tx + 16, ty: v.ty + 16 };
    this.apply();
  }

  zoom(f: number): void {
    const s = this.size();
    this.view = zoomAt(this.view, f, s.width / 2, s.height / 2, s, this.imageSize());
    this.apply();
  }

  private apply(): void {
    const v = this.view;
    this.stage.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.scale})`;
    this.redraw();
  }

  /** Re-render after any model change. */
  render(): void {
    if (!this.model.hasImage) return;
    const s = this.model.scene;
    if (this.shownScene !== s.id) {
      this.shownScene = s.id;
      this.polygon = [];
      let url = this.urls.get(s.imagePath);
      if (!url) {
        url = URL.createObjectURL(new Blob([this.model.files.get(s.imagePath)! as Uint8Array<ArrayBuffer>]));
        this.urls.set(s.imagePath, url);
      }
      this.img.src = url;
      this.stage.style.width = `${s.width}px`;
      this.stage.style.height = `${s.height}px`;
      this.fit();
    }
    this.redraw();
  }

  private redraw(): void {
    if (!this.model.hasImage) return;
    const s = this.model.scene;
    const W = s.width, H = s.height;
    const svg = svgRoot(document, W, H);
    const px = 1 / this.view.scale; // one screen pixel in image pixels
    for (const r of s.regions) {
      const e = regionElement(document, r, W, H);
      e.classList.add("region");
      if (r.id === this.model.selectedId) e.classList.add("selected");
      if (this.model.regionProblems(r).length) e.classList.add("problem");
      e.dataset.regionId = r.id;
      e.setAttribute("stroke-width", String(2 * px));
      svg.append(e);
    }
    const sel = this.model.selected;
    if (sel && this.tool === "select") {
      const b = regionBounds(sel, W, H);
      const box = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      box.setAttribute("class", "sel-box");
      box.setAttribute("x", String(b.x * W));
      box.setAttribute("y", String(b.y * H));
      box.setAttribute("width", String(b.width * W));
      box.setAttribute("height", String(b.height * H));
      box.setAttribute("stroke-width", String(1 * px));
      svg.append(box);
      for (const name of HANDLES) {
        const [hx, hy] = this.handlePos(name, b);
        const hnd = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        const size = 10 * px;
        hnd.setAttribute("class", `handle h-${name}`);
        hnd.setAttribute("x", String(hx * W - size / 2));
        hnd.setAttribute("y", String(hy * H - size / 2));
        hnd.setAttribute("width", String(size));
        hnd.setAttribute("height", String(size));
        hnd.setAttribute("stroke-width", String(1 * px));
        svg.append(hnd);
      }
    }
    // Shape being drawn.
    const d = this.drag;
    if (d?.kind === "create") {
      const draft = this.createShape(d.tool, d.start, d.cur);
      if (draft) {
        const e = regionElement(document, { id: "_", title: "", ...draft } as Region, W, H);
        e.classList.add("drawing");
        e.setAttribute("stroke-width", String(2 * px));
        svg.append(e);
      }
    }
    const pts = d?.kind === "freeform" ? d.points : this.polygon.length ? [...this.polygon, ...(this.hoverPoint ? [this.hoverPoint] : [])] : [];
    if (pts.length) {
      const pl = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      pl.setAttribute("class", "drawing");
      pl.setAttribute("points", pts.map(([x, y]) => `${x * W},${y * H}`).join(" "));
      pl.setAttribute("stroke-width", String(2 * px));
      svg.append(pl);
      if (this.polygon.length) {
        const first = this.polygon[0]!;
        const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        c.setAttribute("class", "handle");
        c.setAttribute("cx", String(first[0] * W));
        c.setAttribute("cy", String(first[1] * H));
        c.setAttribute("r", String(6 * px));
        svg.append(c);
      }
    }
    this.svg?.remove();
    this.stage.append(svg);
    this.svg = svg;
  }

  private handlePos(name: string, b: Rect): [number, number] {
    const x = name.includes("w") ? b.x : name.includes("e") ? b.x + b.width : b.x + b.width / 2;
    const y = name.includes("n") ? b.y : name.includes("s") ? b.y + b.height : b.y + b.height / 2;
    return [x, y];
  }

  private point(e: PointerEvent | MouseEvent): { x: number; y: number } {
    const r = this.el.getBoundingClientRect();
    const p = toNormalized(this.view, e.clientX - r.left, e.clientY - r.top, this.imageSize());
    return { x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) };
  }

  private createShape(tool: "rectangle" | "circle" | "ellipse", a: { x: number; y: number }, b: { x: number; y: number }): Pick<Region, "shape" | "coordinates"> | null {
    const s = this.model.scene;
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    const w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
    if (w * s.width < 4 && h * s.height < 4) return null;
    if (tool === "rectangle") return { shape: "rectangle", coordinates: { x, y, width: Math.max(w, 1 / s.width), height: Math.max(h, 1 / s.height) } };
    if (tool === "ellipse") return { shape: "ellipse", coordinates: { cx: x + w / 2, cy: y + h / 2, rx: Math.max(w / 2, 1 / s.width), ry: Math.max(h / 2, 1 / s.height) } };
    // Circle: centred on the drag start; radius in pixels, limited by the image edges.
    const rpx = Math.hypot((b.x - a.x) * s.width, (b.y - a.y) * s.height);
    const maxR = Math.min(a.x * s.width, (1 - a.x) * s.width, a.y * s.height, (1 - a.y) * s.height);
    const r = Math.max(2, Math.min(rpx, maxR)) / s.width;
    return { shape: "circle", coordinates: { cx: a.x, cy: a.y, r } };
  }

  private handleAt(e: PointerEvent): string | null {
    const t = e.target as Element;
    const m = t.getAttribute?.("class")?.match(/h-(\w+)/);
    return m ? m[1]! : null;
  }

  private finishPolygon(): void {
    if (this.polygon.length >= 3) {
      this.model.addRegion({ shape: "polygon", coordinates: { points: this.polygon.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]) } });
      this.onToolDone();
    }
    this.polygon = [];
    this.hoverPoint = null;
    this.redraw();
  }

  private wire(): void {
    const el = this.el;
    el.addEventListener("pointerdown", (e) => {
      if (!this.model.hasImage || e.button > 1) return;
      el.focus();
      el.setPointerCapture(e.pointerId);
      const p = this.point(e);
      if (this.tool === "hand" || e.button === 1) {
        this.drag = { kind: "pan", last: { x: e.clientX, y: e.clientY } };
        return;
      }
      if (this.tool === "select") {
        const handle = this.handleAt(e);
        const sel = this.model.selected;
        if (handle && sel) {
          this.drag = { kind: "resize", id: sel.id, handle, start: regionBounds(sel, this.model.scene.width, this.model.scene.height), started: false };
          return;
        }
        const s = this.model.scene;
        const hit = hitTest(s.regions, p.x, p.y, s.width, s.height);
        this.model.select(hit?.id ?? null);
        if (hit) this.drag = { kind: "move", id: hit.id, last: p, started: false };
        return;
      }
      if (this.tool === "rectangle" || this.tool === "circle" || this.tool === "ellipse") {
        this.drag = { kind: "create", tool: this.tool, start: p, cur: p };
      } else if (this.tool === "freeform") {
        this.drag = { kind: "freeform", points: [[p.x, p.y]] };
      } else if (this.tool === "polygon") {
        const first = this.polygon[0];
        const s = this.model.scene;
        if (first && this.polygon.length >= 3 && Math.hypot((first[0] - p.x) * s.width, (first[1] - p.y) * s.height) * this.view.scale < 10) {
          this.finishPolygon();
        } else {
          this.polygon.push([p.x, p.y]);
          this.redraw();
        }
      }
    });

    el.addEventListener("pointermove", (e) => {
      const d = this.drag;
      if (!d) {
        if (this.tool === "polygon" && this.polygon.length) {
          const p = this.point(e);
          this.hoverPoint = [p.x, p.y];
          this.redraw();
        }
        return;
      }
      if (d.kind === "pan") {
        const s = this.size();
        this.view = pan(this.view, e.clientX - d.last.x, e.clientY - d.last.y, s, this.imageSize());
        this.view = clampView(this.view, s, this.imageSize());
        d.last = { x: e.clientX, y: e.clientY };
        this.apply();
        return;
      }
      const p = this.point(e);
      if ((d.kind === "move" || d.kind === "resize") && !d.started) {
        d.started = true;
        this.model.commit(() => {}); // one undo step for the whole drag
      }
      if (d.kind === "move") {
        this.model.moveRegion(d.id, p.x - d.last.x, p.y - d.last.y, true);
        d.last = p;
      } else if (d.kind === "resize") {
        const b = d.start;
        let x0 = b.x, y0 = b.y, x1 = b.x + b.width, y1 = b.y + b.height;
        if (d.handle.includes("w")) x0 = p.x;
        if (d.handle.includes("e")) x1 = p.x;
        if (d.handle.includes("n")) y0 = p.y;
        if (d.handle.includes("s")) y1 = p.y;
        this.model.resizeRegion(d.id, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, true);
      } else if (d.kind === "create") {
        d.cur = p;
        this.redraw();
      } else if (d.kind === "freeform") {
        d.points.push([p.x, p.y]);
        this.redraw();
      }
    });

    const end = () => {
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      if (d.kind === "create") {
        const shape = this.createShape(d.tool, d.start, d.cur);
        if (shape) {
          this.model.addRegion(shape);
          this.onToolDone();
        } else this.redraw();
      } else if (d.kind === "freeform") {
        const s = this.model.scene;
        const xs = d.points.map((q) => q[0]), ys = d.points.map((q) => q[1]);
        const big = (Math.max(...xs) - Math.min(...xs)) * s.width > 4 && (Math.max(...ys) - Math.min(...ys)) * s.height > 4;
        if (d.points.length >= 3 && big) {
          this.model.addRegion({ shape: "path", coordinates: { commands: freeformCommands(d.points, s.width, s.height) } });
          this.onToolDone();
        } else this.redraw();
      }
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("dblclick", () => {
      if (this.tool === "polygon") this.finishPolygon();
    });
    el.addEventListener("wheel", (e) => {
      if (!this.model.hasImage) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const s = this.size();
      this.view = zoomAt(this.view, Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top, s, this.imageSize());
      this.apply();
    }, { passive: false });
    el.addEventListener("keydown", (e) => {
      if (this.tool === "polygon") {
        if (e.key === "Enter") { e.preventDefault(); this.finishPolygon(); }
        if (e.key === "Escape") { this.polygon = []; this.hoverPoint = null; this.redraw(); }
      }
    });
  }
}
