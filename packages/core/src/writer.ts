/**
 * writeLimg: build a conforming .limg file.
 *
 * The caller supplies a manifest whose file references may omit `bytes`,
 * `sha256` and (for images) `mime`, `width`, `height`; the writer fills them
 * in from the supplied files. The result is read back with readLimg and the
 * writer throws if it is not conforming, so it never emits a bad file.
 */
import { readImageHeader } from "./image.js";
import { MIMETYPE } from "./limits.js";
import type { Manifest } from "./model.js";
import { readLimg, sha256Hex } from "./reader.js";
import { writeStrictZip, type ZipInput } from "./zip.js";

type Loose<T> = Omit<T, "bytes" | "sha256" | "width" | "height" | "mime"> &
  Partial<Pick<T & { bytes: number; sha256: string; width: number; height: number; mime: string }, "bytes" | "sha256" | "width" | "height" | "mime">>;

export type ManifestDraft = Omit<Manifest, "image" | "thumbnail" | "scenes" | "assets"> & {
  image: Loose<Manifest["image"]>;
  thumbnail?: Loose<NonNullable<Manifest["thumbnail"]>>;
  scenes?: (Omit<NonNullable<Manifest["scenes"]>[number], "image"> & { image: Loose<Manifest["image"]> })[];
  assets?: Loose<NonNullable<Manifest["assets"]>[number]>[];
};

export interface WriteInput {
  manifest: ManifestDraft;
  /** Entry path → bytes, for every image, thumbnail and asset referenced. */
  files: Record<string, Uint8Array>;
  /** DEFLATE manifest.json (default true). Images are always STORED. */
  deflateManifest?: boolean;
}

export class LimgWriteError extends Error {
  constructor(message: string, public readonly issues: unknown[] = []) {
    super(message);
  }
}

async function fill(ref: { path: string; [k: string]: unknown }, files: Record<string, Uint8Array>, isImage: boolean) {
  const data = files[ref.path];
  if (!data) throw new LimgWriteError(`no file supplied for ${ref.path}`);
  ref.bytes = data.length;
  ref.sha256 = await sha256Hex(data);
  if (isImage) {
    const h = readImageHeader(data);
    if (!h) throw new LimgWriteError(`${ref.path} is not a JPEG, PNG or WebP image`);
    if (h.orientation !== undefined && h.orientation !== 1) {
      throw new LimgWriteError(`${ref.path} has EXIF orientation ${h.orientation}; rotate the pixels first`);
    }
    ref.mime = h.mime;
    ref.width = h.width;
    ref.height = h.height;
  }
}

export async function writeLimg(input: WriteInput): Promise<Uint8Array> {
  const m = structuredClone(input.manifest) as ManifestDraft;
  const order: string[] = [];
  const use = (p: string) => {
    if (order.includes(p)) throw new LimgWriteError(`file ${p} is referenced twice`);
    order.push(p);
  };

  await fill(m.image as never, input.files, true);
  use(m.image.path);
  for (const s of m.scenes ?? []) {
    await fill(s.image as never, input.files, true);
    use(s.image.path);
  }
  if (m.thumbnail) {
    await fill(m.thumbnail as never, input.files, true);
    use(m.thumbnail.path);
  }
  for (const a of m.assets ?? []) {
    await fill(a as never, input.files, false);
    use(a.path);
  }
  const extra = Object.keys(input.files).filter((p) => !order.includes(p));
  if (extra.length) throw new LimgWriteError(`files not referenced by the manifest: ${extra.join(", ")}`);

  const enc = new TextEncoder();
  const entries: ZipInput[] = [
    { name: "mimetype", data: enc.encode(MIMETYPE) },
    { name: "manifest.json", data: enc.encode(JSON.stringify(m, null, 2) + "\n"), deflate: input.deflateManifest ?? true },
    ...order.map((name) => ({ name, data: input.files[name]! })),
  ];
  const bytes = writeStrictZip(entries);

  const check = await readLimg(bytes);
  if (!check.ok) {
    throw new LimgWriteError(`result is not a conforming LIMG file: ${check.errors.map((e) => `${e.code} ${e.message}`).join("; ")}`, check.errors);
  }
  return bytes;
}
