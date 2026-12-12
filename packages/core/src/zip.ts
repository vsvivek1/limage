/**
 * Strict reader and writer for the LIMG ZIP Profile (SPECIFICATION.md §4).
 *
 * The reader rejects every ZIP feature the profile forbids instead of trying
 * to recover, because lenient ZIP parsing is how parser differentials become
 * exploits. It never writes anything to disk.
 */
import { deflateSync, inflateSync } from "fflate";
import { crc32 } from "./crc32.js";
import { fatal } from "./issues.js";
import { DEFAULT_LIMITS, type Limits, MIMETYPE } from "./limits.js";

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const EOCD_SIZE = 22;

/** Entry-name grammar from SPECIFICATION.md §4.3. */
export const ENTRY_NAME_RE =
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}){0,7}$/;

export interface ZipEntry {
  name: string;
  method: 0 | 8;
  crc32: number;
  compressedSize: number;
  size: number;
  /** Offset of the entry's data (after the local header). */
  dataOffset: number;
  localExtraLength: number;
}

export interface StrictZip {
  entries: ZipEntry[];
  byName: Map<string, ZipEntry>;
  /** Returns the entry's bytes after bounded inflate and CRC check. */
  read(name: string): Uint8Array;
}

function u16(b: Uint8Array, o: number): number {
  return b[o]! | (b[o + 1]! << 8);
}
function u32(b: Uint8Array, o: number): number {
  return (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
}

function ascii(b: Uint8Array): string | null {
  let s = "";
  for (const c of b) {
    if (c < 0x20 || c > 0x7e) return null;
    s += String.fromCharCode(c);
  }
  return s;
}

const FORBIDDEN_EXTRA = new Map<number, string>([
  [0x0001, "ZIP64 extra field"],
  [0x0017, "strong encryption extra field"],
  [0x9901, "AES encryption extra field"],
]);

function checkExtra(extra: Uint8Array, name: string): void {
  let o = 0;
  while (o + 4 <= extra.length) {
    const id = u16(extra, o);
    const len = u16(extra, o + 2);
    const what = FORBIDDEN_EXTRA.get(id);
    if (what) fatal("E004", `${what} is not allowed`, name);
    o += 4 + len;
  }
  if (o !== extra.length) fatal("E004", "malformed extra field", name);
}

export function readStrictZip(file: Uint8Array, limits: Limits = DEFAULT_LIMITS): StrictZip {
  if (file.length > limits.maxFileBytes) fatal("E007", `file larger than ${limits.maxFileBytes} bytes`);
  if (file.length < LOCAL_HEADER + EOCD_SIZE || u32(file, 0) !== SIG_LOCAL) {
    fatal("E001", "not a ZIP file (no local file header at offset 0)");
  }

  // EOCD must be the last 22 bytes: empty archive comment, no trailing data.
  const eocd = file.length - EOCD_SIZE;
  if (u32(file, eocd) !== SIG_EOCD) {
    fatal("E004", "end-of-central-directory record is not the last 22 bytes (comment or trailing data)");
  }
  const diskNo = u16(file, eocd + 4);
  const cdDisk = u16(file, eocd + 6);
  const entriesOnDisk = u16(file, eocd + 8);
  const totalEntries = u16(file, eocd + 10);
  const cdSize = u32(file, eocd + 12);
  const cdOffset = u32(file, eocd + 16);
  if (diskNo !== 0 || cdDisk !== 0 || entriesOnDisk !== totalEntries) fatal("E004", "multi-disk archives are not allowed");
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) fatal("E004", "ZIP64 is not allowed");
  if (cdOffset + cdSize !== eocd) fatal("E004", "central directory does not end at the EOCD record");
  if (totalEntries > limits.maxEntries) fatal("E007", `more than ${limits.maxEntries} entries`);

  // Central directory.
  const entries: ZipEntry[] = [];
  const seenLower = new Set<string>();
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (p + CENTRAL_HEADER > eocd || u32(file, p) !== SIG_CENTRAL) fatal("E004", "malformed central directory");
    const flags = u16(file, p + 8);
    const method = u16(file, p + 10);
    const crc = u32(file, p + 16);
    const csize = u32(file, p + 20);
    const usize = u32(file, p + 24);
    const nameLen = u16(file, p + 28);
    const extraLen = u16(file, p + 30);
    const commentLen = u16(file, p + 32);
    const diskStart = u16(file, p + 34);
    const localOffset = u32(file, p + 42);
    const end = p + CENTRAL_HEADER + nameLen + extraLen + commentLen;
    if (end > eocd) fatal("E004", "central directory entry overruns the directory");
    const name = ascii(file.subarray(p + CENTRAL_HEADER, p + CENTRAL_HEADER + nameLen));
    const where = name ?? `entry #${i}`;

    if (flags & 0x0001 || flags & 0x0040 || flags & 0x2000) fatal("E004", "encrypted entries are not allowed", where);
    if (flags & 0x0008) fatal("E004", "data descriptors are not allowed", where);
    if (method !== 0 && method !== 8) fatal("E004", `compression method ${method} is not allowed`, where);
    if (csize === 0xffffffff || usize === 0xffffffff || localOffset === 0xffffffff) fatal("E004", "ZIP64 is not allowed", where);
    if (diskStart !== 0) fatal("E004", "multi-disk archives are not allowed", where);
    checkExtra(file.subarray(p + CENTRAL_HEADER + nameLen, p + CENTRAL_HEADER + nameLen + extraLen), where);

    if (name !== null && name.endsWith("/")) fatal("E004", "directory entries are not allowed", where);
    if (name === null || nameLen > 255 || !ENTRY_NAME_RE.test(name)) fatal("E005", "invalid entry name", where);
    const lower = name.toLowerCase();
    if (seenLower.has(lower)) fatal("E005", "duplicate entry name (case-insensitive)", where);
    seenLower.add(lower);

    if (usize > limits.maxEntryUncompressed) fatal("E007", "entry too large", where);
    total += usize;
    if (total > limits.maxTotalUncompressed) fatal("E007", "total uncompressed size too large");
    if (method === 8 && usize > Math.max(csize, 1) * limits.maxDeflateRatio) fatal("E007", "compression ratio too high", where);
    if (method === 0 && csize !== usize) fatal("E004", "stored entry with different sizes", where);

    entries.push({ name, method, crc32: crc, compressedSize: csize, size: usize, dataOffset: localOffset, localExtraLength: 0 });
    p = end;
  }
  if (p !== eocd) fatal("E004", "central directory size does not match its entries");

  // Required order: mimetype first, manifest.json second.
  const first = entries[0];
  if (!first || first.name !== "mimetype") fatal("E002", "first entry must be 'mimetype'");
  if (entries[1]?.name !== "manifest.json") fatal("E003", "second entry must be 'manifest.json'");

  // Local headers: contiguous, in central-directory order, matching.
  let expected = 0;
  for (const e of entries) {
    const lo = e.dataOffset;
    if (lo !== expected) fatal("E004", "entries overlap, are out of order, or have gaps", e.name);
    if (lo + LOCAL_HEADER > cdOffset || u32(file, lo) !== SIG_LOCAL) fatal("E004", "missing local file header", e.name);
    const lflags = u16(file, lo + 6);
    const lmethod = u16(file, lo + 8);
    const lcrc = u32(file, lo + 14);
    const lcsize = u32(file, lo + 18);
    const lusize = u32(file, lo + 22);
    const lnameLen = u16(file, lo + 26);
    const lextraLen = u16(file, lo + 28);
    const lname = ascii(file.subarray(lo + LOCAL_HEADER, lo + LOCAL_HEADER + lnameLen));
    if (lflags & 0x0009 || lflags & 0x0040) fatal("E004", "local header uses encryption or data descriptor", e.name);
    if (lname !== e.name || lmethod !== e.method || lcrc !== e.crc32 || lcsize !== e.compressedSize || lusize !== e.size) {
      fatal("E004", "local header does not match central directory", e.name);
    }
    checkExtra(file.subarray(lo + LOCAL_HEADER + lnameLen, lo + LOCAL_HEADER + lnameLen + lextraLen), e.name);
    e.localExtraLength = lextraLen;
    e.dataOffset = lo + LOCAL_HEADER + lnameLen + lextraLen;
    expected = e.dataOffset + e.compressedSize;
    if (expected > cdOffset) fatal("E004", "entry data overruns the central directory", e.name);
  }
  if (expected !== cdOffset) fatal("E004", "unexplained bytes before the central directory");

  const byName = new Map(entries.map((e) => [e.name, e]));

  const read = (name: string): Uint8Array => {
    const e = byName.get(name);
    if (!e) fatal("E020", "entry not found", name);
    const raw = file.subarray(e.dataOffset, e.dataOffset + e.compressedSize);
    let data: Uint8Array;
    if (e.method === 0) {
      data = raw;
    } else {
      try {
        // Output buffer is one byte larger than declared, so overlong
        // streams are detected without unbounded allocation.
        data = inflateSync(raw, { out: new Uint8Array(e.size + 1) });
      } catch {
        fatal("E006", "corrupt DEFLATE data", name);
      }
      if (data.length !== e.size) fatal("E006", "decompressed size does not match header", name);
    }
    if (crc32(data) !== e.crc32) fatal("E006", "CRC-32 mismatch", name);
    return data;
  };

  // mimetype entry rules (§4.2).
  if (first.method !== 0 || first.localExtraLength !== 0) fatal("E002", "'mimetype' must be stored with no extra field");
  const mt = read("mimetype");
  if (ascii(mt) !== MIMETYPE) fatal("E002", `'mimetype' must contain exactly ${MIMETYPE}`);

  return { entries, byName, read };
}

