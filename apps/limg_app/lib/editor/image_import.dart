import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:limg/limg.dart';

import 'editor_model.dart';

class ImportError implements Exception {
  ImportError(this.message);
  final String message;
  @override
  String toString() => message;
}

const maxImportPixels = 100000000;

/// Prepares a picture for a LIMG file.
///
/// JPEG, PNG and WebP without rotation metadata are kept byte for byte.
/// Anything else that macOS can decode (HEIC, TIFF, GIF, rotated JPEGs…)
/// is decoded and re-encoded as PNG with the rotation applied, because
/// LIMG coordinates refer to the stored pixels (SPECIFICATION.md §6).
Future<ImportedImage> importImage(String name, Uint8List bytes) async {
  final h = readImageHeader(bytes);
  if (h != null && h.width * h.height > maxImportPixels) {
    throw ImportError('This picture is too large (${h.width}×${h.height}). The limit is 100 megapixels.');
  }
  if (h != null && (h.orientation == null || h.orientation == 1)) {
    final ext = switch (h.mime) { 'image/jpeg' => 'jpg', 'image/png' => 'png', _ => 'webp' };
    return ImportedImage(name: name, bytes: bytes, width: h.width, height: h.height, ext: ext);
  }
  final buffer = await ui.ImmutableBuffer.fromUint8List(bytes);
  final ui.ImageDescriptor desc;
  try {
    desc = await ui.ImageDescriptor.encoded(buffer);
  } catch (_) {
    throw ImportError('This file is not a picture this Mac can open.');
  }
  if (desc.width * desc.height > maxImportPixels) {
    throw ImportError('This picture is too large (${desc.width}×${desc.height}). The limit is 100 megapixels.');
  }
  final codec = await desc.instantiateCodec();
  final frame = await codec.getNextFrame();
  final img = frame.image;
  final png = await img.toByteData(format: ui.ImageByteFormat.png);
  final out = ImportedImage(name: name, bytes: png!.buffer.asUint8List(), width: img.width, height: img.height, ext: 'png');
  img.dispose();
  codec.dispose();
  desc.dispose();
  return out;
}
