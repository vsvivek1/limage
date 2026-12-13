import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:limg/limg.dart' as limg;

import '../viewer/region_path.dart';
import 'editor_model.dart';

enum Tool {
  select('Select', Icons.near_me_outlined, 'V'),
  rectangle('Rectangle', Icons.crop_square, 'R'),
  circle('Circle', Icons.circle_outlined, 'C'),
  ellipse('Ellipse', Icons.egg_outlined, 'E'),
  polygon('Polygon', Icons.pentagon_outlined, 'P'),
  freeform('Freehand', Icons.gesture, 'F');

  const Tool(this.label, this.icon, this.key);
  final String label;
  final IconData icon;
  final String key;
}

enum _Drag { none, draw, move, resize, freeform }

/// The drawing surface: the scene image with its areas, selection handles
/// and the shape being drawn. All coordinates handed to the model are
/// normalised (0–1).
class EditorCanvas extends StatefulWidget {
  const EditorCanvas({super.key, required this.model, required this.tool, required this.onToolDone});

  final EditorModel model;
  final Tool tool;

  /// Called after a shape is finished, so the screen can return to Select.
  final VoidCallback onToolDone;

  @override
  State<EditorCanvas> createState() => EditorCanvasState();
}

class EditorCanvasState extends State<EditorCanvas> {
  final focusNode = FocusNode(debugLabel: 'canvas');
  _Drag _drag = _Drag.none;
  Offset? _start, _current, _last;
  int _handle = -1;
  bool _started = false;
  final List<Offset> _poly = [];
  final List<Offset> _stroke = [];
  DateTime _lastTap = DateTime(0);
  Size _size = Size.zero;

  EditorModel get m => widget.model;

  @override
  void didUpdateWidget(EditorCanvas oldWidget) {
    super.didUpdateWidget(oldWidget);
    final old = oldWidget;
    if (old.tool != widget.tool) _poly.clear();
  }

  @override
  void dispose() {
    focusNode.dispose();
    super.dispose();
  }

  // Normalised point from a local position.
  Offset _norm(Offset p) => Offset(
        (p.dx / _size.width).clamp(0.0, 1.0),
        (p.dy / _size.height).clamp(0.0, 1.0),
      );

  Rect? _selectedRect() {
    final r = m.selected;
    if (r == null) return null;
    final b = regionBounds(r, m.scene.width, m.scene.height);
    return Rect.fromLTWH(b.x * _size.width, b.y * _size.height, b.width * _size.width, b.height * _size.height);
  }

  static List<Offset> handlesOf(Rect r) => [
        r.topLeft, r.topCenter, r.topRight, r.centerRight,
        r.bottomRight, r.bottomCenter, r.bottomLeft, r.centerLeft,
      ];

  void _down(Offset local) {
    focusNode.requestFocus();
    final p = _norm(local);
    _start = _current = _last = p;
    _started = false;
    switch (widget.tool) {
      case Tool.select:
        final sel = _selectedRect();
        if (sel != null) {
          final hs = handlesOf(sel);
          for (var i = 0; i < hs.length; i++) {
            if ((hs[i] - local).distance <= 9) {
              _drag = _Drag.resize;
              _handle = i;
              return;
            }
          }
        }
        final s = m.scene;
        final hit = limg.hitTest([for (final r in s.regions) limg.Region(r)], p.dx, p.dy, s.width, s.height);
        if (hit != null) {
          if (m.selectedId != hit.id) m.select(hit.id);
          _drag = _Drag.move;
        } else {
          m.select(null);
          _drag = _Drag.none;
        }
      case Tool.rectangle || Tool.circle || Tool.ellipse:
        _drag = _Drag.draw;
      case Tool.freeform:
        _drag = _Drag.freeform;
        _stroke
          ..clear()
          ..add(p);
      case Tool.polygon:
        _drag = _Drag.none;
        _polygonClick(local, p);
    }
    setState(() {});
  }

  void _polygonClick(Offset local, Offset p) {
    final now = DateTime.now();
    final dbl = now.difference(_lastTap).inMilliseconds < 350;
    _lastTap = now;
    if (_poly.length >= 3) {
      final first = Offset(_poly.first.dx * _size.width, _poly.first.dy * _size.height);
      if ((first - local).distance <= 10 || dbl) {
        finishPolygon();
        return;
      }
    }
    _poly.add(p);
  }

  void finishPolygon() {
    if (_poly.length < 3) return;
    m.addRegion('polygon', {
      'points': [for (final q in _poly) [round6(q.dx), round6(q.dy)]],
    });
    _poly.clear();
    widget.onToolDone();
    setState(() {});
  }