export interface ZipInput {
  name: string;
  data: Uint8Array;
  /** DEFLATE this entry (default false: STORED). */
  deflate?: boolean;
}

/**
 * Writes a profile-conforming ZIP. Entries are written in the order given;
 * callers must put `mimetype` first and `manifest.json` second.
 * Timestamps are fixed (1980-01-01) so output is reproducible.
 */
export function writeStrictZip(inputs: ZipInput[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  for (const input of inputs) {
    if (!ENTRY_NAME_RE.test(input.name)) throw new Error(`invalid entry name: ${input.name}`);
    const name = enc.encode(input.name);
    const method = input.deflate ? 8 : 0;
    const body = input.deflate ? deflateSync(input.data, { level: 6 }) : input.data;
    const crc = crc32(input.data);
    const local = new Uint8Array(LOCAL_HEADER + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, SIG_LOCAL, true);
    lv.setUint16(4, method ? 20 : 10, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, DOS_DATE, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, input.data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, LOCAL_HEADER);

    const cd = new Uint8Array(CENTRAL_HEADER + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, SIG_CENTRAL, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, method ? 20 : 10, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, DOS_DATE, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, input.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cd.set(name, CENTRAL_HEADER);

    parts.push(local, body);
    central.push(cd);
    offset += local.length + body.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(EOCD_SIZE);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, SIG_EOCD, true);
  ev.setUint16(8, inputs.length, true);
  ev.setUint16(10, inputs.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + EOCD_SIZE);
  let o = 0;
  for (const part of [...parts, ...central, eocd]) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}
