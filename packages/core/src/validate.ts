/**
 * Manifest validation: JSON Schema (FORMAT_SCHEMA.json) plus the semantic
 * rules of SPECIFICATION.md §11 that a schema cannot express.
 */
import type { ErrorObject } from "ajv";
import { FORMAT_SCHEMA } from "./format-schema.js";
// Precompiled at build time (scripts/sync-schema.mjs): no eval at runtime,
// so it runs under a strict Content-Security-Policy.
import validateSchema from "./schema-validator.js";
import { KNOWN_SHAPES, shapeExtent } from "./geometry.js";
import type { Issue } from "./issues.js";
import { DEFAULT_LIMITS, type Limits } from "./limits.js";
import { scenesOf, type Manifest, type Region } from "./model.js";

const EPS = 1e-6;
const RFC3339 =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])[Tt]([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?([Zz]|[+-]([01]\d|2[0-3]):[0-5]\d)$/;


function schemaCode(e: ErrorObject): Issue["code"] {
  const path = e.instancePath;
  if (/\/url$/.test(path)) return "E040";
  if (e.keyword === "required" && (e.params as { missingProperty?: string }).missingProperty === "bounds") return "E032";
  if (/^\/scenes\/\d+\/id$/.test(path) && e.keyword === "not") return "E035";
  return "E011";
}

/** Extra URL checks beyond the schema regex, using the WHATWG URL parser. */
export function checkActionUrl(url: string): string | null {
  if (url.length > 2048) return "URL longer than 2048 characters";
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "not an absolute URL";
  }
  if (!["https:", "http:", "mailto:", "tel:"].includes(u.protocol)) return `scheme ${u.protocol} is not allowed`;
  if ((u.protocol === "https:" || u.protocol === "http:") && (u.username !== "" || u.password !== "")) {
    return "URL must not contain user info";
  }
  return null;
}

export function validateManifest(manifest: unknown, limits: Limits = DEFAULT_LIMITS): Issue[] {
  const out: Issue[] = [];
  const add = (code: Issue["code"], message: string, where?: string) =>
    out.push(where === undefined ? { code, message } : { code, message, where });

  const version = (manifest as { version?: unknown } | null)?.version;
  if (typeof version === "string" && /^\d+\.\d+$/.test(version) && !version.startsWith("1.")) {
    add("E012", `unsupported major version ${version}`);
    return out;
  }

  if (!validateSchema(manifest)) {
    const seen = new Set<string>();
    for (const e of validateSchema.errors ?? []) {
      // anyOf/oneOf/if produce wrapper errors; keep one per path + code.
      if (e.keyword === "if" || e.keyword === "anyOf" || e.keyword === "oneOf" || e.keyword === "allOf") {
        if (!/\/url$/.test(e.instancePath)) continue;
      }
      const code = schemaCode(e);
      const key = `${code}${e.instancePath}${e.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      add(code, `${e.instancePath || "/"} ${e.message ?? "is invalid"}`, e.instancePath || "/");
    }
    if (out.length === 0) add("E011", "manifest does not match FORMAT_SCHEMA.json");
    return out;
  }

  const m = manifest as Manifest;
  for (const k of ["created", "modified"] as const) {
    const v = m.metadata?.[k];
    if (v !== undefined && !RFC3339.test(v)) add("E011", `metadata.${k} is not an RFC 3339 date-time`, `/metadata/${k}`);
  }
  if (out.some((i) => i.code === "E011")) return out;
  const assets = new Map((m.assets ?? []).map((a) => [a.id, a]));
  if (assets.size !== (m.assets ?? []).length) add("E030", "duplicate asset id", "/assets");

  const scenes = scenesOf(m);
  const sceneIds = scenes.map((s) => s.id);
  if (new Set(sceneIds).size !== sceneIds.length) add("E035", "duplicate scene id", "/scenes");
  const paths = scenes.map((s) => s.image.path);
  if (new Set(paths).size !== paths.length) add("E036", "two scenes share an image path", "/scenes");

  let totalPixels = 0;
  let totalRegions = 0;
  let totalPoints = 0;
  scenes.forEach((s, j) => {
    const px = s.image.width * s.image.height;
    totalPixels += px;
    if (px > limits.maxPixelsPerImage) add("E007", `image has more than ${limits.maxPixelsPerImage} pixels`, j ? `/scenes/${j - 1}/image` : "/image");
    totalRegions += s.regions.length;
    if (s.regions.length > limits.maxRegionsPerScene) add("E007", "too many regions in one scene");
    for (const r of s.regions) {
      const c = r.coordinates as { points?: unknown[]; commands?: unknown[] };
      totalPoints += c.points?.length ?? c.commands?.length ?? 0;
    }
  });
  if (totalPixels > limits.maxTotalPixels) add("E007", `total pixels ${totalPixels} exceed ${limits.maxTotalPixels}`);
  if (totalRegions > limits.maxRegionsTotal) add("E007", `more than ${limits.maxRegionsTotal} regions in the file`);
  if (totalPoints > limits.maxPointsTotal) add("E007", `more than ${limits.maxPointsTotal} points in the file`);
  if ((m.scenes ?? []).length > limits.maxScenes) add("E007", `more than ${limits.maxScenes} scenes`);

  const sceneSet = new Set(sceneIds);
  const links = new Map<string, Set<string>>(sceneIds.map((id) => [id, new Set()]));
  const regionIds = new Set<string>();
  scenes.forEach((s, j) => {
    const prefix = j === 0 ? "" : `/scenes/${j - 1}`;
    s.regions.forEach((r: Region, i) => {
      const where = `${prefix}/regions/${i}`;
      if (regionIds.has(r.id)) add("E030", `duplicate region id ${r.id}`, where);
      regionIds.add(r.id);

      const ext = shapeExtent(r, s.image.width, s.image.height);
      if (ext) {
        if (ext.x < -EPS || ext.y < -EPS || ext.x + ext.width > 1 + EPS || ext.y + ext.height > 1 + EPS) {
          add("E031", "shape extends outside the image", where);
        }
        if (ext.width <= 0 || ext.height <= 0) add("E031", "degenerate shape", where);
        const short = Math.min(s.image.width, s.image.height);
        if (ext.width * s.image.width < 0.01 * short || ext.height * s.image.height < 0.01 * short) {
          add("W004", "very small hot area", where);
        }
      }
      const b = r.bounds;
      if (b) {
        if (b.x + b.width > 1 + EPS || b.y + b.height > 1 + EPS) add("E031", "bounds outside the image", where);
        if (ext && (ext.x < b.x - EPS || ext.y < b.y - EPS || ext.x + ext.width > b.x + b.width + EPS || ext.y + ext.height > b.y + b.height + EPS)) {
          add("E032", "bounds do not contain the shape", where);
        }
      }
      const icon = r.style?.iconAssetId;
      if (icon !== undefined && assets.get(icon)?.role !== "icon") add("E033", `iconAssetId ${icon} is not an icon asset`, where);

      const a = r.action as { type: string; url?: string; sceneId?: string } | undefined;
      if (a?.type === "goToScene" && a.sceneId !== undefined) {
        if (!sceneSet.has(a.sceneId)) add("E034", `goToScene target ${a.sceneId} does not exist`, where);
        else if (a.sceneId === s.id) add("W008", "goToScene points at its own scene", where);
        links.get(s.id)!.add(a.sceneId);
      }
      if (a?.type === "openUrl" && typeof a.url === "string") {
        const problem = checkActionUrl(a.url);
        if (problem) add("E040", problem, `${where}/action/url`);
        else if (a.url.slice(0, 5).toLowerCase() === "http:") add("W005", "insecure http URL", where);
      }
      if (!KNOWN_SHAPES.has(r.shape)) add("W006", `unknown shape ${r.shape}; bounds used`, where);
    });
  });

  const reachable = new Set(["main"]);
  const todo = ["main"];
  while (todo.length) {
    for (const next of links.get(todo.pop()!) ?? []) {
      if (!reachable.has(next)) {
        reachable.add(next);
        todo.push(next);
      }
    }
  }
  for (const id of sceneIds) if (!reachable.has(id)) add("W007", `scene ${id} is not reachable from main`);

  const used = new Set(m.extensionsUsed ?? []);
  const missing = (m.extensionsRequired ?? []).filter((e) => !used.has(e));
  if (missing.length) add("E050", `extensionsRequired not in extensionsUsed: ${missing.join(", ")}`);
  for (const e of used) add("W006", `extension ${e} is not understood by this implementation`);

  if (m.image.alt === undefined) add("W002", "image.alt missing", "/image");
  const known = new Set(Object.keys((FORMAT_SCHEMA as { properties: object }).properties));
  for (const k of Object.keys(m)) if (!known.has(k)) add("W001", `unknown property ${k} ignored`, `/${k}`);
  return out;
}
