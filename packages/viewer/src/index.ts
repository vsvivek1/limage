/**
 * Embeddable LIMG viewer.
 *
 *   const result = await LIMG.open(file);          // File | Blob | ArrayBuffer | Uint8Array | URL string
 *   const viewer = await LIMG.render(container, file);
 *   const links  = await LIMG.getLinks(file);
 */
import { getLinks as coreLinks, readLimg, type Issue, type LimgDocument, type ReadResult } from "@limg/core";
import { VIEWER_CSS } from "./styles.js";
import { LimgViewer, type ViewerOptions } from "./viewer.js";

export { LimgViewer, type ViewerOptions } from "./viewer.js";
export { describeLink, regionElement, pathData, svgRoot, type LinkInfo } from "./svg.js";
export * from "./transform.js";

export type Source = File | Blob | ArrayBuffer | Uint8Array | string | LimgDocument;

/** Plain-language explanations for the most common errors. */
const FRIENDLY: Partial<Record<Issue["code"], string>> = {
  E001: "This is not a LIMG file.",
  E002: "This file is not a LIMG file, or it is damaged.",
  E006: "This file is damaged (checksum mismatch).",
  E007: "This file is too large or too complex to open safely.",
  E012: "This file needs a newer LIMG viewer.",
  E021: "This file has been changed or damaged since it was made.",
};

function isDocument(s: Source): s is LimgDocument {
  return typeof s === "object" && s !== null && "manifest" in s && "scenes" in s;
}

async function toBytes(source: Exclude<Source, LimgDocument>): Promise<Uint8Array> {
  if (typeof source === "string") {
    // Only fetched because the caller explicitly asked to load this URL.
    const res = await fetch(source, { credentials: "omit" });
    if (!res.ok) throw new Error(`Could not load ${source}: HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  return new Uint8Array(await source.arrayBuffer());
}

/** Read and validate a LIMG file. Never throws for invalid files; see `ok` and `errors`. */
export async function open(source: Exclude<Source, LimgDocument>): Promise<ReadResult> {
  return readLimg(await toBytes(source));
}

/** Describe validation errors in plain language. */
export function explain(errors: Issue[]): string {
  const first = errors[0];
  if (!first) return "";
  return FRIENDLY[first.code] ?? "This LIMG file is not valid.";
}

/** Render a LIMG file into `container`. Shows an error message instead if the file is invalid. */
export async function render(container: HTMLElement, source: Source, options: ViewerOptions = {}): Promise<LimgViewer | null> {
  let doc: LimgDocument;
  if (isDocument(source)) doc = source;
  else {
    const r = await open(source);
    if (!r.ok || !r.document) {
      renderError(container, r.errors);
      return null;
    }
    doc = r.document;
  }
  return new LimgViewer(container, doc, options);
}

export function renderError(container: HTMLElement, errors: Issue[]): void {
  const root = container.shadowRoot ?? container.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = VIEWER_CSS;
  const box = document.createElement("div");
  box.className = "limg";
  const err = document.createElement("div");
  err.className = "error";
  err.setAttribute("role", "alert");
  const p = document.createElement("p");
  p.textContent = explain(errors);
  const ul = document.createElement("ul");
  for (const e of errors.slice(0, 5)) {
    const li = document.createElement("li");
    const code = document.createElement("code");
    code.textContent = e.code;
    li.append(code, ` ${e.message}`);
    ul.append(li);
  }
  err.append(p, ul);
  box.append(err);
  root.replaceChildren(style, box);
}

/** All links in a file or document. */
export async function getLinks(source: Source) {
  if (isDocument(source)) return coreLinks(source);
  const r = await open(source);
  if (!r.ok || !r.document) throw new Error(`Invalid LIMG file: ${r.errors.map((e) => e.code).join(", ")}`);
  return coreLinks(r.document);
}

export const LIMG = { open, render, getLinks, explain };
export default LIMG;
