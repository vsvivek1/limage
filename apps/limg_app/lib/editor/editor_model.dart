/// Editor model for the LIMG maker: pure data + commands with undo/redo.
/// No widgets here, so it is unit-tested directly. Port of the web
/// creator's model (apps/web/src/creator/model.ts).
library;

import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:limg/limg.dart';

typedef RegionJson = Map<String, Object?>;

class SceneDraft {
  SceneDraft({
    required this.id,
    required this.title,
    required this.imagePath,
    required this.width,
    required this.height,
    List<RegionJson>? regions,
    this.description,
    this.alt,
  }) : regions = regions ?? [];

  String id;
  String title;
  String? description;
  String? alt;
  String imagePath;
  int width;
  int height;
  List<RegionJson> regions;

  SceneDraft copy() => SceneDraft(
        id: id,
        title: title,
        description: description,
        alt: alt,
        imagePath: imagePath,
        width: width,
        height: height,
        regions: [for (final r in regions) deepCopy(r) as RegionJson],
      );
}

class ImportedImage {
  const ImportedImage({required this.name, required this.bytes, required this.width, required this.height, required this.ext});
  final String name;
  final Uint8List bytes;
  final int width;
  final int height;
  final String ext;
}

class _Snapshot {
  _Snapshot(this.title, this.scenes, this.sceneId, this.selectedId);
  final String title;
  final List<SceneDraft> scenes;
  final String sceneId;
  final String? selectedId;
}

const undoLimit = 200;
double round6(double v) => (v * 1e6).roundToDouble() / 1e6;
double clamp01(double v) => v < 0 ? 0 : (v > 1 ? 1 : v);

Object? deepCopy(Object? v) => switch (v) {
      Map m => <String, Object?>{for (final e in m.entries) e.key as String: deepCopy(e.value)},
      List l => [for (final x in l) deepCopy(x)],
      _ => v,
    };

double _n(Object? v) => (v as num).toDouble();

/// Axis-aligned bounds of any region (normalised).
Rect regionBounds(RegionJson r, int w, int h) =>
    shapeExtent(Region(r), w, h) ?? Region(r).bounds ?? const Rect(0, 0, 0, 0);

/// Map a region from one bounding box to another (move or resize).
RegionJson transformRegion(RegionJson r, Rect from, Rect to) {
  final sx = from.width > 0 ? to.width / from.width : 1.0;
  final sy = from.height > 0 ? to.height / from.height : 1.0;
  double x(Object? v) => round6(to.x + (_n(v) - from.x) * sx);
  double y(Object? v) => round6(to.y + (_n(v) - from.y) * sy);
  final c = r['coordinates'] as Map<String, Object?>;
  final out = deepCopy(r) as RegionJson;
  switch (r['shape']) {
    case 'rectangle':
      out['coordinates'] = {'x': x(c['x']), 'y': y(c['y']), 'width': round6(_n(c['width']) * sx), 'height': round6(_n(c['height']) * sy)};
    case 'circle':
      out['coordinates'] = {'cx': x(c['cx']), 'cy': y(c['cy']), 'r': round6(_n(c['r']) * sx)};
    case 'ellipse':
      out['coordinates'] = {'cx': x(c['cx']), 'cy': y(c['cy']), 'rx': round6(_n(c['rx']) * sx), 'ry': round6(_n(c['ry']) * sy)};
    case 'polygon':
      out['coordinates'] = {
        ...c,
        'points': [for (final p in c['points'] as List) [x((p as List)[0]), y(p[1])]],
      };
    case 'path':
      out['coordinates'] = {
        ...c,
        'commands': [
          for (final cmd in (c['commands'] as List).cast<List>())
            [cmd[0], for (var i = 1; i < cmd.length; i++) (i.isOdd ? x(cmd[i]) : y(cmd[i]))],
        ],
      };
  }
  return out;
}

