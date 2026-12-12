import { KNOWN_SHAPES, type PathCommand, type Region } from "@limg/core";

const NS = "http://www.w3.org/2000/svg";

/** SVG path data for a LIMG path, in image pixels. */
export function pathData(commands: PathCommand[], w: number, h: number): string {
  return commands
    .map((c) => {
      const [op, ...n] = c as [string, ...number[]];
      return op + n.map((v, i) => (i % 2 === 0 ? v * w : v * h).toFixed(2)).join(" ");
    })
    .join(" ");
}

/** An SVG element for a region, in image-pixel coordinates (viewBox 0 0 w h). */
export function regionElement(doc: Document, region: Region, w: number, h: number): SVGElement {
  const c = region.coordinates as Record<string, any>;
  const el = (tag: string, attrs: Record<string, string | number>) => {
    const e = doc.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    return e;
  };
  const shape = KNOWN_SHAPES.has(region.shape) ? region.shape : "unknown";
  switch (shape) {
    case "rectangle":
      return el("rect", { x: c.x * w, y: c.y * h, width: c.width * w, height: c.height * h });
    case "circle":
      return el("circle", { cx: c.cx * w, cy: c.cy * h, r: c.r * w });
    case "ellipse":
      return el("ellipse", { cx: c.cx * w, cy: c.cy * h, rx: c.rx * w, ry: c.ry * h });
    case "polygon":
      return el("polygon", {
        points: (c.points as [number, number][]).map(([x, y]) => `${x * w},${y * h}`).join(" "),
        "fill-rule": c.fillRule ?? "nonzero",
      });
    case "path":
      return el("path", { d: pathData(c.commands, w, h), "fill-rule": c.fillRule ?? "nonzero" });
    default: {
      const b = region.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
      return el("rect", { x: b.x * w, y: b.y * h, width: b.width * w, height: b.height * h });
    }
  }
}

export function svgRoot(doc: Document, w: number, h: number): SVGSVGElement {
  const svg = doc.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("preserveAspectRatio", "none");
  return svg;
}

export interface LinkInfo {
  kind: "web" | "email" | "phone";
  /** What to show the user: full URL, address or number. */
  display: string;
  /** Host for web links, in Punycode (ASCII) form. */
  host?: string;
  insecure: boolean;
}

/** Describe a URL for the confirmation sheet (SECURITY.md §4). */
export function describeLink(url: string): LinkInfo {
  const u = new URL(url);
  if (u.protocol === "mailto:") return { kind: "email", display: decodeURIComponent(u.pathname), insecure: false };
  if (u.protocol === "tel:") return { kind: "phone", display: decodeURIComponent(u.pathname), insecure: false };
  // URL.href already serialises IDN hosts as Punycode.
  return { kind: "web", display: u.href, host: u.hostname, insecure: u.protocol === "http:" };
}
