/// Reads only image *headers*: type sniffing, pixel dimensions and JPEG EXIF
/// orientation. Never decodes pixels, so limits can be enforced before any
/// decoder sees untrusted data (SECURITY.md T6, T7).
library;

import 'dart:typed_data';

class ImageHeader {
  const ImageHeader(this.mime, this.width, this.height, [this.orientation]);
  final String mime;
  final int width;
  final int height;

  /// EXIF orientation (1–8) if present in a JPEG APP1 segment.
  final int? orientation;
}

int _be16(Uint8List b, int o) => (b[o] << 8) | b[o + 1];
int _le16(Uint8List b, int o) => b[o] | (b[o + 1] << 8);
int _be32(Uint8List b, int o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) & 0xffffffff;
int _le24(Uint8List b, int o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
String _tag(Uint8List b, int o) => String.fromCharCodes(b, o, o + 4);

const _png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

String? sniffMime(Uint8List b) {
  if (b.length >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff) return 'image/jpeg';
  if (b.length >= 8 && List.generate(8, (i) => b[i] == _png[i]).every((x) => x)) return 'image/png';
  if (b.length >= 12 && _tag(b, 0) == 'RIFF' && _tag(b, 8) == 'WEBP') return 'image/webp';
  return null;
}

/// Header info, or null if the header is missing or malformed.
ImageHeader? readImageHeader(Uint8List b) {
  final mime = sniffMime(b);
  if (mime == 'image/png') {
    if (b.length < 24 || _tag(b, 12) != 'IHDR') return null;
    return ImageHeader(mime!, _be32(b, 16), _be32(b, 20));
  }
  if (mime == 'image/webp') return _readWebp(b);
  if (mime == 'image/jpeg') return _readJpeg(b);
  return null;
}

ImageHeader? _readWebp(Uint8List b) {
  if (b.length < 30) return null;
  final chunk = _tag(b, 12);
  const d = 20;
  if (chunk == 'VP8X') return ImageHeader('image/webp', _le24(b, d + 4) + 1, _le24(b, d + 7) + 1);
  if (chunk == 'VP8L') {
    if (b[d] != 0x2f) return null;
    final bits = b[d + 1] | (b[d + 2] << 8) | (b[d + 3] << 16) | (b[d + 4] << 24);
    return ImageHeader('image/webp', (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
  }
  if (chunk == 'VP8 ') {
    if (b[d + 3] != 0x9d || b[d + 4] != 0x01 || b[d + 5] != 0x2a) return null;
    return ImageHeader('image/webp', _le16(b, d + 6) & 0x3fff, _le16(b, d + 8) & 0x3fff);
  }
  return null;
}

ImageHeader? _readJpeg(Uint8List b) {
  var o = 2;
  int? orientation;
  while (o + 4 <= b.length) {
    if (b[o] != 0xff) return null;
    final marker = b[o + 1];
    if (marker == 0xff) {
      o++;
      continue;
    }
    if (marker == 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker == 0x01) {
      o += 2;
      continue;
    }
    final len = _be16(b, o + 2);
    if (len < 2 || o + 2 + len > b.length) return null;
    final seg = o + 4;
    if (marker == 0xe1 && len >= 16 && _tag(b, seg) == 'Exif' && b[seg + 4] == 0 && b[seg + 5] == 0) {
      orientation = _exifOrientation(Uint8List.sublistView(b, seg + 6, o + 2 + len)) ?? orientation;
    }
    final isSof = marker >= 0xc0 && marker <= 0xcf && marker != 0xc4 && marker != 0xc8 && marker != 0xcc;
    if (isSof) {
      if (len < 7) return null;
      return ImageHeader('image/jpeg', _be16(b, seg + 3), _be16(b, seg + 1), orientation);
    }
    if (marker == 0xda || marker == 0xd9) return null;
    o += 2 + len;
  }
  return null;
}

int? _exifOrientation(Uint8List t) {
  if (t.length < 8) return null;
  final little = t[0] == 0x49 && t[1] == 0x49;
  if (!little && !(t[0] == 0x4d && t[1] == 0x4d)) return null;
  int r16(int o) => little ? _le16(t, o) : _be16(t, o);
  int r32(int o) => little ? (_le16(t, o) | (_le16(t, o + 2) << 16)) : _be32(t, o);
  final ifd = r32(4);
  if (ifd + 2 > t.length) return null;
  final count = r16(ifd);
  for (var k = 0; k < count; k++) {
    final e = ifd + 2 + k * 12;
    if (e + 12 > t.length) return null;
    if (r16(e) == 0x0112) return r16(e + 8);
  }
  return null;
}
