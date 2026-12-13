/**
 * Editor model for the LIMG creator: pure data + commands with undo/redo.
 * No DOM here, so it is unit-tested directly.
 */
import {
  checkActionUrl,
  shapeExtent,
  type LimgDocument,
  type ManifestDraft,
  type PathCommand,
  type Rect,
  type Region,
} from "@limg/core";

export interface SceneDraft {
  id: string;
  title: string;
  description?: string;
  alt?: string;
  imagePath: string;
  width: number;
  height: number;
  regions: Region[];
}

export interface EditorSnapshot {
  title: string;
  scenes: SceneDraft[];
  sceneId?: string;
  selectedId?: string | null;
}

const UNDO_LIMIT = 200;
const round = (v: number) => Math.round(v * 1e6) / 1e6;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Axis-aligned bounds of any region (normalised). */
export function regionBounds(r: Region, w: number, h: number): Rect {
  return shapeExtent(r, w, h) ?? r.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
}

/** Map a region from one bounding box to another (move or resize). */
export function transformRegion(r: Region, from: Rect, to: Rect): Region {
  const sx = from.width > 0 ? to.width / from.width : 1;
  const sy = from.height > 0 ? to.height / from.height : 1;
  const X = (x: number) => round(to.x + (x - from.x) * sx);
  const Y = (y: number) => round(to.y + (y - from.y) * sy);
  const c = r.coordinates as Record<string, any>;
  const out = structuredClone(r) as Region & { coordinates: any };
  switch (r.shape) {
    case "rectangle":
      out.coordinates = { x: X(c.x), y: Y(c.y), width: round(c.width * sx), height: round(c.height * sy) };
      break;
    case "circle":
      out.coordinates = { cx: X(c.cx), cy: Y(c.cy), r: round(c.r * sx) };
      break;
    case "ellipse":
      out.coordinates = { cx: X(c.cx), cy: Y(c.cy), rx: round(c.rx * sx), ry: round(c.ry * sy) };
      break;
    case "polygon":
      out.coordinates = { ...c, points: (c.points as [number, number][]).map(([x, y]) => [X(x), Y(y)]) };
      break;
    case "path":
      out.coordinates = {
        ...c,
        commands: (c.commands as PathCommand[]).map((cmd) => {
          const [op, ...n] = cmd as [string, ...number[]];
          return [op, ...n.map((v, i) => (i % 2 === 0 ? X(v) : Y(v)))] as PathCommand;
        }),
      };
      break;
  }
  return out;
}

/**
 * Exact extent of a path (normalised), from the curves' true extremes rather
 * than a flattened approximation. Validators sample curves differently;
 * exact bounds satisfy all of them.
 */
