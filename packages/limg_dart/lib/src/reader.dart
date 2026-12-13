/// readLimg: open and fully validate a .limg file (SPECIFICATION.md §3–§11).
/// Never performs network access. Never decodes pixels.
library;

import 'dart:typed_data';

import 'package:crypto/crypto.dart' as crypto;

import 'image_header.dart';
import 'issues.dart';
import 'json_strict.dart';
import 'limits.dart';
import 'model.dart';
import 'validate.dart';
import 'zip.dart';

String sha256Hex(List<int> data) => crypto.sha256.convert(data).toString();

class LimgDocument {
  LimgDocument._(this.manifest, this.scenes, this._zip, this._referenced)
      : _byId = {for (final s in scenes) s.id: s};

  final Json manifest;
  final List<LimgScene> scenes;
  final StrictZip _zip;
  final Set<String> _referenced;
  final Map<String, LimgScene> _byId;

  /// Bytes of a referenced entry (already hash-verified).
  Uint8List entry(String path) {
    if (!_referenced.contains(path)) throw ArgumentError('not a referenced entry: $path');
    return _zip.read(path);
  }

  LimgScene? scene(String id) => _byId[id];

  String get title => ((manifest['metadata'] as Json?)?['title'] as String?) ?? scenes.first.title;
}

class ReadResult {
  ReadResult(this.issues, [LimgDocument? document])
      : errors = issues.where((i) => i.isError).toList(),
        warnings = issues.where((i) => !i.isError).toList() {
    this.document = errors.isEmpty ? document : null;
  }

  final List<Issue> issues;
  final List<Issue> errors;
  final List<Issue> warnings;
  late final LimgDocument? document;
  bool get ok => errors.isEmpty;
}

ReadResult readLimg(Uint8List file, {Limits limits = defaultLimits}) {
  final issues = <Issue>[];
  final StrictZip zip;
  final Object? manifest;
  try {
    zip = readStrictZip(file, limits);
    final mEntry = zip.byName['manifest.json']!;
    if (mEntry.size > limits.maxManifestBytes) {
      return ReadResult([Issue('E007', 'manifest.json larger than ${limits.maxManifestBytes} bytes')]);
    }
    // Every entry's CRC is checked, including ones we will not use.
    for (final e in zip.entries) {
      zip.read(e.name);
    }
    manifest = parseStrictJson(decodeUtf8Strict(zip.read('manifest.json')), limits.maxJsonDepth);
  } on FatalIssue catch (e) {
    return ReadResult([e.issue]);
  }

  issues.addAll(validateManifest(manifest, limits));
  if (issues.any((i) => i.isError)) return ReadResult(issues);
  final m = manifest as Json;

  final referenced = <String, ({int bytes, String sha256, String where, ({String mime, int width, int height})? image})>{};
  final scenes = scenesOf(m);
  for (var j = 0; j < scenes.length; j++) {
    final im = scenes[j].image;
    referenced[im.path] = (
      bytes: im.bytes,
      sha256: im.sha256,
      where: j == 0 ? '/image' : '/scenes/${j - 1}/image',
      image: (mime: im.mime, width: im.width, height: im.height),
    );
  }
  if (m['thumbnail'] case final Json t) {
    final im = ImageRef(t);
    referenced[im.path] = (bytes: im.bytes, sha256: im.sha256, where: '/thumbnail', image: (mime: im.mime, width: im.width, height: im.height));
  }
  final assets = ((m['assets'] as List?) ?? const []).cast<Json>();
  for (var i = 0; i < assets.length; i++) {
    final a = assets[i];
    referenced[a['path'] as String] = (
      bytes: (a['bytes'] as num).toInt(),
      sha256: a['sha256'] as String,
      where: '/assets/$i',
      image: a['role'] == 'icon' ? (mime: a['mime'] as String, width: 0, height: 0) : null,
    );
  }

  for (final MapEntry(key: path, value: ref) in referenced.entries) {
    if (!zip.byName.containsKey(path)) {
      issues.add(Issue('E020', 'referenced entry $path is missing', ref.where));
      continue;
    }
    final data = zip.read(path);
    if (data.length != ref.bytes || sha256Hex(data) != ref.sha256) {
      issues.add(Issue('E021', 'size or SHA-256 of $path does not match the manifest', ref.where));
      continue;
    }
    final img = ref.image;
    if (img != null) {
      final sniffed = sniffMime(data);
      if (sniffed != img.mime) {
        issues.add(Issue('E023', '$path is ${sniffed ?? 'not a supported image'}, manifest says ${img.mime}', ref.where));
        continue;
      }
      final h = readImageHeader(data);
      if (h == null) {
        issues.add(Issue('E023', '$path has an unreadable image header', ref.where));
        continue;
      }
      if (img.width != 0 && (h.width != img.width || h.height != img.height)) {
        issues.add(Issue('E024', '$path is ${h.width}x${h.height}, manifest says ${img.width}x${img.height}', ref.where));
      }
      if (h.width * h.height > limits.maxPixelsPerImage) {
        issues.add(Issue('E007', '$path exceeds the pixel limit', ref.where));
      }
      if (h.orientation != null && h.orientation != 1) {
        issues.add(Issue('W003', '$path has EXIF orientation ${h.orientation}; it is ignored', ref.where));
      }
    }
  }

  for (final e in zip.entries) {
    if (e.name == 'mimetype' || e.name == 'manifest.json' || e.name.startsWith('META-INF/')) continue;
    if (!referenced.containsKey(e.name)) issues.add(Issue('E022', 'entry ${e.name} is not referenced by the manifest', e.name));
  }

  return ReadResult(issues, LimgDocument._(m, scenes, zip, referenced.keys.toSet()));
}
