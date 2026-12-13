
import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:limg/limg.dart';

import 'editor/editor_canvas.dart';
import 'editor/editor_model.dart';
import 'editor/editor_screen.dart';
import 'editor/image_import.dart';
import 'platform/files.dart';
import 'platform/open_channel.dart';
import 'viewer/viewer_screen.dart';

/// Plain-language explanations for the most common errors.
const _friendly = {
  'E001': 'This is not a LIMG file.',
  'E002': 'This file is not a LIMG file, or it is damaged.',
  'E006': 'This file is damaged (checksum mismatch).',
  'E007': 'This file is too large or too complex to open safely.',
  'E012': 'This file needs a newer version of LIMG.',
  'E021': 'This file has been changed or damaged since it was made.',
};

String explainErrors(List<Issue> errors) =>
    errors.isEmpty ? '' : (_friendly[errors.first.code] ?? 'This LIMG file is not valid.');

class LimgApp extends StatelessWidget {
  const LimgApp({super.key, this.files = const NativeFileService(), this.openUrl = defaultOpenUrl});
  final FileService files;
  final UrlOpener openUrl;

  @override
  Widget build(BuildContext context) {
    const seed = Color(0xFF2563EB);
    return MaterialApp(
      title: 'LIMG',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorSchemeSeed: seed, useMaterial3: true),
      darkTheme: ThemeData(colorSchemeSeed: seed, brightness: Brightness.dark, useMaterial3: true),
      home: AppShell(files: files, openUrl: openUrl),
    );
  }
}

enum Page { home, viewer, editor }

/// Holds what is open (nothing, a file in the viewer, or the maker) and
/// owns the Mac menu bar and keyboard shortcuts.
class AppShell extends StatefulWidget {
  const AppShell({super.key, required this.files, required this.openUrl});
  final FileService files;
  final UrlOpener openUrl;

  @override
  State<AppShell> createState() => AppShellState();
}

class AppShellState extends State<AppShell> {
  Page page = Page.home;
  LimgDocument? document;
  String? path;
  final editor = EditorModel();
  final _editorKey = GlobalKey<EditorScreenState>();
  final _viewerKey = GlobalKey<ViewerScreenState>();
  String? error;

  @override
  void initState() {
    super.initState();
    editor.addListener(() => setState(() {}));
    OpenFileChannel.listen((paths) => paths.isNotEmpty ? openPath(paths.first) : null).then((initial) {
      if (initial.isNotEmpty) openPath(initial.first);
    });
  }

