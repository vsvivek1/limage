import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:limg/limg.dart';

import '../platform/files.dart';
import '../viewer/viewer_screen.dart';
import 'editor_canvas.dart';
import 'editor_model.dart';
import 'image_import.dart';

/// The maker: tools on top, picture in the middle, properties on the right,
/// scenes along the bottom.
class EditorScreen extends StatefulWidget {
  const EditorScreen({super.key, required this.model, required this.files, this.path, this.onSaved, this.openUrl = defaultOpenUrl});

  final EditorModel model;
  final FileService files;

  /// Where the document was opened from or last saved to.
  final String? path;
  final void Function(String path)? onSaved;
  final UrlOpener openUrl;

  @override
  State<EditorScreen> createState() => EditorScreenState();
}

class EditorScreenState extends State<EditorScreen> {
  Tool tool = Tool.select;
  String? path;
  final _canvas = GlobalKey<EditorCanvasState>();

  EditorModel get m => widget.model;

  @override
  void initState() {
    super.initState();
    path = widget.path;
    m.addListener(_changed);
  }

  @override
  void dispose() {
    m.removeListener(_changed);
    super.dispose();
  }

  void _changed() => setState(() {});

  void say(String msg, {bool error = false}) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        content: Text(msg, key: const Key('status')),
        backgroundColor: error ? Theme.of(context).colorScheme.error : null,
        behavior: SnackBarBehavior.floating,
        width: 520,
      ));
  }

  void setTool(Tool t) => setState(() => tool = t);

  /// Validated bytes, or null after telling the user what to fix.
  Uint8List? _build() {
    final p = m.firstProblem();
    if (p != null) {
      say('Fix this before saving: $p', error: true);
      return null;
    }
    try {
      return m.build();
    } on LimgWriteError catch (e) {
      say('Could not build the file: ${e.message}', error: true);
      return null;
    }
  }

  Future<void> save({bool saveAs = false}) async {
    final bytes = _build();
    if (bytes == null) return;
    var target = saveAs ? null : path;
    target ??= await widget.files.saveLocation('${sanitizeEntryName(m.title)}.limg');
    if (target == null) return;
    if (!target.toLowerCase().endsWith('.limg')) target = '$target.limg';
    await widget.files.write(target, bytes);
    setState(() {
      path = target;
      m.dirty = false;
    });
    widget.onSaved?.call(target);
    say('Saved ${target.split('/').last} (${(bytes.length / 1024).round()} KB).');
  }

  Future<void> preview() async {
    final bytes = _build();
    if (bytes == null) return;
    final doc = readLimg(bytes).document!;
    await showDialog<void>(
      context: context,
      builder: (c) => Dialog.fullscreen(
        child: Scaffold(
          appBar: AppBar(
            title: const Text('Preview'),
            actions: [FilledButton(onPressed: () => Navigator.pop(c), child: const Text('Close')), const SizedBox(width: 12)],
          ),
          body: ViewerScreen(key: const Key('preview'), document: doc, embedded: true, openUrl: widget.openUrl),
        ),
      ),
    );
  }

  Future<void> addScene() async {
    final f = await widget.files.openImage();
    if (f == null) return;
    try {
      m.addScene(await importImage(f.name, f.bytes));
      say('Added scene “${m.scene.title}”. Areas on other scenes can now link to it.');
    } on ImportError catch (e) {
      say(e.message, error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final toolbar = Material(
      color: scheme.surfaceContainer,
      child: SizedBox(
        height: 52,
        child: Row(children: [
          const SizedBox(width: 8),
          for (final t in Tool.values)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 2),
              child: IconButton(
                key: Key('tool-${t.name}'),
                tooltip: '${t.label} (${t.key})',
                isSelected: tool == t,
                style: IconButton.styleFrom(backgroundColor: tool == t ? scheme.primaryContainer : null),
                icon: Icon(t.icon),
                onPressed: () => setTool(t),
              ),
            ),
          const VerticalDivider(indent: 12, endIndent: 12),
          IconButton(tooltip: 'Undo (⌘Z)', icon: const Icon(Icons.undo), onPressed: m.canUndo ? m.undo : null),
          IconButton(tooltip: 'Redo (⇧⌘Z)', icon: const Icon(Icons.redo), onPressed: m.canRedo ? m.redo : null),
          const Spacer(),
          if (tool == Tool.polygon)
            Flexible(
              child: Padding(
                padding: const EdgeInsets.only(right: 12),
                child: Text('Click to add corners. Click the first corner, double-click or press Return to finish.',
                    overflow: TextOverflow.ellipsis, style: TextStyle(color: scheme.onSurfaceVariant)),
              ),
            ),
          OutlinedButton.icon(onPressed: preview, icon: const Icon(Icons.play_arrow_outlined), label: const Text('Preview')),
          const SizedBox(width: 8),
          FilledButton.icon(key: const Key('save'), onPressed: () => save(), icon: const Icon(Icons.save_outlined), label: const Text('Save')),
          const SizedBox(width: 12),
        ]),
      ),
    );
    return Column(children: [
      toolbar,
      Expanded(
        child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Expanded(
            child: Container(
              color: scheme.surfaceContainerLowest,
              padding: const EdgeInsets.all(16),
              child: EditorCanvas(key: _canvas, model: m, tool: tool, onToolDone: () => setTool(Tool.select)),
            ),
          ),
          SizedBox(width: 320, child: _Panel(model: m, onAddScene: addScene)),
        ]),
      ),
      _ScenesBar(model: m, onAdd: addScene),
    ]);
  }
}