/// Exact extent of a path in normalised units, using the curves' true
/// extremes (where the derivative is zero), not a flattened approximation.
/// Validators may sample curves differently; exact bounds satisfy them all.
Rect? exactPathExtent(List commands) {
  var x0 = double.infinity, y0 = double.infinity, x1 = double.negativeInfinity, y1 = double.negativeInfinity;
  void add(double x, double y) {
    x0 = math.min(x0, x);
    y0 = math.min(y0, y);
    x1 = math.max(x1, x);
    y1 = math.max(y1, y);
  }

  // Roots in (0, 1) of the derivative of a 1-D quadratic / cubic Bezier.
  List<double> quadT(double a, double b, double c) {
    final d = a - 2 * b + c;
    return d == 0 ? const [] : [(a - b) / d].where((t) => t > 0 && t < 1).toList();
  }

  List<double> cubicT(double a, double b, double c, double d) {
    final qa = -a + 3 * b - 3 * c + d, qb = 2 * (a - 2 * b + c), qc = b - a;
    if (qa.abs() < 1e-12) return qb == 0 ? const [] : [-qc / qb].where((t) => t > 0 && t < 1).toList();
    final disc = qb * qb - 4 * qa * qc;
    if (disc < 0) return const [];
    final r = math.sqrt(disc);
    return [(-qb + r) / (2 * qa), (-qb - r) / (2 * qa)].where((t) => t > 0 && t < 1).toList();
  }

  var px = 0.0, py = 0.0;
  for (final c in commands.cast<List>()) {
    final v = [for (final n in c.skip(1)) _n(n)];
    switch (c[0]) {
      case 'M' || 'L':
        px = v[0];
        py = v[1];
        add(px, py);
      case 'Q':
        double q(double a, double b, double cc, double t) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * cc;
        for (final t in [...quadT(px, v[0], v[2]), ...quadT(py, v[1], v[3])]) {
          add(q(px, v[0], v[2], t), q(py, v[1], v[3], t));
        }
        px = v[2];
        py = v[3];
        add(px, py);
      case 'C':
        double cu(double a, double b, double cc, double d, double t) {
          final u = 1 - t;
          return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * cc + t * t * t * d;
        }
        for (final t in [...cubicT(px, v[0], v[2], v[4]), ...cubicT(py, v[1], v[3], v[5])]) {
          add(cu(px, v[0], v[2], v[4], t), cu(py, v[1], v[3], v[5], t));
        }
        px = v[4];
        py = v[5];
        add(px, py);
    }
  }
  return x0.isFinite ? Rect(x0, y0, x1 - x0, y1 - y0) : null;
}

/// Fill in `bounds` for non-rectangles (required by the spec), rounded
/// outward so they always contain the shape.
RegionJson withBounds(RegionJson r, int w, int h) {
  final out = deepCopy(r) as RegionJson;
  if (r['shape'] == 'rectangle') {
    out.remove('bounds');
    return out;
  }
  final e = r['shape'] == 'path'
      ? exactPathExtent((r['coordinates'] as Map)['commands'] as List)
      : shapeExtent(Region(r), w, h);
  if (e != null) {
    final x0 = clamp01((e.x * 1e6).floorToDouble() / 1e6), y0 = clamp01((e.y * 1e6).floorToDouble() / 1e6);
    final x1 = math.min(1.0, ((e.x + e.width) * 1e6).ceilToDouble() / 1e6), y1 = math.min(1.0, ((e.y + e.height) * 1e6).ceilToDouble() / 1e6);
    out['bounds'] = {'x': x0, 'y': y0, 'width': round6(x1 - x0), 'height': round6(y1 - y0)};
  }
  return out;
}

typedef P = (double, double);

/// Ramer–Douglas–Peucker simplification (points in pixels).
List<P> simplify(List<P> points, double tolerance) {
  if (points.length < 3) return points;
  final a = points.first, b = points.last;
  var maxD = -1.0;
  var idx = 0;
  final len = math.sqrt(math.pow(b.$1 - a.$1, 2) + math.pow(b.$2 - a.$2, 2));
  for (var i = 1; i < points.length - 1; i++) {
    final p = points[i];
    final d = len == 0
        ? math.sqrt(math.pow(p.$1 - a.$1, 2) + math.pow(p.$2 - a.$2, 2))
        : ((b.$1 - a.$1) * (a.$2 - p.$2) - (a.$1 - p.$1) * (b.$2 - a.$2)).abs() / len;
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD <= tolerance) return [a, b];
  final left = simplify(points.sublist(0, idx + 1), tolerance);
  return [...left.sublist(0, left.length - 1), ...simplify(points.sublist(idx), tolerance)];
}

/// A freehand stroke (normalised points) as a closed `path` shape.
List<List<Object>> freeformCommands(List<P> points, int w, int h) {
  final px = [for (final (x, y) in points) (x * w, y * h)];
  final s = [for (final (x, y) in simplify(px, 1.5)) (round6(clamp01(x / w)), round6(clamp01(y / h)))];
  return [
    ['M', s.first.$1, s.first.$2],
    for (final (x, y) in s.skip(1)) ['L', x, y],
    ['Z'],
  ];
}

