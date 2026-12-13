import { readImageHeader } from "@limg/core";

export interface ImportedImage {
  name: string;
  bytes: Uint8Array;
  width: number;
  height: number;
  ext: "jpg" | "png" | "webp";
}

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
const MAX_PIXELS = 100_000_000;

/**
 * Read a JPG/PNG/WebP file. Images with an EXIF rotation are re-encoded
 * upright (the spec requires pixels stored in display orientation), which
 * also drops their other EXIF metadata such as GPS location.
 */
export async function importImage(file: File): Promise<ImportedImage> {
  let bytes = new Uint8Array(await file.arrayBuffer());
  let header = readImageHeader(bytes);
  if (!header) throw new Error(`${file.name} is not a JPG, PNG or WebP image.`);
  if (header.width * header.height > MAX_PIXELS) throw new Error(`${file.name} is larger than 100 megapixels.`);
  if (header.orientation !== undefined && header.orientation !== 1) {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("Could not re-encode image"))), "image/jpeg", 0.92));
    bytes = new Uint8Array(await blob.arrayBuffer());
    header = readImageHeader(bytes)!;
  }
  return { name: file.name, bytes, width: header.width, height: header.height, ext: EXT[header.mime] };
}
