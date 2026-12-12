/** TypeScript view of manifest.json (SPECIFICATION.md §5–§8). */
export interface ImageRef {
  path: string;
  mime: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
  bytes: number;
  sha256: string;
}

export interface PrimaryImage extends ImageRef {
  alt?: string;
  longDescription?: string;
  encoding?: { quality?: number; lossless?: boolean; colorSpace?: string };
}

export interface Rect { x: number; y: number; width: number; height: number }

export type PathCommand =
  | ["M", number, number]
  | ["L", number, number]
  | ["Q", number, number, number, number]
  | ["C", number, number, number, number, number, number]
  | ["Z"];

export type FillRule = "nonzero" | "evenodd";

export interface RegionBase {
  id: string;
  title: string;
  description?: string;
  tooltip?: string;
  bounds?: Rect;
  action?: Action;
  style?: { indicator?: "none" | "outline" | "fill" | "icon"; color?: string; iconAssetId?: string };
  extensions?: Record<string, object>;
}

export type Region = RegionBase &
  (
    | { shape: "rectangle"; coordinates: Rect }
    | { shape: "circle"; coordinates: { cx: number; cy: number; r: number } }
    | { shape: "ellipse"; coordinates: { cx: number; cy: number; rx: number; ry: number } }
    | { shape: "polygon"; coordinates: { points: [number, number][]; fillRule?: FillRule } }
    | { shape: "path"; coordinates: { commands: PathCommand[]; fillRule?: FillRule } }
    | { shape: string & {}; coordinates: Record<string, unknown> }
  );

export type Action =
  | { type: "openUrl"; url: string }
  | { type: "showInfo" }
  | { type: "goToScene"; sceneId: string }
  | { type: "none" }
  | { type: string & {}; [k: string]: unknown };

export interface Asset {
  id: string;
  path: string;
  mime: string;
  bytes: number;
  sha256: string;
  role: "icon" | "media" | "metadata" | "other";
}

export interface Scene {
  id: string;
  title: string;
  description?: string;
  image: PrimaryImage;
  regions: Region[];
  extensions?: Record<string, object>;
}

export interface Manifest {
  format: "LIMG";
  version: string;
  lang?: string;
  generator?: string;
  image: PrimaryImage;
  regions: Region[];
  scenes?: Scene[];
  thumbnail?: ImageRef;
  assets?: Asset[];
  metadata?: {
    title?: string;
    description?: string;
    author?: { name?: string; url?: string; email?: string };
    created?: string;
    modified?: string;
    license?: string;
    copyright?: string;
    keywords?: string[];
  };
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  extensions?: Record<string, object>;
}

/** A scene as used by viewers: `main` is the top-level image and regions. */
export interface ResolvedScene {
  id: string;
  title: string;
  description?: string;
  image: PrimaryImage;
  regions: Region[];
}

export function scenesOf(m: Manifest): ResolvedScene[] {
  const main: ResolvedScene = {
    id: "main",
    title: m.metadata?.title ?? m.image.alt ?? "Main",
    image: m.image,
    regions: m.regions,
  };
  return [main, ...(m.scenes ?? []).map((s) => ({ ...s }))];
}
