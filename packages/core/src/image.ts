/**
 * Reads only image *headers*: type sniffing, pixel dimensions and JPEG EXIF
 * orientation. Never decodes pixels, so limits can be enforced before any
 * decoder sees untrusted data (SECURITY.md T6, T7).
 */
export type RasterMime = "image/jpeg" | "image/png" | "image/webp";

export interface ImageHeader {
  mime: RasterMime;
  width: number;
  height: number;
  /** EXIF orientation (1–8) if present in a JPEG APP1 segment. */
  orientation?: number;
}

const be16 = (b: Uint8Array, o: number) => (b[o]! << 8) | b[o + 1]!;
const le16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const be32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const le24 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16);
const tag = (b: Uint8Array, o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);

export function sniffMime(b: Uint8Array): RasterMime | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return "image/png";
  if (b.length >= 12 && tag(b, 0) === "RIFF" && tag(b, 8) === "WEBP") return "image/webp";
  return null;
}

/** Returns header info, or null if the header is missing or malformed. */
export function readImageHeader(b: Uint8Array): ImageHeader | null {
  const mime = sniffMime(b);
  if (mime === "image/png") {
    if (b.length < 24 || tag(b, 12) !== "IHDR") return null;
    return { mime, width: be32(b, 16), height: be32(b, 20) };
  }
  if (mime === "image/webp") return readWebp(b);
  if (mime === "image/jpeg") return readJpeg(b);
  return null;
}

function readWebp(b: Uint8Array): ImageHeader | null {
  if (b.length < 30) return null;
  const chunk = tag(b, 12);
  const d = 20;
  if (chunk === "VP8X") return { mime: "image/webp", width: le24(b, d + 4) + 1, height: le24(b, d + 7) + 1 };
  if (chunk === "VP8L") {
    if (b[d] !== 0x2f) return null;
    const bits = b[d + 1]! | (b[d + 2]! << 8) | (b[d + 3]! << 16) | (b[d + 4]! << 24);
    return { mime: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8 ") {
    if (b[d + 3] !== 0x9d || b[d + 4] !== 0x01 || b[d + 5] !== 0x2a) return null;
    return { mime: "image/webp", width: le16(b, d + 6) & 0x3fff, height: le16(b, d + 8) & 0x3fff };
  }
  return null;
}

function readJpeg(b: Uint8Array): ImageHeader | null {
  let o = 2;
  let orientation: number | undefined;
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff) return null;
    const marker = b[o + 1]!;
    if (marker === 0xff) { o++; continue; } // fill byte
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { o += 2; continue; }
    const len = be16(b, o + 2);
    if (len < 2 || o + 2 + len > b.length) return null;
    const seg = o + 4;
    if (marker === 0xe1 && len >= 16 && tag(b, seg) === "Exif" && b[seg + 4] === 0 && b[seg + 5] === 0) {
      orientation = readExifOrientation(b.subarray(seg + 6, o + 2 + len)) ?? orientation;
    }
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (len < 7) return null;
      const h: ImageHeader = { mime: "image/jpeg", width: be16(b, seg + 3), height: be16(b, seg + 1) };
      if (orientation !== undefined) h.orientation = orientation;
      return h;
    }
    if (marker === 0xda || marker === 0xd9) return null; // scan before frame header
    o += 2 + len;
  }
  return null;
}

function readExifOrientation(t: Uint8Array): number | undefined {
  if (t.length < 8) return undefined;
  const little = t[0] === 0x49 && t[1] === 0x49;
  if (!little && !(t[0] === 0x4d && t[1] === 0x4d)) return undefined;
  const r16 = (o: number) => (little ? le16(t, o) : be16(t, o));
  const r32 = (o: number) => (little ? (le16(t, o) | (le16(t, o + 2) << 16)) >>> 0 : be32(t, o));
  const ifd = r32(4);
  if (ifd + 2 > t.length) return undefined;
  const count = r16(ifd);
  for (let k = 0; k < count; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) return undefined;
    if (r16(e) === 0x0112) return r16(e + 8);
  }
  return undefined;
}