  void _say(String msg, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(msg, key: const Key('status')), behavior: SnackBarBehavior.floating, width: 520,
          backgroundColor: isError ? Theme.of(context).colorScheme.error : null));
  }

  Future<bool> _confirmDiscard() async {
    if (page != Page.editor || !editor.dirty) return true;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Discard unsaved changes?'),
        content: const Text('Your changes to this picture have not been saved.'),
        actions: [
          TextButton(autofocus: true, onPressed: () => Navigator.pop(c, false), child: const Text('Keep editing')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Discard')),
        ],
      ),
    );
    return ok ?? false;
  }

  /// Open .limg bytes in the viewer. Invalid files are refused with a reason.
  Future<void> openBytes(Uint8List bytes, String? fromPath) async {
    if (!await _confirmDiscard()) return;
    final r = readLimg(bytes);
    if (!r.ok) {
      setState(() {
        error = '${explainErrors(r.errors)}\n\nDetails: ${r.errors.first}';
        page = Page.home;
      });
      return;
    }
    setState(() {
      error = null;
      document = r.document;
      path = fromPath;
      page = Page.viewer;
    });
  }

  Future<void> openPath(String p) async {
    try {
      await openBytes(await widget.files.read(p), p);
    } catch (e) {
      _say('Could not read $p: $e', isError: true);
    }
  }

  Future<void> openFile() async {
    final f = await widget.files.openLimg();
    if (f != null) await openBytes(f.bytes, f.path);
  }

  Future<void> newFromPicture() async {
    if (!await _confirmDiscard()) return;
    final f = await widget.files.openImage();
    if (f == null) return;
    try {
      editor.reset(await importImage(f.name, f.bytes));
      setState(() {
        path = null;
        error = null;
        page = Page.editor;
      });
    } on ImportError catch (e) {
      _say(e.message, isError: true);
    }
  }

  void editCurrent() {
    final d = document;
    if (d == null) return;
    editor.load(d);
    setState(() => page = Page.editor);
  }

  Future<void> close() async {
    if (!await _confirmDiscard()) return;
    setState(() {
      page = Page.home;
      document = null;
      path = null;
    });
  }

  // ------------------------------------------------------------ menus

  bool get _inEditor => page == Page.editor;
  EditorScreenState? get _ed => _editorKey.currentState;

  Map<ShortcutActivator, VoidCallback> get _bindings => {
        const SingleActivator(LogicalKeyboardKey.keyO, meta: true): openFile,
        const SingleActivator(LogicalKeyboardKey.keyN, meta: true): newFromPicture,
        const SingleActivator(LogicalKeyboardKey.keyW, meta: true): close,
        if (_inEditor) ...{
          const SingleActivator(LogicalKeyboardKey.keyS, meta: true): () => _ed?.save(),
          const SingleActivator(LogicalKeyboardKey.keyS, meta: true, shift: true): () => _ed?.save(saveAs: true),
          const SingleActivator(LogicalKeyboardKey.keyZ, meta: true): editor.undo,
          const SingleActivator(LogicalKeyboardKey.keyZ, meta: true, shift: true): editor.redo,
          const SingleActivator(LogicalKeyboardKey.keyD, meta: true): editor.duplicate,
          const SingleActivator(LogicalKeyboardKey.keyC, meta: true): editor.copy,
          const SingleActivator(LogicalKeyboardKey.keyV, meta: true): editor.paste,
          const SingleActivator(LogicalKeyboardKey.keyP, meta: true): () => _ed?.preview(),
        },
      };

  List<PlatformMenuItem> get _menus => [
        PlatformMenu(label: 'LIMG', menus: [
          if (PlatformProvidedMenuItem.hasMenu(PlatformProvidedMenuItemType.about))
            const PlatformProvidedMenuItem(type: PlatformProvidedMenuItemType.about),
          const PlatformMenuItemGroup(members: [
            PlatformProvidedMenuItem(type: PlatformProvidedMenuItemType.hide),
            PlatformProvidedMenuItem(type: PlatformProvidedMenuItemType.hideOtherApplications),
          ]),
          if (PlatformProvidedMenuItem.hasMenu(PlatformProvidedMenuItemType.quit))
            const PlatformProvidedMenuItem(type: PlatformProvidedMenuItemType.quit),
        ]),
        PlatformMenu(label: 'File', menus: [
          PlatformMenuItemGroup(members: [
            PlatformMenuItem(label: 'New from Picture…', shortcut: const SingleActivator(LogicalKeyboardKey.keyN, meta: true), onSelected: newFromPicture),
            PlatformMenuItem(label: 'Open…', shortcut: const SingleActivator(LogicalKeyboardKey.keyO, meta: true), onSelected: openFile),
          ]),
          PlatformMenuItemGroup(members: [
            PlatformMenuItem(label: 'Close', shortcut: const SingleActivator(LogicalKeyboardKey.keyW, meta: true), onSelected: page == Page.home ? null : close),
            PlatformMenuItem(label: 'Save', shortcut: const SingleActivator(LogicalKeyboardKey.keyS, meta: true), onSelected: _inEditor ? () => _ed?.save() : null),
            PlatformMenuItem(
                label: 'Save As…',
                shortcut: const SingleActivator(LogicalKeyboardKey.keyS, meta: true, shift: true),
                onSelected: _inEditor ? () => _ed?.save(saveAs: true) : null),
          ]),
          PlatformMenuItem(label: 'Edit This Picture', onSelected: page == Page.viewer ? editCurrent : null),
        ]),
        PlatformMenu(label: 'Edit', menus: [
          PlatformMenuItemGroup(members: [
            PlatformMenuItem(label: 'Undo', shortcut: const SingleActivator(LogicalKeyboardKey.keyZ, meta: true), onSelected: _inEditor && editor.canUndo ? editor.undo : null),
            PlatformMenuItem(label: 'Redo', shortcut: const SingleActivator(LogicalKeyboardKey.keyZ, meta: true, shift: true), onSelected: _inEditor && editor.canRedo ? editor.redo : null),
          ]),
          PlatformMenuItemGroup(members: [
            PlatformMenuItem(label: 'Copy Area', shortcut: const SingleActivator(LogicalKeyboardKey.keyC, meta: true), onSelected: _inEditor && editor.selected != null ? editor.copy : null),
            PlatformMenuItem(label: 'Paste Area', shortcut: const SingleActivator(LogicalKeyboardKey.keyV, meta: true), onSelected: _inEditor ? editor.paste : null),
            PlatformMenuItem(label: 'Duplicate Area', shortcut: const SingleActivator(LogicalKeyboardKey.keyD, meta: true), onSelected: _inEditor && editor.selected != null ? editor.duplicate : null),
            PlatformMenuItem(label: 'Delete Area', onSelected: _inEditor && editor.selected != null ? editor.deleteRegion : null),
          ]),
        ]),
        PlatformMenu(label: 'View', menus: [
          PlatformMenuItem(label: 'Preview', shortcut: const SingleActivator(LogicalKeyboardKey.keyP, meta: true), onSelected: _inEditor ? () => _ed?.preview() : null),
          PlatformMenuItem(label: 'Show Clickable Areas', onSelected: page == Page.viewer ? () => _viewerKey.currentState?.toggleHotspots() : null),
          PlatformMenuItem(label: 'Back', onSelected: page == Page.viewer ? () => _viewerKey.currentState?.back() : null),
        ]),
        PlatformMenu(label: 'Tools', menus: [
          for (final t in Tool.values)
            PlatformMenuItem(label: t.label, onSelected: _inEditor ? () => _ed?.setTool(t) : null),
        ]),
      ];

  @override
  Widget build(BuildContext context) {
    final title = switch (page) {
      Page.home => 'LIMG',
      Page.viewer => path?.split('/').last ?? document?.title ?? 'LIMG',
      Page.editor => '${editor.title}${editor.dirty ? ' — Edited' : ''}',
    };
    final body = switch (page) {
      Page.home => _Home(onOpen: openFile, onNew: newFromPicture, error: error),
      Page.viewer => ViewerScreen(key: _viewerKey, document: document!, embedded: true, onEdit: editCurrent, openUrl: widget.openUrl),
      Page.editor => EditorScreen(
          key: _editorKey,
          model: editor,
          files: widget.files,
          path: path,
          openUrl: widget.openUrl,
          onSaved: (p) => setState(() => path = p),
        ),
    };
    final scaffold = Scaffold(
      appBar: AppBar(
        toolbarHeight: 40,
        title: Text(title, style: Theme.of(context).textTheme.titleSmall),
        leading: page == Page.home ? null : IconButton(tooltip: 'Close', icon: const Icon(Icons.close), onPressed: close),
        actions: [
          if (page != Page.home) ...[
            TextButton(onPressed: openFile, child: const Text('Open…')),
            TextButton(onPressed: newFromPicture, child: const Text('New…')),
            const SizedBox(width: 8),
          ],
        ],
      ),
      body: body,
    );
    // On macOS the menu bar owns the ⌘ shortcuts; elsewhere (and in tests)
    // the same bindings are handled in Flutter.
    final isMac = defaultTargetPlatform == TargetPlatform.macOS && !kIsWeb;
    if (isMac) return PlatformMenuBar(menus: _menus, child: scaffold);
    return CallbackShortcuts(bindings: _bindings, child: Focus(autofocus: true, child: scaffold));
  }
}