  void _move(Offset local) {
    final p = _norm(local);
    switch (_drag) {
      case _Drag.move:
        final id = m.selectedId;
        if (id == null) return;
        if (!_started) {
          m.beginLive();
          _started = true;
        }
        m.moveRegion(id, p.dx - _last!.dx, p.dy - _last!.dy, liveStep: true);
      case _Drag.resize:
        final id = m.selectedId;
        final sel = m.selected;
        if (id == null || sel == null) return;
        if (!_started) {
          m.beginLive();
          _started = true;
        }
        final b = regionBounds(sel, m.scene.width, m.scene.height);
        var x0 = b.x, y0 = b.y, x1 = b.x + b.width, y1 = b.y + b.height;
        if ([0, 6, 7].contains(_handle)) x0 = p.dx;
        if ([2, 3, 4].contains(_handle)) x1 = p.dx;
        if ([0, 1, 2].contains(_handle)) y0 = p.dy;
        if ([4, 5, 6].contains(_handle)) y1 = p.dy;
        m.resizeRegion(id, limg.Rect(x0, y0, x1 - x0, y1 - y0), liveStep: true);
      case _Drag.draw:
        _current = p;
      case _Drag.freeform:
        final lastPx = Offset(_stroke.last.dx * _size.width, _stroke.last.dy * _size.height);
        if ((lastPx - local).distance >= 2) _stroke.add(p);
      case _Drag.none:
        if (widget.tool == Tool.polygon) _current = p;
    }
    _last = p;
    setState(() {});
  }

  void _up() {
    final s = m.scene;
    switch (_drag) {
      case _Drag.draw:
        final a = _start!, b = _current!;
        final wpx = (b.dx - a.dx).abs() * s.width, hpx = (b.dy - a.dy).abs() * s.height;
        if (wpx >= 4 && hpx >= 4) {
          final x0 = math.min(a.dx, b.dx), y0 = math.min(a.dy, b.dy);
          switch (widget.tool) {
            case Tool.rectangle:
              m.addRegion('rectangle', {'x': round6(x0), 'y': round6(y0), 'width': round6((b.dx - a.dx).abs()), 'height': round6((b.dy - a.dy).abs())});
            case Tool.ellipse:
              m.addRegion('ellipse', {
                'cx': round6((a.dx + b.dx) / 2), 'cy': round6((a.dy + b.dy) / 2),
                'rx': round6((b.dx - a.dx).abs() / 2), 'ry': round6((b.dy - a.dy).abs() / 2),
              });
            case Tool.circle:
              final rpx = math.min(wpx, hpx) / 2;
              final cx = a.dx * s.width + (b.dx >= a.dx ? rpx : -rpx);
              final cy = a.dy * s.height + (b.dy >= a.dy ? rpx : -rpx);
              m.addRegion('circle', {'cx': round6(cx / s.width), 'cy': round6(cy / s.height), 'r': round6(rpx / s.width)});
            default:
              break;
          }
          widget.onToolDone();
        }
      case _Drag.freeform:
        final xs = _stroke.map((q) => q.dx), ys = _stroke.map((q) => q.dy);
        final wpx = (xs.reduce(math.max) - xs.reduce(math.min)) * s.width;
        final hpx = (ys.reduce(math.max) - ys.reduce(math.min)) * s.height;
        if (_stroke.length >= 3 && wpx >= 4 && hpx >= 4) {
          final cmds = freeformCommands([for (final q in _stroke) (q.dx, q.dy)], s.width, s.height);
          if (cmds.length >= 4) {
            m.addRegion('path', {'commands': cmds});
            widget.onToolDone();
          }
        }
        _stroke.clear();
      default:
        break;
    }
    _drag = _Drag.none;
    _start = _current = null;
    setState(() {});
  }