String sanitizeEntryName(String name) {
  var base = name.toLowerCase().replaceFirst(RegExp(r'\.[a-z0-9]+$'), '').replaceAll(RegExp(r'[^a-z0-9._-]+'), '-');
  base = base.replaceFirst(RegExp(r'^[^a-z0-9]+'), '');
  if (base.length > 60) base = base.substring(0, 60);
  return base.isEmpty ? 'image' : base;
}

class EditorModel extends ChangeNotifier {
  String title = 'Untitled';
  List<SceneDraft> scenes = [];
  final Map<String, Uint8List> files = {};
  String currentSceneId = 'main';
  String? selectedId;
  bool dirty = false;
  final List<_Snapshot> _undo = [];
  final List<_Snapshot> _redo = [];
  RegionJson? _clipboard;

  bool get hasImage => scenes.isNotEmpty;
  SceneDraft get scene => scenes.firstWhere((s) => s.id == currentSceneId, orElse: () => scenes.first);
  RegionJson? get selected {
    for (final r in scene.regions) {
      if (r['id'] == selectedId) return r;
    }
    return null;
  }

  bool get canUndo => _undo.isNotEmpty;
  bool get canRedo => _redo.isNotEmpty;

  Set<String> allRegionIds() => {for (final s in scenes) for (final r in s.regions) r['id'] as String};

  String newRegionId() {
    final used = allRegionIds();
    var n = used.length + 1;
    while (used.contains('area$n')) {
      n++;
    }
    return 'area$n';
  }

  /// Problems that would stop saving.
  List<String> regionProblems(RegionJson r) {
    final out = <String>[];
    if ((r['title'] as String? ?? '').trim().isEmpty) out.add('Add a title (it is read out by screen readers).');
    final a = r['action'] as Map?;
    if (a?['type'] == 'openUrl') {
      final url = a?['url'] as String? ?? '';
      final p = url.isEmpty ? 'empty' : checkActionUrl(url);
      if (p != null) out.add(url.isEmpty ? 'Enter a link (https://, mailto: or tel:).' : 'Link: $p.');
      // The schema is stricter than the URL parser (e.g. no spaces).
      if (url.isNotEmpty && p == null && RegExp(r'\s').hasMatch(url)) out.add('Link: must not contain spaces.');
    }
    if (a?['type'] == 'goToScene' && !scenes.any((s) => s.id == a?['sceneId'])) out.add('Choose a scene to go to.');
    return out;
  }

  /// First problem in the whole document, with where it is.
  String? firstProblem() {
    for (final s in scenes) {
      for (final r in s.regions) {
        final p = regionProblems(r);
        if (p.isNotEmpty) return '“${r['title']}” in ${s.title}: ${p.first}';
      }
    }
    return null;
  }

  // ------------------------------------------------------------ history

  _Snapshot _snapshot() => _Snapshot(title, [for (final s in scenes) s.copy()], currentSceneId, selectedId);

  /// Apply a change as one undoable step.
  void commit(void Function() mutate) {
    _undo.add(_snapshot());
    if (_undo.length > undoLimit) _undo.removeAt(0);
    _redo.clear();
    mutate();
    dirty = true;
    notifyListeners();
  }

  /// Change without a new undo step (live drag); call [beginLive] first.
  void live(void Function() mutate) {
    mutate();
    dirty = true;
    notifyListeners();
  }

  /// Start of a drag: records one undo step for the whole drag.
  void beginLive() {
    _undo.add(_snapshot());
    if (_undo.length > undoLimit) _undo.removeAt(0);
    _redo.clear();
  }

  void _restore(_Snapshot s) {
    title = s.title;
    scenes = s.scenes;
    currentSceneId = scenes.any((x) => x.id == s.sceneId) ? s.sceneId : (scenes.isEmpty ? 'main' : scenes.first.id);
    selectedId = s.selectedId;
    if (selected == null) selectedId = null;
    dirty = true;
    notifyListeners();
  }

  void undo() {
    if (_undo.isEmpty) return;
    _redo.add(_snapshot());
    _restore(_undo.removeLast());
  }

  void redo() {
    if (_redo.isEmpty) return;
    _undo.add(_snapshot());
    _restore(_redo.removeLast());
  }

  // ------------------------------------------------------------ images and scenes

  /// Start a new document with this image as the main scene.
  void reset(ImportedImage image) {
    files.clear();
    final path = 'image/${sanitizeEntryName(image.name)}.${image.ext}';
    files[path] = image.bytes;
    final t = image.name.replaceFirst(RegExp(r'\.[^.]+$'), '');
    title = t.isEmpty ? 'Untitled' : t;
    scenes = [SceneDraft(id: 'main', title: title, imagePath: path, width: image.width, height: image.height)];
    currentSceneId = 'main';
    selectedId = null;
    _undo.clear();
    _redo.clear();
    dirty = false;
    notifyListeners();
  }

