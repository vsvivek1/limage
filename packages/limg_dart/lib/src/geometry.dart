/// Geometry and hit testing (SPECIFICATION.md §6–§7).
///
/// All tests run in the pixel space of the scene's stored image, so circles
/// are round and results match the TypeScript implementation.
library;

import 'dart:math' as math;

import 'model.dart';

const knownShapes = {'rectangle', 'circle', 'ellipse', 'polygon', 'path'};

/// Max deviation (pixels) when flattening curves for hit testing.
const flattenTolerancePx = 0.25;

typedef Pt = (double, double);

double _n(Object? v) => (v as num).toDouble();

/// Flattens a path into closed polygons, in pixel space.
List<List<Pt>> flattenPath(List commands, num width, num height, [double tol = flattenTolerancePx]) {
  final polys = <List<Pt>>[];
  var cur = <Pt>[];
  Pt pos = (0, 0);
  Pt p(Object? x, Object? y) => (_n(x) * width, _n(y) * height);
  void push() {
    if (cur.length >= 2) polys.add(cur);
    cur = [];
  }

  for (final c in commands.cast<List>()) {
    switch (c[0]) {
      case 'M':
        push();
        pos = p(c[1], c[2]);
        cur.add(pos);
      case 'L':
        pos = p(c[1], c[2]);
        cur.add(pos);
      case 'Q':
        final p0 = pos, p1 = p(c[1], c[2]), p2 = p(c[3], c[4]);
        final d = _hypot(p0.$1 - 2 * p1.$1 + p2.$1, p0.$2 - 2 * p1.$2 + p2.$2);
        final n = math.max(1, (math.sqrt(d / (4 * tol))).ceil());
        for (var i = 1; i <= n; i++) {
          final t = i / n, u = 1 - t;
          cur.add((u * u * p0.$1 + 2 * u * t * p1.$1 + t * t * p2.$1, u * u * p0.$2 + 2 * u * t * p1.$2 + t * t * p2.$2));
        }
        pos = p2;
      case 'C':
        final p0 = pos, p1 = p(c[1], c[2]), p2 = p(c[3], c[4]), p3 = p(c[5], c[6]);
        final dd = math.max(
          _hypot(p0.$1 - 2 * p1.$1 + p2.$1, p0.$2 - 2 * p1.$2 + p2.$2),
          _hypot(p1.$1 - 2 * p2.$1 + p3.$1, p1.$2 - 2 * p2.$2 + p3.$2),
        );
        final n = math.max(1, (math.sqrt((3 * dd) / (4 * tol))).ceil());
        for (var i = 1; i <= n; i++) {
          final t = i / n, u = 1 - t;
          final a = u * u * u, b = 3 * u * u * t, cc = 3 * u * t * t, e = t * t * t;
          cur.add((a * p0.$1 + b * p1.$1 + cc * p2.$1 + e * p3.$1, a * p0.$2 + b * p1.$2 + cc * p2.$2 + e * p3.$2));
        }
        pos = p3;
      case 'Z':
        push();
    }
  }
  push();
  return polys;
}

double _hypot(double x, double y) => math.sqrt(x * x + y * y);

/// Winding number / crossing test over several closed polygons.
bool pointInPolygons(List<List<Pt>> polys, double px, double py, [String rule = 'nonzero']) {
  var winding = 0;
  var crossings = 0;
  for (final poly in polys) {
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      final (xi, yi) = poly[i];
      final (xj, yj) = poly[j];
      if ((yj <= py) != (yi <= py)) {
        final x = xj + ((py - yj) * (xi - xj)) / (yi - yj);
        if (px < x) {
          crossings++;
          winding += yi > yj ? 1 : -1;
        }
      }
    }
  }
  return rule == 'evenodd' ? crossings % 2 == 1 : winding != 0;
}

/// Normalised axis-aligned extent of a known shape, or null for unknown shapes.
Rect? shapeExtent(Region region, num width, num height) {
  final c = region.coordinates;
  switch (region.shape) {
    case 'rectangle':
      return Rect(_n(c['x']), _n(c['y']), _n(c['width']), _n(c['height']));
    case 'circle':
      final r = _n(c['r']);
      final ry = (r * width) / height;
      return Rect(_n(c['cx']) - r, _n(c['cy']) - ry, 2 * r, 2 * ry);
    case 'ellipse':
      return Rect(_n(c['cx']) - _n(c['rx']), _n(c['cy']) - _n(c['ry']), 2 * _n(c['rx']), 2 * _n(c['ry']));
    case 'polygon':
    case 'path':
      final List<Pt> pts = region.shape == 'polygon'
          ? [for (final p in c['points'] as List) (_n((p as List)[0]), _n(p[1]))]
          : [for (final poly in flattenPath(c['commands'] as List, width, height)) for (final q in poly) (q.$1 / width, q.$2 / height)];
      if (pts.isEmpty) return null;
      var x0 = double.infinity, y0 = double.infinity, x1 = double.negativeInfinity, y1 = double.negativeInfinity;
      for (final (x, y) in pts) {
        x0 = math.min(x0, x);
        y0 = math.min(y0, y);
        x1 = math.max(x1, x);
        y1 = math.max(y1, y);
      }
      return Rect(x0, y0, x1 - x0, y1 - y0);
    default:
      return null;
  }
}

/// Does the region contain the normalised point (nx, ny)?
bool regionContains(Region region, double nx, double ny, num width, num height) {
  final px = nx * width, py = ny * height;
  final c = region.coordinates;
  bool inRect(Rect r) => px >= r.x * width && px <= (r.x + r.width) * width && py >= r.y * height && py <= (r.y + r.height) * height;
  switch (region.shape) {
    case 'rectangle':
      return inRect(Rect.fromJson(c));
    case 'circle':
      final dx = px - _n(c['cx']) * width, dy = py - _n(c['cy']) * height, r = _n(c['r']) * width;
      return dx * dx + dy * dy <= r * r;
    case 'ellipse':
      final dx = (px - _n(c['cx']) * width) / (_n(c['rx']) * width);
      final dy = (py - _n(c['cy']) * height) / (_n(c['ry']) * height);
      return dx * dx + dy * dy <= 1;
    case 'polygon':
      final poly = [for (final p in c['points'] as List) (_n((p as List)[0]) * width, _n(p[1]) * height)];
      return pointInPolygons([poly], px, py, region.fillRule ?? 'nonzero');
    case 'path':
      return pointInPolygons(flattenPath(c['commands'] as List, width, height), px, py, region.fillRule ?? 'nonzero');
    default:
      final b = region.bounds;
      return b != null && inRect(b);
  }
}

/// Topmost region (last in array order) containing the point, or null.
Region? hitTest(List<Region> regions, double nx, double ny, num width, num height) {
  for (var i = regions.length - 1; i >= 0; i--) {
    final r = regions[i];
    final b = r.bounds;
    if (b != null && r.shape != 'rectangle' && knownShapes.contains(r.shape)) {
      if (nx < b.x - 1e-9 || nx > b.x + b.width + 1e-9 || ny < b.y - 1e-9 || ny > b.y + b.height + 1e-9) continue;
    }
    if (regionContains(r, nx, ny, width, height)) return r;
  }
  return null;
}