  KeyEventResult _key(FocusNode node, KeyEvent e) {
    if (e is! KeyDownEvent && e is! KeyRepeatEvent) return KeyEventResult.ignored;
    final k = e.logicalKey;
    if (k == LogicalKeyboardKey.escape) {
      if (_poly.isNotEmpty) {
        setState(_poly.clear);
      } else {
        m.select(null);
      }
      return KeyEventResult.handled;
    }
    if (k == LogicalKeyboardKey.enter && widget.tool == Tool.polygon) {
      finishPolygon();
      return KeyEventResult.handled;
    }
    final id = m.selectedId;
    if (id == null) return KeyEventResult.ignored;
    if (k == LogicalKeyboardKey.delete || k == LogicalKeyboardKey.backspace) {
      m.deleteRegion();
      return KeyEventResult.handled;
    }
    final step = HardwareKeyboard.instance.isShiftPressed ? 10 : 1;
    final dx = k == LogicalKeyboardKey.arrowLeft ? -step : k == LogicalKeyboardKey.arrowRight ? step : 0;
    final dy = k == LogicalKeyboardKey.arrowUp ? -step : k == LogicalKeyboardKey.arrowDown ? step : 0;
    if (dx != 0 || dy != 0) {
      m.moveRegion(id, dx / m.scene.width, dy / m.scene.height);
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final s = m.scene;
    return Focus(
      focusNode: focusNode,
      onKeyEvent: _key,
      child: LayoutBuilder(builder: (context, box) {
        final scale = math.min(box.maxWidth / s.width, box.maxHeight / s.height);
        _size = Size(s.width * scale, s.height * scale);
        return Center(
          child: SizedBox.fromSize(
            key: const Key('canvas'),
            size: _size,
            child: MouseRegion(
              cursor: widget.tool == Tool.select ? SystemMouseCursors.basic : SystemMouseCursors.precise,
              onHover: widget.tool == Tool.polygon && _poly.isNotEmpty ? (e) => setState(() => _current = _norm(e.localPosition)) : null,
              child: Listener(
                behavior: HitTestBehavior.opaque,
                onPointerDown: (e) => _down(e.localPosition),
                onPointerMove: (e) => _move(e.localPosition),
                onPointerUp: (_) => _up(),
                child: Stack(fit: StackFit.expand, children: [
                  Image.memory(m.files[s.imagePath]!, fit: BoxFit.fill, gaplessPlayback: true),
                  CustomPaint(
                    painter: _EditorPainter(
                      regions: s.regions,
                      selectedId: m.selectedId,
                      tool: widget.tool,
                      dragStart: _drag == _Drag.draw ? _start : null,
                      dragEnd: _drag == _Drag.draw ? _current : null,
                      imageSize: Size(s.width.toDouble(), s.height.toDouble()),
                      poly: List.of(_poly),
                      polyCursor: widget.tool == Tool.polygon ? _current : null,
                      stroke: List.of(_stroke),
                      scheme: Theme.of(context).colorScheme,
                      version: Object.hashAll([s.regions.length, m.selectedId, ...s.regions.map((r) => r['coordinates'].toString())]),
                    ),
                  ),
                ]),
              ),
            ),
          ),
        );
      }),
    );
  }
}

class _EditorPainter extends CustomPainter {
  _EditorPainter({
    required this.regions,
    required this.selectedId,
    required this.tool,
    required this.dragStart,
    required this.dragEnd,
    required this.imageSize,
    required this.poly,
    required this.polyCursor,
    required this.stroke,
    required this.scheme,
    required this.version,
  });

  final List<RegionJson> regions;
  final String? selectedId;
  final Tool tool;
  final Offset? dragStart, dragEnd, polyCursor;
  final Size imageSize;
  final List<Offset> poly, stroke;
  final ColorScheme scheme;
  final int version;

  @override
  void paint(Canvas canvas, Size size) {
    Offset px(Offset n) => Offset(n.dx * size.width, n.dy * size.height);
    final fill = Paint()..color = scheme.primary.withValues(alpha: 0.16);
    final line = Paint()
      ..color = scheme.primary
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5;
    final selLine = Paint()
      ..color = scheme.tertiary
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.5;
    for (final r in regions) {
      final path = regionPath(limg.Region(r), size);
      canvas.drawPath(path, fill);
      canvas.drawPath(path, r['id'] == selectedId ? selLine : line);
    }
    final sel = regions.where((r) => r['id'] == selectedId).firstOrNull;
    if (sel != null) {
      final b = regionBounds(sel, imageSize.width.toInt(), imageSize.height.toInt());
      final rect = Rect.fromLTWH(b.x * size.width, b.y * size.height, b.width * size.width, b.height * size.height);
      canvas.drawRect(rect, Paint()
        ..color = scheme.tertiary.withValues(alpha: 0.6)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1);
      for (final h in EditorCanvasState.handlesOf(rect)) {
        canvas.drawRect(Rect.fromCenter(center: h, width: 9, height: 9), Paint()..color = Colors.white);
        canvas.drawRect(Rect.fromCenter(center: h, width: 9, height: 9), selLine..strokeWidth = 1.5);
      }
    }
    final draft = Paint()
      ..color = scheme.secondary
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2;
    if (dragStart != null && dragEnd != null) {
      final r = Rect.fromPoints(px(dragStart!), px(dragEnd!));
      if (tool == Tool.rectangle) canvas.drawRect(r, draft);
      if (tool == Tool.ellipse) canvas.drawOval(r, draft);
      if (tool == Tool.circle) {
        final d = math.min(r.width, r.height);
        final a = px(dragStart!), b = px(dragEnd!);
        canvas.drawOval(Rect.fromLTWH(b.dx >= a.dx ? a.dx : a.dx - d, b.dy >= a.dy ? a.dy : a.dy - d, d, d), draft);
      }
    }
    if (poly.isNotEmpty) {
      final p = Path()..addPolygon([for (final q in poly) px(q), if (polyCursor != null) px(polyCursor!)], false);
      canvas.drawPath(p, draft);
      canvas.drawCircle(px(poly.first), 6, draft);
    }
    if (stroke.length > 1) canvas.drawPath(Path()..addPolygon([for (final q in stroke) px(q)], false), draft);
  }

  @override
  bool shouldRepaint(_EditorPainter old) => true;
}