export function exactPathExtent(commands: PathCommand[]): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  const inside = (t: number) => t > 0 && t < 1;
  const quadT = (a: number, b: number, c: number) => { const d = a - 2 * b + c; return d === 0 ? [] : [(a - b) / d].filter(inside); };
  const cubicT = (a: number, b: number, c: number, d: number) => {
    const qa = -a + 3 * b - 3 * c + d, qb = 2 * (a - 2 * b + c), qc = b - a;
    if (Math.abs(qa) < 1e-12) return qb === 0 ? [] : [-qc / qb].filter(inside);
    const disc = qb * qb - 4 * qa * qc;
    if (disc < 0) return [];
    const r = Math.sqrt(disc);
    return [(-qb + r) / (2 * qa), (-qb - r) / (2 * qa)].filter(inside);
  };
  let px = 0, py = 0;
  for (const c of commands) {
    const [op, ...v] = c as [string, ...number[]];
    if (op === "M" || op === "L") { px = v[0]!; py = v[1]!; add(px, py); }
    else if (op === "Q") {
      const q = (a: number, b: number, cc: number, t: number) => (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t * t * cc;
      for (const t of [...quadT(px, v[0]!, v[2]!), ...quadT(py, v[1]!, v[3]!)]) add(q(px, v[0]!, v[2]!, t), q(py, v[1]!, v[3]!, t));
      px = v[2]!; py = v[3]!; add(px, py);
    } else if (op === "C") {
      const cu = (a: number, b: number, cc: number, d: number, t: number) => { const u = 1 - t; return u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * cc + t ** 3 * d; };
      for (const t of [...cubicT(px, v[0]!, v[2]!, v[4]!), ...cubicT(py, v[1]!, v[3]!, v[5]!)]) add(cu(px, v[0]!, v[2]!, v[4]!, t), cu(py, v[1]!, v[3]!, v[5]!, t));
      px = v[4]!; py = v[5]!; add(px, py);
    }
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/** Fill in `bounds` for non-rectangles (required by the spec) and round numbers. */
export function withBounds(r: Region, w: number, h: number): Region {
  const out = structuredClone(r);
  if (r.shape === "rectangle") {
    delete out.bounds;
    return out;
  }
  const e = r.shape === "path" ? exactPathExtent((r.coordinates as { commands: PathCommand[] }).commands) : shapeExtent(r, w, h);
  if (e) {
    // Round outward so the bounds always contain the shape.
    const x0 = Math.floor(e.x * 1e6) / 1e6, y0 = Math.floor(e.y * 1e6) / 1e6;
    const x1 = Math.ceil((e.x + e.width) * 1e6) / 1e6, y1 = Math.ceil((e.y + e.height) * 1e6) / 1e6;
    out.bounds = { x: clamp01(x0), y: clamp01(y0), width: round(Math.min(1, x1) - clamp01(x0)), height: round(Math.min(1, y1) - clamp01(y0)) };
  }
  return out;
}

/** Ramer–Douglas–Peucker simplification (points in pixels). */
export function simplify(points: [number, number][], tolerance: number): [number, number][] {
  if (points.length < 3) return points;
  const [a, b] = [points[0]!, points[points.length - 1]!];
  let maxD = -1, idx = 0;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const d = len === 0
      ? Math.hypot(p[0] - a[0], p[1] - a[1])
      : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / len;
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD <= tolerance) return [a, b];
  return [...simplify(points.slice(0, idx + 1), tolerance).slice(0, -1), ...simplify(points.slice(idx), tolerance)];
}

/** Turn a freehand stroke (normalised points) into a closed `path` region shape. */
export function freeformCommands(points: [number, number][], w: number, h: number): PathCommand[] {
  const px = points.map(([x, y]) => [x * w, y * h] as [number, number]);
  const s = simplify(px, 1.5).map(([x, y]) => [round(clamp01(x / w)), round(clamp01(y / h))] as [number, number]);
  const cmds: PathCommand[] = [["M", s[0]![0], s[0]![1]]];
  for (const [x, y] of s.slice(1)) cmds.push(["L", x, y]);
  cmds.push(["Z"]);
  return cmds;
}

export function sanitizeEntryName(name: string): string {
  const base = name.toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 60);
  return base || "image";
}

