/// Manifest validation: JSON Schema (FORMAT_SCHEMA.json) plus the semantic
/// rules of SPECIFICATION.md §11 that a schema cannot express. A port of
/// packages/core/src/validate.ts; tests check both give the same codes.
library;

import 'geometry.dart';
import 'issues.dart';
import 'limits.dart';
import 'model.dart';
import 'schema.dart';

const _eps = 1e-6;
final _rfc3339 = RegExp(
    r'^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])[Tt]([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?([Zz]|[+-]([01]\d|2[0-3]):[0-5]\d)$');
final _version = RegExp(r'^\d+\.\d+$');
final _urlPath = RegExp(r'/url$');
final _sceneIdPath = RegExp(r'^/scenes/\d+/id$');

JsonSchema? _schema;
JsonSchema get formatSchema => _schema ??= JsonSchema.format();

String _schemaCode(SchemaError e) {
  if (_urlPath.hasMatch(e.path)) return 'E040';
  if (e.keyword == 'required' && e.missingProperty == 'bounds') return 'E032';
  if (_sceneIdPath.hasMatch(e.path) && e.keyword == 'not') return 'E035';
  return 'E011';
}

/// Extra URL checks beyond the schema pattern. Returns a problem, or null.
String? checkActionUrl(String url) {
  if (url.length > 2048) return 'URL longer than 2048 characters';
  final u = Uri.tryParse(url);
  if (u == null || !u.hasScheme) return 'not an absolute URL';
  final scheme = u.scheme.toLowerCase();
  if (!const ['https', 'http', 'mailto', 'tel'].contains(scheme)) return 'scheme $scheme: is not allowed';
  if (scheme == 'https' || scheme == 'http') {
    if (u.host.isEmpty) return 'not an absolute URL';
    if (u.userInfo.isNotEmpty) return 'URL must not contain user info';
  }
  return null;
}

