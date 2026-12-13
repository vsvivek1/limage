/// Default limits from SPECIFICATION.md section 10.1. Readers may lower them.
class Limits {
  const Limits({
    this.maxFileBytes = 256 * _mib,
    this.maxEntries = 1024,
    this.maxTotalUncompressed = 256 * _mib,
    this.maxEntryUncompressed = 128 * _mib,
    this.maxDeflateRatio = 100,
    this.maxManifestBytes = 1 * _mib,
    this.maxPixelsPerImage = 100000000,
    this.maxTotalPixels = 500000000,
    this.maxScenes = 256,
    this.maxRegionsPerScene = 1000,
    this.maxRegionsTotal = 10000,
    this.maxPointsTotal = 100000,
    this.maxJsonDepth = 32,
  });

  static const _mib = 1024 * 1024;

  final int maxFileBytes;
  final int maxEntries;
  final int maxTotalUncompressed;
  final int maxEntryUncompressed;
  final int maxDeflateRatio;
  final int maxManifestBytes;
  final int maxPixelsPerImage;
  final int maxTotalPixels;
  final int maxScenes;
  final int maxRegionsPerScene;
  final int maxRegionsTotal;
  final int maxPointsTotal;
  final int maxJsonDepth;
}

const defaultLimits = Limits();
const limgMimetype = 'application/vnd.limg';