/// A text field that commits on Return or when it loses focus, so typing a
/// title is one undo step, not one per letter.
class CommitField extends StatefulWidget {
  const CommitField({super.key, required this.label, required this.value, required this.onCommit, this.hint, this.maxLines = 1, this.fieldKey});
  final String label;
  final String value;
  final String? hint;
  final int maxLines;
  final Key? fieldKey;
  final void Function(String) onCommit;

  @override
  State<CommitField> createState() => _CommitFieldState();
}

class _CommitFieldState extends State<CommitField> {
  late final _c = TextEditingController(text: widget.value);
  final _f = FocusNode();

  @override
  void initState() {
    super.initState();
    _f.addListener(() {
      if (!_f.hasFocus) _commit();
    });
  }

  @override
  void didUpdateWidget(CommitField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_f.hasFocus && _c.text != widget.value) _c.text = widget.value;
  }

  void _commit() {
    if (_c.text != widget.value) widget.onCommit(_c.text);
  }

  @override
  void dispose() {
    _c.dispose();
    _f.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => TextField(
        key: widget.fieldKey,
        controller: _c,
        focusNode: _f,
        maxLines: widget.maxLines,
        decoration: InputDecoration(labelText: widget.label, hintText: widget.hint, border: const OutlineInputBorder(), isDense: true),
        onSubmitted: (_) => _commit(),
      );
}

class _Panel extends StatelessWidget {
  const _Panel({required this.model, required this.onAddScene});
  final EditorModel model;
  final VoidCallback onAddScene;

