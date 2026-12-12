/**
 * readLimg: open and fully validate a .limg file (SPECIFICATION.md §3–§11).
 * Never performs network access. Never decodes pixels.
 */
import { readImageHeader, sniffMime } from "./image.js";
import { FatalIssue, isError, type Issue } from "./issues.js";
import { decodeUtf8Strict, parseStrictJson } from "./json.js";
import { DEFAULT_LIMITS, type Limits } from "./limits.js";
import { scenesOf, type Manifest, type ResolvedScene } from "./model.js";
import { validateManifest } from "./validate.js";
import { readStrictZip, type StrictZip } from "./zip.js";

export interface ReadOptions {
  limits?: Partial<Limits>;
}

export interface LimgDocument {
  manifest: Manifest;
  scenes: ResolvedScene[];
  /** Bytes of a referenced entry (already hash-verified). */
  entry(path: string): Uint8Array;
  scene(id: string): ResolvedScene | undefined;
}

export interface ReadResult {
  ok: boolean;
  issues: Issue[];
  errors: Issue[];
  warnings: Issue[];
  document?: LimgDocument;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function result(issues: Issue[], document?: LimgDocument): ReadResult {
  const errors = issues.filter(isError);
  const r: ReadResult = { ok: errors.length === 0, issues, errors, warnings: issues.filter((i) => !isError(i)) };
  if (r.ok && document) r.document = document;
  return r;
}

export async function readLimg(file: Uint8Array, options: ReadOptions = {}): Promise<ReadResult> {
  const limits: Limits = { ...DEFAULT_LIMITS, ...options.limits };
  const issues: Issue[] = [];
  let zip: StrictZip;
  let manifest: unknown;
  try {
    zip = readStrictZip(file, limits);
    const mEntry = zip.byName.get("manifest.json")!;
    if (mEntry.size > limits.maxManifestBytes) {
      return result([{ code: "E007", message: `manifest.json larger than ${limits.maxManifestBytes} bytes` }]);
    }
    // Every entry's CRC is checked, including ones we will not use.
    for (const e of zip.entries) zip.read(e.name);
    manifest = parseStrictJson(decodeUtf8Strict(zip.read("manifest.json")), limits.maxJsonDepth);
  } catch (e) {
    if (e instanceof FatalIssue) return result([e.issue]);
    throw e;
  }

  issues.push(...validateManifest(manifest, limits));
  if (issues.some(isError)) return result(issues);
  const m = manifest as Manifest;

  // Cross-check manifest against container contents.
  const referenced = new Map<string, { bytes: number; sha256: string; where: string; image?: { mime: string; width: number; height: number } }>();
  const scenes = scenesOf(m);
  scenes.forEach((s, j) => {
    referenced.set(s.image.path, { ...s.image, where: j === 0 ? "/image" : `/scenes/${j - 1}/image`, image: s.image });
  });
  if (m.thumbnail) referenced.set(m.thumbnail.path, { ...m.thumbnail, where: "/thumbnail", image: m.thumbnail });
  (m.assets ?? []).forEach((a, i) => {
    const ref = { bytes: a.bytes, sha256: a.sha256, where: `/assets/${i}` } as const;
    referenced.set(a.path, a.role === "icon" ? { ...ref, image: { mime: a.mime, width: 0, height: 0 } } : ref);
  });

  for (const [path, ref] of referenced) {
    if (!zip.byName.has(path)) {
      issues.push({ code: "E020", message: `referenced entry ${path} is missing`, where: ref.where });
      continue;
    }
    const data = zip.read(path);
    if (data.length !== ref.bytes || (await sha256Hex(data)) !== ref.sha256) {
      issues.push({ code: "E021", message: `size or SHA-256 of ${path} does not match the manifest`, where: ref.where });
      continue;
    }
    if (ref.image) {
      const sniffed = sniffMime(data);
      if (sniffed !== ref.image.mime) {
        issues.push({ code: "E023", message: `${path} is ${sniffed ?? "not a supported image"}, manifest says ${ref.image.mime}`, where: ref.where });
        continue;
      }
      const header = readImageHeader(data);
      if (!header) {
        issues.push({ code: "E023", message: `${path} has an unreadable image header`, where: ref.where });
        continue;
      }
      if (ref.image.width && (header.width !== ref.image.width || header.height !== ref.image.height)) {
        issues.push({ code: "E024", message: `${path} is ${header.width}x${header.height}, manifest says ${ref.image.width}x${ref.image.height}`, where: ref.where });
      }
      if (header.width * header.height > limits.maxPixelsPerImage) {
        issues.push({ code: "E007", message: `${path} exceeds the pixel limit`, where: ref.where });
      }
      if (header.orientation !== undefined && header.orientation !== 1) {
        issues.push({ code: "W003", message: `${path} has EXIF orientation ${header.orientation}; it is ignored`, where: ref.where });
      }
    }
  }

  for (const e of zip.entries) {
    if (e.name === "mimetype" || e.name === "manifest.json" || e.name.startsWith("META-INF/")) continue;
    if (!referenced.has(e.name)) issues.push({ code: "E022", message: `entry ${e.name} is not referenced by the manifest`, where: e.name });
  }

  const byId = new Map(scenes.map((s) => [s.id, s]));
  const doc: LimgDocument = {
    manifest: m,
    scenes,
    entry(path) {
      if (!referenced.has(path)) throw new Error(`not a referenced entry: ${path}`);
      return zip.read(path);
    },
    scene: (id) => byId.get(id),
  };
  return result(issues, doc);
}

/** All URL links in a document, across scenes, in document order. */
export function getLinks(doc: LimgDocument): { sceneId: string; regionId: string; title: string; url: string }[] {
  const out: { sceneId: string; regionId: string; title: string; url: string }[] = [];
  for (const s of doc.scenes) {
    for (const r of s.regions) {
      const a = r.action as { type: string; url?: string } | undefined;
      if (a?.type === "openUrl" && a.url) out.push({ sceneId: s.id, regionId: r.id, title: r.title, url: a.url });
    }
  }
  return out;
}