  String _uniquePath(String dir, String name, String ext) {
    final taken = {for (final k in files.keys) k.toLowerCase()};
    var p = '$dir/${sanitizeEntryName(name)}.$ext';
    for (var n = 2; taken.contains(p.toLowerCase()); n++) {
      p = '$dir/${sanitizeEntryName(name)}-$n.$ext';
    }
    return p;
  }

  String addScene(ImportedImage image) {
    final path = _uniquePath('image/scenes', image.name, image.ext);
    files[path] = image.bytes;
    final ids = {for (final s in scenes) s.id};
    var n = scenes.length;
    while (ids.contains('scene-$n')) {
      n++;
    }
    final id = 'scene-$n';
    final t = image.name.replaceFirst(RegExp(r'\.[^.]+$'), '');
    commit(() {
      scenes.add(SceneDraft(id: id, title: t.isEmpty ? id : t, imagePath: path, width: image.width, height: image.height));
      currentSceneId = id;
      selectedId = null;
    });
    return id;
  }

  void removeScene(String id) {
    if (id == 'main') return;
    commit(() {
      scenes = scenes.where((s) => s.id != id).toList();
      for (final s in scenes) {
        for (final r in s.regions) {
          final a = r['action'] as Map?;
          if (a?['type'] == 'goToScene' && a?['sceneId'] == id) r['action'] = {'type': 'none'};
        }
      }
      if (currentSceneId == id) currentSceneId = 'main';
      selectedId = null;
    });
  }

  void updateScene({String? title, String? description, String? alt}) => commit(() {
        if (title != null) {
          scene.title = title;
          if (scene.id == 'main') this.title = title;
        }
        if (description != null) scene.description = description.isEmpty ? null : description;
        if (alt != null) scene.alt = alt.isEmpty ? null : alt;
      });

  void selectScene(String id) {
    if (!scenes.any((s) => s.id == id)) return;
    currentSceneId = id;
    selectedId = null;
    notifyListeners();
  }

  // ------------------------------------------------------------ regions

  void select(String? id) {
    selectedId = id;
    notifyListeners();
  }

  RegionJson addRegion(String shape, Map<String, Object?> coordinates) {
    final id = newRegionId();
    final r = <String, Object?>{
      'id': id,
      'title': 'Area ${id.replaceFirst('area', '')}',
      'shape': shape,
      'coordinates': coordinates,
      'action': {'type': 'openUrl', 'url': ''},
    };
    commit(() {
      scene.regions.add(r);
      selectedId = id;
    });
    return r;
  }

  /// Set fields on a region (null values remove the field).
  void updateRegion(String id, Map<String, Object?> patch) => commit(() {
        for (final r in scene.regions) {
          if (r['id'] == id) {
            for (final e in patch.entries) {
              if (e.value == null) {
                r.remove(e.key);
              } else {
                r[e.key] = e.value;
              }
            }
          }
        }
      });

  void deleteRegion([String? id]) {
    id ??= selectedId;
    if (id == null) return;
    commit(() {
      scene.regions.removeWhere((r) => r['id'] == id);
      if (selectedId == id) selectedId = null;
    });
  }

  /// Move by (dx, dy) normalised, kept inside the image.
  void moveRegion(String id, double dx, double dy, {bool liveStep = false}) {
    final s = scene;
    final i = s.regions.indexWhere((r) => r['id'] == id);
    if (i < 0) return;
    final r = s.regions[i];
    final b = regionBounds(r, s.width, s.height);
    final nx = math.min(1 - b.width, math.max(0.0, b.x + dx));
    final ny = math.min(1 - b.height, math.max(0.0, b.y + dy));
    void apply() => s.regions[i] = transformRegion(r, b, Rect(nx, ny, b.width, b.height));
    liveStep ? live(apply) : commit(apply);
  }

