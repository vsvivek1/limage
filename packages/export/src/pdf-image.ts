/**
 * Turn a scene image into a PDF image XObject without a canvas, where the
 * format allows it:
 * - JPEG (gray or RGB): embedded as-is (DCTDecode).
 * - PNG, 8-bit, not interlaced: gray/RGB/palette embedded with the PNG
 *   predictor; images with alpha are unfiltered and split into colour +
 *   soft mask.
 * Anything else (WebP, CMYK JPEG, 16-bit or interlaced PNG) needs the
 * caller's `rasterize` hook (the web app uses a canvas).
 */
import { unzlibSync, zlibSync } from "fflate";

export interface PdfImage {
  width: number;
  height: number;
  /** Dictionary entries (without << >>), excluding /Length. */
  dict: string;
  data: Uint8Array;
  smask?: { dict: string; data: Uint8Array };
}

const be16 = (b: Uint8Array, o: number) => (b[o]! << 8) | b[o + 1]!;
const be32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

export function jpegImage(b: Uint8Array): PdfImage | null {
  let o = 2;
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff) return null;
    const m = b[o + 1]!;
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { o += 2; continue; }
    const len = be16(b, o + 2);
    // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const bits = b[o + 4]!;
      const height = be16(b, o + 5), width = be16(b, o + 7), comps = b[o + 9]!;
      if (bits !== 8 || (comps !== 1 && comps !== 3)) return null;
      const cs = comps === 1 ? "/DeviceGray" : "/DeviceRGB";
      return { width, height, data: b, dict: `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode` };
    }
    o += 2 + len;
  }
  return null;
}

function paeth(a: number, b: number, c: number) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Undo PNG row filters (8-bit samples). */
function unfilter(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array {
  const stride = width * bpp;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1, dst = y * stride, prev = dst - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[dst + x - bpp]! : 0;
      const up = y > 0 ? out[prev + x]! : 0;
      const c = x >= bpp && y > 0 ? out[prev + x - bpp]! : 0;
      const v = raw[src + x]!;
      out[dst + x] = (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + up : f === 3 ? v + ((a + up) >> 1) : v + paeth(a, up, c)) & 0xff;
      if (f > 4) throw new Error("bad PNG filter");
    }
  }
  return out;
}

export function pngImage(b: Uint8Array): PdfImage | null {
  let o = 8;
  let width = 0, height = 0, depth = 0, type = -1, interlace = 0;
  let plte: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (o + 8 <= b.length) {
    const len = be32(b, o), t = ascii(b, o + 4, 4), d = b.subarray(o + 8, o + 8 + len);
    if (t === "IHDR") { width = be32(d, 0); height = be32(d, 4); depth = d[8]!; type = d[9]!; interlace = d[12]!; }
    else if (t === "PLTE") plte = d;
    else if (t === "IDAT") idat.push(d);
    else if (t === "IEND") break;
    o += 12 + len;
  }
  if (depth !== 8 || interlace !== 0 || idat.length === 0) return null;
  const total = idat.reduce((n, c) => n + c.length, 0);
  const z = new Uint8Array(total);
  let p = 0;
  for (const c of idat) { z.set(c, p); p += c.length; }
  const head = `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 8`;
  if (type === 0 || type === 2 || type === 3) {
    const colors = type === 2 ? 3 : 1;
    let cs = type === 2 ? "/DeviceRGB" : "/DeviceGray";
    if (type === 3) {
      if (!plte) return null;
      const hex = [...plte].map((v) => v.toString(16).padStart(2, "0")).join("");
      cs = `[/Indexed /DeviceRGB ${plte.length / 3 - 1} <${hex}>]`;
    }
    return { width, height, data: z, dict: `${head} /ColorSpace ${cs} /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent 8 /Columns ${width} >>` };
  }
  if (type === 4 || type === 6) {
    const bpp = type === 6 ? 4 : 2, colors = bpp - 1;
    const px = unfilter(unzlibSync(z), width, height, bpp);
    const color = new Uint8Array(width * height * colors), alpha = new Uint8Array(width * height);
    for (let i = 0, j = 0, k = 0; i < px.length; i += bpp) {
      for (let c = 0; c < colors; c++) color[j++] = px[i + c]!;
      alpha[k++] = px[i + colors]!;
    }
    return {
      width, height,
      data: zlibSync(color),
      dict: `${head} /ColorSpace ${colors === 3 ? "/DeviceRGB" : "/DeviceGray"} /Filter /FlateDecode`,
      smask: { data: zlibSync(alpha), dict: `${head} /ColorSpace /DeviceGray /Filter /FlateDecode` },
    };
  }
  return null;
}

export function nativePdfImage(bytes: Uint8Array, mime: string): PdfImage | null {
  if (mime === "image/jpeg") return jpegImage(bytes);
  if (mime === "image/png") return pngImage(bytes);
  return null;
}