  @override
  Widget build(BuildContext context) {
    final m = model;
    final r = m.selected;
    final scheme = Theme.of(context).colorScheme;
    const gap = SizedBox(height: 12);
    final children = <Widget>[];
    if (r == null) {
      children.addAll([
        Text('Picture', style: Theme.of(context).textTheme.titleMedium),
        gap,
        CommitField(key: ValueKey('scene-title-${m.scene.id}'), label: m.scene.id == 'main' ? 'Title of the file' : 'Scene title', value: m.scene.title, onCommit: (v) => m.updateScene(title: v)),
        gap,
        CommitField(key: ValueKey('alt-${m.scene.id}'), label: 'Description for screen readers', value: m.scene.alt ?? '', maxLines: 2, onCommit: (v) => m.updateScene(alt: v)),
        gap,
        Text('Choose a tool above and drag on the picture to add a clickable area.', style: TextStyle(color: scheme.onSurfaceVariant)),
      ]);
    } else {
      final id = r['id'] as String;
      final a = (r['action'] as Map?) ?? const {'type': 'none'};
      final type = a['type'] as String? ?? 'none';
      final problems = m.regionProblems(r);
      final otherScenes = m.scenes.where((s) => s.id != m.scene.id).toList();
      children.addAll([
        Row(children: [
          Expanded(child: Text('Area', style: Theme.of(context).textTheme.titleMedium)),
          IconButton(tooltip: 'Duplicate (⌘D)', icon: const Icon(Icons.copy_all_outlined), onPressed: m.duplicate),
          IconButton(key: const Key('delete-region'), tooltip: 'Delete (⌫)', icon: Icon(Icons.delete_outline, color: scheme.error), onPressed: m.deleteRegion),
        ]),
        gap,
        CommitField(key: ValueKey('title-$id'), fieldKey: const Key('region-title'), label: 'Title', value: r['title'] as String? ?? '', onCommit: (v) => m.updateRegion(id, {'title': v})),
        gap,
        DropdownButtonFormField<String>(
          key: ValueKey('action-$id-$type'),
          isExpanded: true,
          initialValue: type,
          decoration: const InputDecoration(labelText: 'When clicked', border: OutlineInputBorder(), isDense: true),
          items: const [
            DropdownMenuItem(value: 'openUrl', child: Text('Open a link')),
            DropdownMenuItem(value: 'goToScene', child: Text('Go to another scene')),
            DropdownMenuItem(value: 'showInfo', child: Text('Show information')),
            DropdownMenuItem(value: 'none', child: Text('Nothing (label only)')),
          ],
          onChanged: (t) {
            if (t == null || t == type) return;
            m.updateRegion(id, {
              'action': switch (t) {
                'openUrl' => {'type': 'openUrl', 'url': ''},
                'goToScene' => {'type': 'goToScene', 'sceneId': otherScenes.isEmpty ? '' : otherScenes.first.id},
                _ => {'type': t},
              },
            });
          },
        ),
        gap,
        if (type == 'openUrl')
          CommitField(
            key: ValueKey('url-$id'),
            fieldKey: const Key('region-url'),
            label: 'Link',
            hint: 'https://…, mailto:… or tel:…',
            value: a['url'] as String? ?? '',
            onCommit: (v) => m.updateRegion(id, {'action': {'type': 'openUrl', 'url': v.trim()}}),
          ),
        if (type == 'goToScene')
          otherScenes.isEmpty
              ? Row(children: [
                  Expanded(child: Text('Add another picture as a scene first.', style: TextStyle(color: scheme.onSurfaceVariant))),
                  TextButton(onPressed: onAddScene, child: const Text('Add scene')),
                ])
              : DropdownButtonFormField<String>(
                  key: ValueKey('scene-$id-${a['sceneId']}'),
                  isExpanded: true,
                  initialValue: otherScenes.any((s) => s.id == a['sceneId']) ? a['sceneId'] as String : null,
                  decoration: const InputDecoration(labelText: 'Scene', border: OutlineInputBorder(), isDense: true),
                  items: [for (final s in otherScenes) DropdownMenuItem(value: s.id, child: Text(s.title))],
                  onChanged: (v) => m.updateRegion(id, {'action': {'type': 'goToScene', 'sceneId': v}}),
                ),
        gap,
        CommitField(
          key: ValueKey('desc-$id'),
          label: type == 'showInfo' ? 'Information to show' : 'Description (optional)',
          value: r['description'] as String? ?? '',
          maxLines: 3,
          onCommit: (v) => m.updateRegion(id, {'description': v.isEmpty ? null : v}),
        ),
        gap,
        for (final p in problems) Padding(padding: const EdgeInsets.only(bottom: 4), child: Text(p, style: TextStyle(color: scheme.error))),
      ]);
    }
    final layers = m.scene.regions.reversed.toList();
    return Material(
      color: scheme.surface,
      child: ListView(padding: const EdgeInsets.all(16), children: [
        ...children,
        const Divider(height: 32),
        Text('Areas (top first)', style: Theme.of(context).textTheme.titleSmall),
        for (final l in layers)
          ListTile(
            dense: true,
            selected: l['id'] == m.selectedId,
            title: Text(l['title'] as String? ?? ''),
            subtitle: Text(l['shape'] as String),
            trailing: m.regionProblems(l).isEmpty ? null : Icon(Icons.error_outline, color: scheme.error, size: 18),
            onTap: () => m.select(l['id'] as String),
          ),
        if (layers.isEmpty) Text('None yet.', style: TextStyle(color: scheme.onSurfaceVariant)),
      ]),
    );
  }
}

class _ScenesBar extends StatelessWidget {
  const _ScenesBar({required this.model, required this.onAdd});
  final EditorModel model;
  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) {
    final m = model;
    return Material(
      color: Theme.of(context).colorScheme.surfaceContainer,
      child: SizedBox(
        height: 52,
        child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8), children: [
          for (final s in m.scenes)
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: InputChip(
                key: Key('scene-${s.id}'),
                label: Text(s.id == 'main' ? '${s.title} (start)' : s.title),
                selected: s.id == m.currentSceneId,
                onPressed: () => m.selectScene(s.id),
                onDeleted: s.id == 'main' ? null : () => m.removeScene(s.id),
                deleteButtonTooltipMessage: 'Remove scene (can be undone)',
              ),
            ),
          TextButton.icon(key: const Key('add-scene'), onPressed: onAdd, icon: const Icon(Icons.add), label: const Text('Add scene')),
        ]),
      ),
    );
  }
}
