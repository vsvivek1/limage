import 'package:flutter/semantics.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:limg/limg.dart';

import 'region_path.dart';

/// Shows one scene: the image, zoom and pan, and its clickable areas.
///
/// Areas are found with package:limg's [hitTest] (the same rules as every
/// other LIMG implementation), not with Flutter's path hit testing.
/// Keyboard: Tab / Shift+Tab move between areas, Enter or Space activates.
class SceneView extends StatefulWidget {
  const SceneView({
    super.key,
    required this.document,
    required this.scene,
    required this.onActivate,
    this.showHotspots = false,
    this.transformationController,
  });

  final LimgDocument document;
  final LimgScene scene;
  final void Function(Region region) onActivate;
  final bool showHotspots;
  final TransformationController? transformationController;

  @override
  State<SceneView> createState() => SceneViewState();
}

class SceneViewState extends State<SceneView> {
  late final FocusNode _focus = FocusNode(debugLabel: 'scene', onKeyEvent: _onKey);
  Region? _hover;
  int _focused = -1;
  late MemoryImage _image;

  @override
  void initState() {
    super.initState();
    _image = MemoryImage(widget.document.entry(widget.scene.image.path));
  }

  @override
  void didUpdateWidget(SceneView oldWidget) {
    super.didUpdateWidget(oldWidget);
    final old = oldWidget;
    if (old.scene != widget.scene) {
      _image = MemoryImage(widget.document.entry(widget.scene.image.path));
      _hover = null;
      _focused = -1;
    }
  }

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  List<Region> get _regions => widget.scene.regions;

  Region? regionAt(Offset local, Size size) {
    final s = widget.scene.image;
    return hitTest(_regions, local.dx / size.width, local.dy / size.height, s.width, s.height);
  }

  KeyEventResult _onKey(FocusNode node, KeyEvent e) {
    if (e is! KeyDownEvent && e is! KeyRepeatEvent) return KeyEventResult.ignored;
    final n = _regions.length;
    if (e.logicalKey == LogicalKeyboardKey.tab && n > 0) {
      final back = HardwareKeyboard.instance.isShiftPressed;
      final next = back ? _focused - 1 : _focused + 1;
      if (next < 0 || next >= n) {
        setState(() => _focused = -1);
        return KeyEventResult.ignored; // let focus leave the picture
      }
      setState(() => _focused = next);
      return KeyEventResult.handled;
    }
    if ((e.logicalKey == LogicalKeyboardKey.enter || e.logicalKey == LogicalKeyboardKey.space) && _focused >= 0 && _focused < n) {
      widget.onActivate(_regions[_focused]);
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final img = widget.scene.image;
    return LayoutBuilder(builder: (context, box) {
      final scale = [box.maxWidth / img.width, box.maxHeight / img.height].reduce((a, b) => a < b ? a : b);
      final size = Size(img.width * scale, img.height * scale);
      final hover = _hover;
      final picture = SizedBox.fromSize(
        size: size,
        child: MouseRegion(
          cursor: hover != null && hover.actionType != null && hover.actionType != 'none' ? SystemMouseCursors.click : MouseCursor.defer,
          onHover: (e) {
            final r = regionAt(e.localPosition, size);
            if (r != _hover) setState(() => _hover = r);
          },
          onExit: (_) => setState(() => _hover = null),
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTapUp: (d) {
              _focus.requestFocus();
              final r = regionAt(d.localPosition, size);
              if (r != null) widget.onActivate(r);
            },
            child: Stack(fit: StackFit.expand, children: [
              Image(image: _image, fit: BoxFit.fill, semanticLabel: img.alt ?? widget.scene.title, gaplessPlayback: true),
              CustomPaint(
                key: const Key('areas'),
                painter: _AreasPainter(
                  regions: _regions,
                  showAll: widget.showHotspots,
                  hover: hover,
                  focused: _focused >= 0 && _focused < _regions.length ? _regions[_focused] : null,
                  onActivate: widget.onActivate,
                  scheme: Theme.of(context).colorScheme,
                ),
              ),
            ]),
          ),
        ),
      );
      return Focus(
        focusNode: _focus,
        child: Stack(children: [
          InteractiveViewer(
            transformationController: widget.transformationController,
            minScale: 1,
            maxScale: 8,
            child: SizedBox(width: box.maxWidth, height: box.maxHeight, child: Center(child: picture)),
          ),
          if (hover != null) _tooltip(hover),
        ]),
      );
    });
  }

  Widget _tooltip(Region r) {
    final text = r.tooltip ?? r.title;
    return Positioned(
      left: 12,
      bottom: 12,
      child: IgnorePointer(
        child: Material(
          elevation: 2,
          borderRadius: BorderRadius.circular(8),
          color: Theme.of(context).colorScheme.inverseSurface,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            child: Text(text, style: TextStyle(color: Theme.of(context).colorScheme.onInverseSurface)),
          ),
        ),
      ),
    );
  }
}

class _AreasPainter extends CustomPainter {
  _AreasPainter({
    required this.regions,
    required this.showAll,
    required this.hover,
    required this.focused,
    required this.onActivate,
    required this.scheme,
  });

  final List<Region> regions;
  final bool showAll;
  final Region? hover;
  final Region? focused;
  final void Function(Region) onActivate;
  final ColorScheme scheme;

  @override
  void paint(Canvas canvas, Size size) {
    final fill = Paint()..color = scheme.primary.withValues(alpha: 0.18);
    final stroke = Paint()
      ..color = scheme.primary
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2;
    final focusStroke = Paint()
      ..color = scheme.tertiary
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3;
    for (final r in regions) {
      final on = showAll || r == hover;
      if (!on && r != focused) continue;
      final p = regionPath(r, size);
      if (on) {
        canvas.drawPath(p, fill);
        canvas.drawPath(p, stroke);
      }
      if (r == focused) canvas.drawPath(p, focusStroke);
    }
  }

  @override
  bool shouldRepaint(_AreasPainter old) =>
      old.regions != regions || old.showAll != showAll || old.hover != hover || old.focused != focused || old.scheme != scheme;

  /// One accessibility node per area, so VoiceOver can list and activate them.
  @override
  SemanticsBuilderCallback get semanticsBuilder => (size) => [
        for (final r in regions)
          CustomPainterSemantics(
            rect: regionRect(r, size),
            properties: SemanticsProperties(
              label: r.title,
              hint: r.description,
              link: r.actionType == 'openUrl',
              button: r.actionType == 'goToScene' || r.actionType == 'showInfo',
              onTap: () => onActivate(r),
              textDirection: TextDirection.ltr,
            ),
          ),
      ];

  @override
  bool shouldRebuildSemantics(_AreasPainter old) => old.regions != regions;
}