  /// Resize so the region's bounds become [to] (clamped to the image).
  void resizeRegion(String id, Rect to, {bool liveStep = false}) {
    final s = scene;
    final i = s.regions.indexWhere((r) => r['id'] == id);
    if (i < 0) return;
    final r = s.regions[i];
    final b = regionBounds(r, s.width, s.height);
    final minW = 4 / s.width, minH = 4 / s.height;
    final x0 = clamp01(math.min(to.x, to.x + to.width)), y0 = clamp01(math.min(to.y, to.y + to.height));
    var x1 = clamp01(math.max(to.x, to.x + to.width)), y1 = clamp01(math.max(to.y, to.y + to.height));
    if (x1 - x0 < minW) x1 = math.min(1, x0 + minW);
    if (y1 - y0 < minH) y1 = math.min(1, y0 + minH);
    var target = Rect(x0, y0, x1 - x0, y1 - y0);
    if (r['shape'] == 'circle') {
      final d = math.min(target.width, (target.height * s.height) / s.width);
      target = Rect(x0, y0, d, (d * s.width) / s.height);
    }
    void apply() => s.regions[i] = transformRegion(r, b, target);
    liveStep ? live(apply) : commit(apply);
  }

  void duplicate([String? id]) {
    id ??= selectedId;
    for (final r in scene.regions) {
      if (r['id'] == id) return _pasteRegion(r);
    }
  }

  void copy() => _clipboard = selected == null ? null : deepCopy(selected) as RegionJson;
  void paste() {
    if (_clipboard != null) _pasteRegion(_clipboard!);
  }

  void _pasteRegion(RegionJson src) {
    final s = scene;
    final b = regionBounds(src, s.width, s.height);
    const off = 0.02;
    final to = Rect(math.min(1 - b.width, b.x + off), math.min(1 - b.height, b.y + off), b.width, b.height);
    final copy = transformRegion(src, b, to)..['id'] = newRegionId();
    commit(() {
      s.regions.add(copy);
      selectedId = copy['id'] as String;
    });
  }

  /// Drawing order: +1 forward, -1 backward.
  void reorder(String? id, int where) {
    final list = scene.regions;
    final i = list.indexWhere((r) => r['id'] == id);
    if (i < 0) return;
    final j = math.min(list.length - 1, math.max(0, i + where));
    if (i == j) return;
    commit(() => list.insert(j, list.removeAt(i)));
  }

  // ------------------------------------------------------------ import / export

  /// Manifest draft + files for package:limg's [writeLimg].
  ({Map<String, Object?> manifest, Map<String, Uint8List> files}) toDraft() {
    if (scenes.isEmpty) throw StateError('No image yet');
    List<RegionJson> toRegions(SceneDraft s) => [
          for (final r in s.regions)
            () {
              final out = withBounds(r, s.width, s.height);
              if ((out['action'] as Map?)?['type'] == 'none') out.remove('action');
              for (final k in const ['tooltip', 'description']) {
                if (out[k] == '') out.remove(k);
              }
              return out;
            }(),
        ];
    Map<String, Object?> img(SceneDraft s) => {'path': s.imagePath, if (s.alt != null) 'alt': s.alt};
    final main = scenes.first;
    final now = DateTime.now().toUtc().toIso8601String().replaceFirst(RegExp(r'\.\d+Z$'), 'Z');
    final manifest = <String, Object?>{
      'format': 'LIMG',
      'version': '1.0',
      'generator': 'LIMG for Mac 0.1',
      'image': img(main),
      'regions': toRegions(main),
      'metadata': {'title': title, 'modified': now},
      if (scenes.length > 1)
        'scenes': [
          for (final s in scenes.skip(1))
            {
              'id': s.id,
              'title': s.title.isEmpty ? s.id : s.title,
              if (s.description != null) 'description': s.description,
              'image': img(s),
              'regions': toRegions(s),
            },
        ],
    };
    final used = {for (final s in scenes) s.imagePath};
    return (manifest: manifest, files: {for (final e in files.entries) if (used.contains(e.key)) e.key: e.value});
  }

  /// Validated .limg bytes, or throws [LimgWriteError].
  Uint8List build() {
    final d = toDraft();
    return writeLimg(d.manifest, d.files);
  }

  /// Load an existing, validated document for editing.
  void load(LimgDocument doc) {
    files.clear();
    final metaTitle = (doc.manifest['metadata'] as Map?)?['title'] as String?;
    scenes = [
      for (final s in doc.scenes)
        () {
          files[s.image.path] = doc.entry(s.image.path);
          return SceneDraft(
            id: s.id,
            title: s.id == 'main' ? (metaTitle ?? s.title) : s.title,
            description: s.description,
            alt: s.image.alt,
            imagePath: s.image.path,
            width: s.image.width,
            height: s.image.height,
            regions: [for (final r in s.regions) deepCopy(r.json) as RegionJson],
          );
        }(),
    ];
    title = metaTitle ?? 'Untitled';
    currentSceneId = 'main';
    selectedId = null;
    _undo.clear();
    _redo.clear();
    dirty = false;
    notifyListeners();
  }
}
