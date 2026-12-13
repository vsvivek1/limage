/// writeLimg: build a conforming .limg file.
///
/// File references in the manifest draft may omit `bytes`, `sha256` and (for
/// images) `mime`, `width`, `height`; the writer fills them in from [files].
/// The result is read back with [readLimg] and the writer throws if it is
/// not conforming, so it never emits a bad file.
library;

import 'dart:convert';
import 'dart:typed_data';

import 'image_header.dart';
import 'limits.dart';
import 'model.dart';
import 'reader.dart';
import 'zip.dart';

class LimgWriteError implements Exception {
  LimgWriteError(this.message, [this.issues = const []]);
  final String message;
  final List<Object> issues;
  @override
  String toString() => 'LimgWriteError: $message';
}

Object? _deepCopy(Object? v) => switch (v) {
      Map m => {for (final e in m.entries) e.key as String: _deepCopy(e.value)},
      List l => [for (final x in l) _deepCopy(x)],
      _ => v,
    };

void _fill(Json ref, Map<String, Uint8List> files, bool isImage) {
  final path = ref['path'] as String;
  final data = files[path];
  if (data == null) throw LimgWriteError('no file supplied for $path');
  ref['bytes'] = data.length;
  ref['sha256'] = sha256Hex(data);
  if (isImage) {
    final h = readImageHeader(data);
    if (h == null) throw LimgWriteError('$path is not a JPEG, PNG or WebP image');
    if (h.orientation != null && h.orientation != 1) {
      throw LimgWriteError('$path has EXIF orientation ${h.orientation}; rotate the pixels first');
    }
    ref['mime'] = h.mime;
    ref['width'] = h.width;
    ref['height'] = h.height;
  }
}

Uint8List writeLimg(Json manifestDraft, Map<String, Uint8List> files, {bool deflateManifest = true}) {
  final m = _deepCopy(manifestDraft) as Json;
  final order = <String>[];
  void use(String p) {
    if (order.contains(p)) throw LimgWriteError('file $p is referenced twice');
    order.add(p);
  }

  _fill(m['image'] as Json, files, true);
  use((m['image'] as Json)['path'] as String);
  for (final s in ((m['scenes'] as List?) ?? const []).cast<Json>()) {
    _fill(s['image'] as Json, files, true);
    use((s['image'] as Json)['path'] as String);
  }
  if (m['thumbnail'] case final Json t) {
    _fill(t, files, true);
    use(t['path'] as String);
  }
  for (final a in ((m['assets'] as List?) ?? const []).cast<Json>()) {
    _fill(a, files, false);
    use(a['path'] as String);
  }
  final extra = files.keys.where((p) => !order.contains(p)).toList();
  if (extra.isNotEmpty) throw LimgWriteError('files not referenced by the manifest: ${extra.join(', ')}');

  final bytes = writeStrictZip([
    ZipInput('mimetype', Uint8List.fromList(ascii.encode(limgMimetype))),
    ZipInput('manifest.json', Uint8List.fromList(utf8.encode('${const JsonEncoder.withIndent('  ').convert(m)}\n')), deflate: deflateManifest),
    for (final name in order) ZipInput(name, files[name]!),
  ]);

  final check = readLimg(bytes);
  if (!check.ok) {
    throw LimgWriteError('result is not a conforming LIMG file: ${check.errors.join('; ')}', check.errors);
  }
  return bytes;
}
