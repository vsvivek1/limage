/** Default limits from SPECIFICATION.md section 10.1. Readers may lower them. */
export interface Limits {
  maxFileBytes: number;
  maxEntries: number;
  maxTotalUncompressed: number;
  maxEntryUncompressed: number;
  maxDeflateRatio: number;
  maxManifestBytes: number;
  maxPixelsPerImage: number;
  maxTotalPixels: number;
  maxScenes: number;
  maxRegionsPerScene: number;
  maxRegionsTotal: number;
  maxPointsTotal: number;
  maxJsonDepth: number;
}

const MiB = 1024 * 1024;

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  maxFileBytes: 256 * MiB,
  maxEntries: 1024,
  maxTotalUncompressed: 256 * MiB,
  maxEntryUncompressed: 128 * MiB,
  maxDeflateRatio: 100,
  maxManifestBytes: 1 * MiB,
  maxPixelsPerImage: 100_000_000,
  maxTotalPixels: 500_000_000,
  maxScenes: 256,
  maxRegionsPerScene: 1000,
  maxRegionsTotal: 10000,
  maxPointsTotal: 100000,
  maxJsonDepth: 32,
});

export const MIMETYPE = "application/vnd.limg";
