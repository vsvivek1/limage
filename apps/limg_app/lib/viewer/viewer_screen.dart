import 'package:material_ui/material_ui.dart';
import 'package:limg/limg.dart';
import 'package:url_launcher/url_launcher.dart';

import 'link_info.dart';
import 'scene_view.dart';

/// Opens links. Replaced in tests.
typedef UrlOpener = Future<bool> Function(Uri uri);

Future<bool> defaultOpenUrl(Uri uri) => launchUrl(uri, mode: LaunchMode.externalApplication);

/// Viewer for a whole document: scenes, back/home history, link
/// confirmation. Links never open without the user's confirmation.
class ViewerScreen extends StatefulWidget {
  const ViewerScreen({
    super.key,
    required this.document,
    this.fileName,
    this.onEdit,
    this.openUrl = defaultOpenUrl,
    this.embedded = false,
  });

  final LimgDocument document;
  final String? fileName;
  final VoidCallback? onEdit;
  final UrlOpener openUrl;

  /// Inside another screen (preview): no own app bar title.
  final bool embedded;

  @override
  State<ViewerScreen> createState() => ViewerScreenState();
}

class ViewerScreenState extends State<ViewerScreen> {
  static const maxHistory = 100;
  final List<String> _history = [];
  String _sceneId = 'main';
  bool _hotspots = false;
  final _zoom = TransformationController();

  LimgScene get scene => widget.document.scene(_sceneId) ?? widget.document.scenes.first;
  bool get canGoBack => _history.isNotEmpty;

  void showScene(String id) {
    if (id == _sceneId || widget.document.scene(id) == null) return;
    setState(() {
      _history.add(_sceneId);
      if (_history.length > maxHistory) _history.removeAt(0);
      _sceneId = id;
      _zoom.value = Matrix4.identity();
    });
  }

  void back() {
    if (_history.isEmpty) return;
    setState(() {
      _sceneId = _history.removeLast();
      _zoom.value = Matrix4.identity();
    });
  }

  void home() {
    if (_sceneId == 'main') return;
    setState(() {
      _history.add(_sceneId);
      _sceneId = 'main';
      _zoom.value = Matrix4.identity();
    });
  }

  void toggleHotspots() => setState(() => _hotspots = !_hotspots);

  void zoomBy(double f) {
    final m = _zoom.value.clone()..scaleByDouble(f, f, 1, 1);
    final s = m.getMaxScaleOnAxis();
    if (s < 1 || s > 8) return;
    setState(() => _zoom.value = m);
  }

  void resetZoom() => setState(() => _zoom.value = Matrix4.identity());

  Future<void> activateRegion(Region r) async {
    switch (r.actionType) {
      case 'goToScene':
        final t = r.sceneTarget;
        if (t != null) showScene(t);
      case 'openUrl':
        final url = r.url;
        if (url == null || checkActionUrl(url) != null) return; // validated already; belt and braces
        final ok = await confirmLink(context, r.title, url);
        if (ok == true) await widget.openUrl(Uri.parse(url));
      case 'showInfo':
        await showDialog<void>(
          context: context,
          builder: (c) => AlertDialog(
            title: Text(r.title),
            content: Text(r.description ?? r.tooltip ?? ''),
            actions: [TextButton(onPressed: () => Navigator.pop(c), child: const Text('Close'))],
          ),
        );
      default:
        break;
    }
  }

  @override
  void dispose() {
    _zoom.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = scene;
    final bar = Row(children: [
      IconButton(tooltip: 'Back', icon: const Icon(Icons.arrow_back), onPressed: canGoBack ? back : null),
      IconButton(tooltip: 'Home', icon: const Icon(Icons.home_outlined), onPressed: _sceneId == 'main' ? null : home),
      const SizedBox(width: 8),
      Expanded(
        child: Text(s.title, key: const Key('scene-title'), style: Theme.of(context).textTheme.titleMedium, overflow: TextOverflow.ellipsis),
      ),
      IconButton(tooltip: 'Zoom out', icon: const Icon(Icons.zoom_out), onPressed: () => zoomBy(1 / 1.25)),
      IconButton(tooltip: 'Fit', icon: const Icon(Icons.fit_screen_outlined), onPressed: resetZoom),
      IconButton(tooltip: 'Zoom in', icon: const Icon(Icons.zoom_in), onPressed: () => zoomBy(1.25)),
      IconButton(
        tooltip: _hotspots ? 'Hide areas' : 'Show areas',
        isSelected: _hotspots,
        icon: const Icon(Icons.highlight_alt),
        onPressed: toggleHotspots,
      ),
      if (widget.onEdit != null) ...[
        const SizedBox(width: 8),
        FilledButton.tonalIcon(onPressed: widget.onEdit, icon: const Icon(Icons.edit_outlined), label: const Text('Edit')),
      ],
      const SizedBox(width: 8),
    ]);
    final body = Column(children: [
      Material(color: Theme.of(context).colorScheme.surfaceContainer, child: SizedBox(height: 48, child: bar)),
      if (s.description != null)
        Padding(padding: const EdgeInsets.fromLTRB(16, 8, 16, 0), child: Align(alignment: Alignment.centerLeft, child: Text(s.description!))),
      Expanded(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: SceneView(
            key: ValueKey(s.id),
            document: widget.document,
            scene: s,
            showHotspots: _hotspots,
            transformationController: _zoom,
            onActivate: activateRegion,
          ),
        ),
      ),
    ]);
    if (widget.embedded) return body;
    return Scaffold(
      appBar: AppBar(title: Text(widget.fileName ?? widget.document.title), toolbarHeight: 44),
      body: body,
    );
  }
}

/// Shows exactly where a link goes and opens it only on "Open".
Future<bool?> confirmLink(BuildContext context, String title, String url) {
  final info = LinkInfo.describe(url);
  final kind = switch (info.kind) {
    LinkKind.web => 'This opens a web page in your browser:',
    LinkKind.email => 'This starts an e-mail to:',
    LinkKind.phone => 'This calls:',
  };
  return showDialog<bool>(
    context: context,
    builder: (c) => AlertDialog(
      title: Text(title),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(kind),
        const SizedBox(height: 8),
        SelectableText(info.display, key: const Key('destination'), style: const TextStyle(fontWeight: FontWeight.w600)),
        if (info.host != null) ...[
          const SizedBox(height: 8),
          Text('Website: ${info.host}'),
        ],
        if (info.unicodeHost != null)
          Text('Written as “${info.unicodeHost}”. It contains non-English letters; check it is the site you expect.',
              style: TextStyle(color: Theme.of(c).colorScheme.error)),
        if (info.insecure)
          Text('Not secure: this page is not encrypted (http).', style: TextStyle(color: Theme.of(c).colorScheme.error)),
      ]),
      actions: [
        TextButton(autofocus: true, onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Open')),
      ],
    ),
  );
}