export class EditorModel {
  title = "Untitled";
  scenes: SceneDraft[] = [];
  files = new Map<string, Uint8Array>();
  currentSceneId = "main";
  selectedId: string | null = null;
  private undoStack: EditorSnapshot[] = [];
  private redoStack: EditorSnapshot[] = [];
  private clipboard: Region | null = null;
  private listeners = new Set<() => void>();
  dirty = false;

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    for (const f of this.listeners) f();
  }

  // ---------------------------------------------------------------- queries

  get hasImage(): boolean {
    return this.scenes.length > 0;
  }
  get scene(): SceneDraft {
    return this.scenes.find((s) => s.id === this.currentSceneId) ?? this.scenes[0]!;
  }
  get selected(): Region | null {
    return this.scene?.regions.find((r) => r.id === this.selectedId) ?? null;
  }
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  allRegionIds(): Set<string> {
    return new Set(this.scenes.flatMap((s) => s.regions.map((r) => r.id)));
  }

  newRegionId(): string {
    const used = this.allRegionIds();
    let n = used.size + 1;
    while (used.has(`area${n}`)) n++;
    return `area${n}`;
  }

  /** Problems that would stop saving, per region id. */
  regionProblems(r: Region): string[] {
    const out: string[] = [];
    if (!r.title.trim()) out.push("Add a title (it is read out by screen readers).");
    const a = r.action as { type: string; url?: string; sceneId?: string } | undefined;
    if (a?.type === "openUrl") {
      const p = checkActionUrl(a.url ?? "");
      if (p) out.push(a.url ? `Link: ${p}.` : "Enter a link (https://, mailto: or tel:).");
    }
    if (a?.type === "goToScene" && !this.scenes.some((s) => s.id === a.sceneId)) out.push("Choose a scene to go to.");
    return out;
  }

  // ---------------------------------------------------------------- history

  private snapshot(): EditorSnapshot {
    return structuredClone({ title: this.title, scenes: this.scenes, sceneId: this.currentSceneId, selectedId: this.selectedId });
  }

  /** Apply a change as one undoable step. */
  commit(mutate: () => void): void {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    mutate();
    this.dirty = true;
    this.emit();
  }

  /** Change without a new undo step (e.g. live drag); call commit first. */
  live(mutate: () => void): void {
    mutate();
    this.emit();
  }

  private restore(s: EditorSnapshot) {
    this.title = s.title;
    this.scenes = s.scenes;
    if (s.sceneId !== undefined) this.currentSceneId = s.sceneId;
    if (s.selectedId !== undefined) this.selectedId = s.selectedId;
    if (!this.scenes.some((x) => x.id === this.currentSceneId)) this.currentSceneId = this.scenes[0]?.id ?? "main";
    if (!this.selected) this.selectedId = null;
    this.dirty = true;
    this.emit();
  }

  undo(): void {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(this.snapshot());
    this.restore(s);
  }

  redo(): void {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this.snapshot());
    this.restore(s);
  }

  // ---------------------------------------------------------------- images and scenes

  /** Start a new document with this image as the main scene. */
  reset(image: { name: string; bytes: Uint8Array; width: number; height: number; ext: string }): void {
    this.files.clear();
    const path = `image/${sanitizeEntryName(image.name)}.${image.ext}`;
    this.files.set(path, image.bytes);
    this.title = image.name.replace(/\.[^.]+$/, "") || "Untitled";
    this.scenes = [{ id: "main", title: this.title, imagePath: path, width: image.width, height: image.height, regions: [] }];
    this.currentSceneId = "main";
    this.selectedId = null;
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.emit();
  }

  private uniquePath(dir: string, name: string, ext: string): string {
    const taken = new Set([...this.files.keys()].map((k) => k.toLowerCase()));
    let p = `${dir}/${sanitizeEntryName(name)}.${ext}`;
    for (let n = 2; taken.has(p.toLowerCase()); n++) p = `${dir}/${sanitizeEntryName(name)}-${n}.${ext}`;
    return p;
  }

  addScene(image: { name: string; bytes: Uint8Array; width: number; height: number; ext: string }): string {
    const path = this.uniquePath("image/scenes", image.name, image.ext);
    this.files.set(path, image.bytes);
    const ids = new Set(this.scenes.map((s) => s.id));
    let n = this.scenes.length;
    while (ids.has(`scene-${n}`)) n++;
    const id = `scene-${n}`;
    this.commit(() => {
      this.scenes.push({ id, title: image.name.replace(/\.[^.]+$/, "") || id, imagePath: path, width: image.width, height: image.height, regions: [] });
      this.currentSceneId = id;
      this.selectedId = null;
    });
    return id;
  }

  removeScene(id: string): void {
    if (id === "main") return;
    this.commit(() => {
      this.scenes = this.scenes.filter((s) => s.id !== id);
      for (const s of this.scenes) {
        for (const r of s.regions) {
          const a = r.action as { type: string; sceneId?: string } | undefined;
          if (a?.type === "goToScene" && a.sceneId === id) r.action = { type: "none" };
        }
      }
      if (this.currentSceneId === id) this.currentSceneId = "main";
      this.selectedId = null;
    });
  }

  updateScene(patch: Partial<Pick<SceneDraft, "title" | "description" | "alt">>): void {
    this.commit(() => Object.assign(this.scene, patch));
  }

  selectScene(id: string): void {
    if (!this.scenes.some((s) => s.id === id)) return;
    this.currentSceneId = id;
    this.selectedId = null;
    this.emit();
  }

  // ---------------------------------------------------------------- regions

  select(id: string | null): void {
    this.selectedId = id;
    this.emit();
  }

  addRegion(shape: Pick<Region, "shape" | "coordinates">): Region {
    const r = { id: this.newRegionId(), title: "", ...shape, action: { type: "openUrl", url: "" } } as Region;
    r.title = `Area ${r.id.replace("area", "")}`;
    this.commit(() => {
      this.scene.regions.push(r);
      this.selectedId = r.id;
    });
    return r;
  }

  updateRegion(id: string, patch: Partial<Region>): void {
    this.commit(() => {
      const r = this.scene.regions.find((x) => x.id === id);
      if (r) Object.assign(r, patch);
    });
  }

  deleteRegion(id: string | null = this.selectedId): void {
    if (!id) return;
    this.commit(() => {
      this.scene.regions = this.scene.regions.filter((r) => r.id !== id);
      if (this.selectedId === id) this.selectedId = null;
    });
  }

  /** Move a region by (dx, dy) normalised, kept inside the image. */
  moveRegion(id: string, dx: number, dy: number, asLiveStep = false): void {
    const s = this.scene;
    const i = s.regions.findIndex((r) => r.id === id);
    if (i < 0) return;
    const r = s.regions[i]!;
    const b = regionBounds(r, s.width, s.height);
    const nx = Math.min(1 - b.width, Math.max(0, b.x + dx));
    const ny = Math.min(1 - b.height, Math.max(0, b.y + dy));
    const apply = () => { s.regions[i] = transformRegion(r, b, { ...b, x: nx, y: ny }); };
    if (asLiveStep) this.live(apply); else this.commit(apply);
  }

  /** Resize a region so its bounds become `to` (clamped to the image). */
  resizeRegion(id: string, to: Rect, asLiveStep = false): void {
    const s = this.scene;
    const i = s.regions.findIndex((r) => r.id === id);
    if (i < 0) return;
    const r = s.regions[i]!;
    const b = regionBounds(r, s.width, s.height);
    const minW = 4 / s.width, minH = 4 / s.height;
    let x0 = clamp01(Math.min(to.x, to.x + to.width)), y0 = clamp01(Math.min(to.y, to.y + to.height));
    let x1 = clamp01(Math.max(to.x, to.x + to.width)), y1 = clamp01(Math.max(to.y, to.y + to.height));
    if (x1 - x0 < minW) x1 = Math.min(1, x0 + minW);
    if (y1 - y0 < minH) y1 = Math.min(1, y0 + minH);
    let target = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    if (r.shape === "circle") {
      // Keep it round: radius from the width; height follows the aspect ratio.
      const d = Math.min(target.width, (target.height * s.height) / s.width);
      target = { x: x0, y: y0, width: d, height: (d * s.width) / s.height };
    }
    const apply = () => { s.regions[i] = transformRegion(r, b, target); };
    if (asLiveStep) this.live(apply); else this.commit(apply);
  }

  duplicate(id: string | null = this.selectedId): void {
    const r = this.scene.regions.find((x) => x.id === id);
    if (r) this.pasteRegion(r);
  }

  copy(): void {
    this.clipboard = this.selected ? structuredClone(this.selected) : null;
  }

  paste(): void {
    if (this.clipboard) this.pasteRegion(this.clipboard);
  }

  private pasteRegion(src: Region): void {
    const s = this.scene;
    const b = regionBounds(src, s.width, s.height);
    const off = 0.02;
    const to = { ...b, x: Math.min(1 - b.width, b.x + off), y: Math.min(1 - b.height, b.y + off) };
    const copy = transformRegion(src, b, to);
    copy.id = this.newRegionId();
    this.commit(() => {
      s.regions.push(copy);
      this.selectedId = copy.id;
    });
  }

  /** Change drawing order: +1 forward, -1 backward, "front", "back". */
  reorder(id: string | null, where: 1 | -1 | "front" | "back"): void {
    const list = this.scene.regions;
    const i = list.findIndex((r) => r.id === id);
    if (i < 0) return;
    const j = where === "front" ? list.length - 1 : where === "back" ? 0 : Math.min(list.length - 1, Math.max(0, i + where));
    if (i === j) return;
    this.commit(() => {
      const [r] = list.splice(i, 1);
      list.splice(j, 0, r!);
    });
  }

  // ---------------------------------------------------------------- import / export

  /** Build the manifest draft + files for @limg/core's writeLimg. */
  toDraft(): { manifest: ManifestDraft; files: Record<string, Uint8Array> } {
    const toRegions = (s: SceneDraft) => s.regions.map((r) => {
      const out = withBounds(r, s.width, s.height);
      const a = out.action as { type: string } | undefined;
      if (a?.type === "none") delete out.action;
      if (out.tooltip === "") delete out.tooltip;
      if (out.description === "") delete out.description;
      return out;
    });
    const [main, ...rest] = this.scenes;
    if (!main) throw new Error("No image yet");
    const img = (s: SceneDraft) => ({ path: s.imagePath, ...(s.alt ? { alt: s.alt } : {}) });
    const manifest: ManifestDraft = {
      format: "LIMG",
      version: "1.0",
      generator: "LIMG Creator (web) 0.1",
      image: img(main),
      regions: toRegions(main),
      metadata: { title: this.title, modified: new Date().toISOString().replace(/\.\d+Z$/, "Z") },
    };
    if (rest.length) {
      manifest.scenes = rest.map((s) => ({
        id: s.id,
        title: s.title || s.id,
        ...(s.description ? { description: s.description } : {}),
        image: img(s),
        regions: toRegions(s),
      }));
    }
    const used = new Set(this.scenes.map((s) => s.imagePath));
    const files: Record<string, Uint8Array> = {};
    for (const [p, b] of this.files) if (used.has(p)) files[p] = b;
    return { manifest, files };
  }

  /** Load an existing, validated document for editing. */
  load(doc: LimgDocument): void {
    this.files.clear();
    this.scenes = doc.scenes.map((s) => {
      this.files.set(s.image.path, doc.entry(s.image.path));
      return {
        id: s.id,
        title: s.id === "main" ? (doc.manifest.metadata?.title ?? s.title) : s.title,
        ...(s.description ? { description: s.description } : {}),
        ...(s.image.alt ? { alt: s.image.alt } : {}),
        imagePath: s.image.path,
        width: s.image.width,
        height: s.image.height,
        regions: structuredClone(s.regions),
      };
    });
    this.title = doc.manifest.metadata?.title ?? "Untitled";
    this.currentSceneId = "main";
    this.selectedId = null;
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.emit();
  }
}