class _Home extends StatelessWidget {
  const _Home({required this.onOpen, required this.onNew, this.error});
  final VoidCallback onOpen, onNew;
  final String? error;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final scheme = Theme.of(context).colorScheme;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 560),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(Icons.touch_app_outlined, size: 56, color: scheme.primary),
          const SizedBox(height: 12),
          Text('Linked images', style: t.headlineSmall),
          const SizedBox(height: 8),
          Text('Open a .limg file to view it, or make one from a picture: draw areas and link them to websites, e-mail, phone numbers or other pictures.',
              textAlign: TextAlign.center, style: t.bodyLarge?.copyWith(color: scheme.onSurfaceVariant)),
          const SizedBox(height: 24),
          Wrap(spacing: 12, runSpacing: 12, alignment: WrapAlignment.center, children: [
            FilledButton.icon(key: const Key('home-open'), onPressed: onOpen, icon: const Icon(Icons.folder_open_outlined), label: const Text('Open .limg file…')),
            OutlinedButton.icon(key: const Key('home-new'), onPressed: onNew, icon: const Icon(Icons.add_photo_alternate_outlined), label: const Text('New from picture…')),
          ]),
          if (error != null) ...[
            const SizedBox(height: 24),
            Card(
              color: scheme.errorContainer,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Semantics(liveRegion: true, child: Text(error!, key: const Key('open-error'), style: TextStyle(color: scheme.onErrorContainer))),
              ),
            ),
          ],
          const SizedBox(height: 24),
          Text('Files stay on your Mac. Links open only after you confirm.', style: t.bodySmall?.copyWith(color: scheme.onSurfaceVariant)),
        ]),
      ),
    );
  }
}
