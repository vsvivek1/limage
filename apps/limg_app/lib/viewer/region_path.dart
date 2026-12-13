import 'dart:ui' as ui;

import 'package:limg/limg.dart';

double _n(Object? v) => (v as num).toDouble();

/// A Flutter [ui.Path] for a region, in a coordinate space of [size]
/// (the scene image drawn at that size). Unknown shapes use their bounds.
ui.Path regionPath(Region r, ui.Size size) {
  final w = size.width, h = size.height;
  final c = r.coordinates;
  final p = ui.Path()..fillType = r.fillRule == 'evenodd' ? ui.PathFillType.evenOdd : ui.PathFillType.nonZero;
  switch (knownShapes.contains(r.shape) ? r.shape : 'unknown') {
    case 'rectangle':
      p.addRect(ui.Rect.fromLTWH(_n(c['x']) * w, _n(c['y']) * h, _n(c['width']) * w, _n(c['height']) * h));
    case 'circle':
      final rr = _n(c['r']) * w;
      p.addOval(ui.Rect.fromCircle(center: ui.Offset(_n(c['cx']) * w, _n(c['cy']) * h), radius: rr));
    case 'ellipse':
      p.addOval(ui.Rect.fromCenter(
          center: ui.Offset(_n(c['cx']) * w, _n(c['cy']) * h), width: 2 * _n(c['rx']) * w, height: 2 * _n(c['ry']) * h));
    case 'polygon':
      final pts = [for (final q in c['points'] as List) ui.Offset(_n((q as List)[0]) * w, _n(q[1]) * h)];
      p.addPolygon(pts, true);
    case 'path':
      for (final cmd in (c['commands'] as List).cast<List>()) {
        double x(int i) => _n(cmd[i]) * w;
        double y(int i) => _n(cmd[i]) * h;
        switch (cmd[0]) {
          case 'M':
            p.moveTo(x(1), y(2));
          case 'L':
            p.lineTo(x(1), y(2));
          case 'Q':
            p.quadraticBezierTo(x(1), y(2), x(3), y(4));
          case 'C':
            p.cubicTo(x(1), y(2), x(3), y(4), x(5), y(6));
          case 'Z':
            p.close();
        }
      }
    default:
      final b = r.bounds;
      if (b != null) p.addRect(ui.Rect.fromLTWH(b.x * w, b.y * h, b.width * w, b.height * h));
  }
  return p;
}

/// Bounding box of a region at [size].
ui.Rect regionRect(Region r, ui.Size size) {
  final e = shapeExtent(r, 1000, 1000 * size.height / size.width) ?? r.bounds;
  if (e == null) return ui.Rect.zero;
  return ui.Rect.fromLTWH(e.x * size.width, e.y * size.height, e.width * size.width, e.height * size.height);
}