List<Issue> validateManifest(Object? manifest, [Limits limits = defaultLimits]) {
  final out = <Issue>[];
  void add(String code, String message, [String? where]) => out.add(Issue(code, message, where));

  final version = manifest is Map ? manifest['version'] : null;
  if (version is String && _version.hasMatch(version) && !version.startsWith('1.')) {
    add('E012', 'unsupported major version $version');
    return out;
  }

  final errors = formatSchema.validate(manifest);
  if (errors.isNotEmpty) {
    final seen = <String>{};
    for (final e in errors) {
      if ({'if', 'anyOf', 'oneOf', 'allOf'}.contains(e.keyword) && !_urlPath.hasMatch(e.path)) continue;
      final code = _schemaCode(e);
      if (!seen.add('$code${e.path}${e.message}')) continue;
      add(code, '${e.path.isEmpty ? '/' : e.path} ${e.message}', e.path.isEmpty ? '/' : e.path);
    }
    if (out.isEmpty) add('E011', 'manifest does not match FORMAT_SCHEMA.json');
    return out;
  }

  final m = manifest as Json;
  final meta = m['metadata'] as Json?;
  for (final k in const ['created', 'modified']) {
    final v = meta?[k];
    if (v is String && !_rfc3339.hasMatch(v)) add('E011', 'metadata.$k is not an RFC 3339 date-time', '/metadata/$k');
  }
  if (out.any((i) => i.code == 'E011')) return out;

  final assetList = ((m['assets'] as List?) ?? const []).cast<Json>();
  final assets = {for (final a in assetList) a['id'] as String: a};
  if (assets.length != assetList.length) add('E030', 'duplicate asset id', '/assets');

  final scenes = scenesOf(m);
  final sceneIds = [for (final s in scenes) s.id];
  if (sceneIds.toSet().length != sceneIds.length) add('E035', 'duplicate scene id', '/scenes');
  final paths = [for (final s in scenes) s.image.path];
  if (paths.toSet().length != paths.length) add('E036', 'two scenes share an image path', '/scenes');

  var totalPixels = 0, totalRegions = 0, totalPoints = 0;
  for (var j = 0; j < scenes.length; j++) {
    final s = scenes[j];
    final px = s.image.width * s.image.height;
    totalPixels += px;
    if (px > limits.maxPixelsPerImage) {
      add('E007', 'image has more than ${limits.maxPixelsPerImage} pixels', j == 0 ? '/image' : '/scenes/${j - 1}/image');
    }
    totalRegions += s.regions.length;
    if (s.regions.length > limits.maxRegionsPerScene) add('E007', 'too many regions in one scene');
    for (final r in s.regions) {
      final c = r.coordinates;
      totalPoints += ((c['points'] as List?) ?? (c['commands'] as List?) ?? const []).length;
    }
  }
  if (totalPixels > limits.maxTotalPixels) add('E007', 'total pixels $totalPixels exceed ${limits.maxTotalPixels}');
  if (totalRegions > limits.maxRegionsTotal) add('E007', 'more than ${limits.maxRegionsTotal} regions in the file');
  if (totalPoints > limits.maxPointsTotal) add('E007', 'more than ${limits.maxPointsTotal} points in the file');
  if (((m['scenes'] as List?) ?? const []).length > limits.maxScenes) add('E007', 'more than ${limits.maxScenes} scenes');

  final sceneSet = sceneIds.toSet();
  final links = {for (final id in sceneIds) id: <String>{}};
  final regionIds = <String>{};
  for (var j = 0; j < scenes.length; j++) {
    final s = scenes[j];
    final prefix = j == 0 ? '' : '/scenes/${j - 1}';
    for (var i = 0; i < s.regions.length; i++) {
      final r = s.regions[i];
      final where = '$prefix/regions/$i';
      if (!regionIds.add(r.id)) add('E030', 'duplicate region id ${r.id}', where);

      final ext = shapeExtent(r, s.image.width, s.image.height);
      if (ext != null) {
        if (ext.x < -_eps || ext.y < -_eps || ext.x + ext.width > 1 + _eps || ext.y + ext.height > 1 + _eps) {
          add('E031', 'shape extends outside the image', where);
        }
        if (ext.width <= 0 || ext.height <= 0) add('E031', 'degenerate shape', where);
        final short = s.image.width < s.image.height ? s.image.width : s.image.height;
        if (ext.width * s.image.width < 0.01 * short || ext.height * s.image.height < 0.01 * short) {
          add('W004', 'very small hot area', where);
        }
      }
      final b = r.bounds;
      if (b != null) {
        if (b.x + b.width > 1 + _eps || b.y + b.height > 1 + _eps) add('E031', 'bounds outside the image', where);
        if (ext != null &&
            (ext.x < b.x - _eps || ext.y < b.y - _eps || ext.x + ext.width > b.x + b.width + _eps || ext.y + ext.height > b.y + b.height + _eps)) {
          add('E032', 'bounds do not contain the shape', where);
        }
      }
      final icon = (r.json['style'] as Json?)?['iconAssetId'];
      if (icon is String && assets[icon]?['role'] != 'icon') add('E033', 'iconAssetId $icon is not an icon asset', where);

      final target = r.sceneTarget;
      if (target != null) {
        if (!sceneSet.contains(target)) {
          add('E034', 'goToScene target $target does not exist', where);
        } else if (target == s.id) {
          add('W008', 'goToScene points at its own scene', where);
        }
        links[s.id]!.add(target);
      }
      final url = r.url;
      if (url != null) {
        final problem = checkActionUrl(url);
        if (problem != null) {
          add('E040', problem, '$where/action/url');
        } else if (url.length >= 5 && url.substring(0, 5).toLowerCase() == 'http:') {
          add('W005', 'insecure http URL', where);
        }
      }
      if (!knownShapes.contains(r.shape)) add('W006', 'unknown shape ${r.shape}; bounds used', where);
    }
  }

  final reachable = {'main'};
  final todo = ['main'];
  while (todo.isNotEmpty) {
    for (final next in links[todo.removeLast()] ?? const <String>{}) {
      if (reachable.add(next)) todo.add(next);
    }
  }
  for (final id in sceneIds) {
    if (!reachable.contains(id)) add('W007', 'scene $id is not reachable from main');
  }

  final used = ((m['extensionsUsed'] as List?) ?? const []).cast<String>().toSet();
  final missing = ((m['extensionsRequired'] as List?) ?? const []).cast<String>().where((e) => !used.contains(e)).toList();
  if (missing.isNotEmpty) add('E050', 'extensionsRequired not in extensionsUsed: ${missing.join(', ')}');
  for (final e in used) {
    add('W006', 'extension $e is not understood by this implementation');
  }

  if ((m['image'] as Json)['alt'] == null) add('W002', 'image.alt missing', '/image');
  final known = (formatSchema.root['properties'] as Map).keys.toSet();
  for (final k in m.keys) {
    if (!known.contains(k)) add('W001', 'unknown property $k ignored', '/$k');
  }
  return out;
}
