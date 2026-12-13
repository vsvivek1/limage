import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/gestures.dart' show PointerDeviceKind;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:limg/limg.dart';
import 'package:limg_app/app.dart';
import 'package:limg_app/editor/editor_model.dart';
import 'package:limg_app/editor/image_import.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers.dart';

late FakeFiles files;
late FakeOpener opener;

Future<void> start(WidgetTester t) async {
  await desktop(t);
  files = FakeFiles();
  opener = FakeOpener();
  await t.pumpWidget(LimgApp(files: files, openUrl: opener.call));
  await t.pumpAndSettle();
}

Future<void> newFromPhoto(WidgetTester t) async {
  files.nextImages.add((name: 'photo.jpg', bytes: repoFile('conformance/fixtures/photo.jpg')));
  await t.tap(find.byKey(const Key('home-new')));
  await t.pumpAndSettle();
  expect(find.byKey(const Key('canvas')), findsOneWidget);
}

Offset at(WidgetTester t, double nx, double ny) {
  final r = t.getRect(find.byKey(const Key('canvas')));
  return r.topLeft + Offset(nx * r.width, ny * r.height);
}

Future<void> drag(WidgetTester t, Offset a, Offset b) async {
  final g = await t.startGesture(a, kind: PointerDeviceKind.mouse);
  for (var i = 1; i <= 6; i++) {
    await g.moveTo(Offset.lerp(a, b, i / 6)!);
    await t.pump();
  }
  await g.up();
  await t.pumpAndSettle();
}

Future<void> tool(WidgetTester t, String name) async {
  await t.tap(find.byKey(Key('tool-$name')));
  await t.pumpAndSettle();
}

Future<void> typeInto(WidgetTester t, Key key, String text) async {
  await t.enterText(find.byKey(key), text);
  await t.testTextInput.receiveAction(TextInputAction.done);
  await t.pumpAndSettle();
}

EditorModel model(WidgetTester t) => t.state<AppShellState>(find.byType(AppShell)).editor;

void main() {
  testWidgets('make a picture with a link, save it, and the file is valid everywhere', (t) async {
    await start(t);
    await newFromPhoto(t);
    await tool(t, 'rectangle');
    await drag(t, at(t, 0.1, 0.1), at(t, 0.4, 0.3));
    expect(model(t).scene.regions, hasLength(1));
    await typeInto(t, const Key('region-title'), 'Join the meeting');
    await typeInto(t, const Key('region-url'), 'https://example.com/join');
    await t.tap(find.byKey(const Key('save')));
    await t.pumpAndSettle();
    final bytes = files.written['/tmp/out.limg']!;
    final doc = readLimg(bytes).document!;
    final r = doc.scenes.first.regions.single;
    expect(r.title, 'Join the meeting');
    expect(r.url, 'https://example.com/join');
    expect(((r.coordinates['x'] as num) - 0.1).abs(), lessThan(0.01));
    expect(((r.coordinates['width'] as num) - 0.3).abs(), lessThan(0.01));
    final out = File('${Directory.systemTemp.createTempSync('limg').path}/a.limg')..writeAsBytesSync(bytes);
    final py = Process.runSync('python3', ['-I', '$repo/tools/limg_validate.py', out.path]);
    expect(py.stdout as String, contains(': valid'));
    expect(model(t).dirty, isFalse);
  });

  testWidgets('will not save an area whose link is unsafe', (t) async {
    await start(t);
    await newFromPhoto(t);
    await tool(t, 'rectangle');
    await drag(t, at(t, 0.1, 0.1), at(t, 0.4, 0.3));
    await typeInto(t, const Key('region-url'), 'javascript:alert(1)');
    await t.tap(find.byKey(const Key('save')));
    await t.pumpAndSettle();
    expect(files.written, isEmpty);
    expect(find.textContaining('Fix this before saving'), findsOneWidget);
  });

  testWidgets('undo, redo, duplicate and delete with the keyboard', (t) async {
    await start(t);
    await newFromPhoto(t);
    await tool(t, 'rectangle');
    await drag(t, at(t, 0.1, 0.1), at(t, 0.3, 0.3));
    final m = model(t);
    Future<void> keys(List<LogicalKeyboardKey> k) async {
      for (final x in k) {
        await t.sendKeyDownEvent(x);
      }
      for (final x in k.reversed) {
        await t.sendKeyUpEvent(x);
      }
      await t.pumpAndSettle();
    }

    await keys([LogicalKeyboardKey.meta, LogicalKeyboardKey.keyD]);
    expect(m.scene.regions, hasLength(2));
    await keys([LogicalKeyboardKey.meta, LogicalKeyboardKey.keyZ]);
    expect(m.scene.regions, hasLength(1));
    await keys([LogicalKeyboardKey.meta, LogicalKeyboardKey.shift, LogicalKeyboardKey.keyZ]);
    expect(m.scene.regions, hasLength(2));
    await t.tapAt(at(t, 0.27, 0.27)); // the copy is on top here; focus the canvas
    await t.pumpAndSettle();
    await keys([LogicalKeyboardKey.delete]);
    expect(m.scene.regions, hasLength(1));
  });

  testWidgets('draws circles, polygons and freehand shapes; moves and resizes', (t) async {
    await start(t);
    await newFromPhoto(t);
    final m = model(t);
    await tool(t, 'circle');
    await drag(t, at(t, 0.1, 0.5), at(t, 0.3, 0.8));
    expect(m.scene.regions.last['shape'], 'circle');

    await tool(t, 'polygon');
    for (final p in [(0.5, 0.1), (0.7, 0.1), (0.6, 0.3)]) {
      await t.tapAt(at(t, p.$1, p.$2));
      await t.pump(const Duration(milliseconds: 400));
    }
    await t.sendKeyEvent(LogicalKeyboardKey.enter);
    await t.pumpAndSettle();
    expect(m.scene.regions.last['shape'], 'polygon');
    expect(((m.scene.regions.last['coordinates'] as Map)['points'] as List), hasLength(3));

    await tool(t, 'freeform');
    final g = await t.startGesture(at(t, 0.5, 0.5), kind: PointerDeviceKind.mouse);
    for (var i = 0; i <= 24; i++) {
      final a = i / 24 * 6.283;
      await g.moveTo(at(t, 0.65 + 0.1 * -_cos(a) , 0.65 + 0.1 * _sin(a)));
      await t.pump();
    }
    await g.up();
    await t.pumpAndSettle();
    expect(m.scene.regions.last['shape'], 'path');
    expect(m.scene.regions, hasLength(3));

    // Move the circle by dragging its middle (select tool is active again).
    final before = Map.of(m.scene.regions.first['coordinates'] as Map);
    await t.tapAt(at(t, 0.2, 0.6));
    await t.pumpAndSettle();
    await drag(t, at(t, 0.2, 0.6), at(t, 0.25, 0.6));
    final after = m.scene.regions.first['coordinates'] as Map;
    expect((after['cx'] as num) - (before['cx'] as num), closeTo(0.05, 0.01));
    expect(after['r'], before['r']);
    // One undo step for the whole drag.
    m.undo();
    expect((m.scene.regions.first['coordinates'] as Map)['cx'], before['cx']);
    // New areas need a link before saving; the maker says so instead of writing a bad file.
    expect(m.firstProblem(), contains('Enter a link'));
  }, skip: false);

  testWidgets('adds a scene, links an area to it, and the preview follows the link', (t) async {
    await start(t);
    await newFromPhoto(t);
    final m = model(t);
    files.nextImages.add((name: 'shelf.jpg', bytes: repoFile('conformance/fixtures/photo.jpg')));
    await t.tap(find.byKey(const Key('add-scene')));
    await t.pumpAndSettle();
    expect(m.scenes, hasLength(2));
    await t.tap(find.byKey(const Key('scene-main')));
    await t.pumpAndSettle();
    await tool(t, 'rectangle');
    await drag(t, at(t, 0.1, 0.1), at(t, 0.5, 0.5));
    await t.tap(find.text('Open a link').last);
    await t.pumpAndSettle();
    await t.tap(find.text('Go to another scene').last);
    await t.pumpAndSettle();
    expect((m.selected!['action'] as Map)['sceneId'], 'scene-1');
    await t.tap(find.text('Preview'));
    await t.pumpAndSettle();
    final r = t.getRect(find.descendant(of: find.byKey(const Key('preview')), matching: find.byKey(const Key('areas'))));
    await t.tapAt(r.topLeft + Offset(0.3 * r.width, 0.3 * r.height));
    await t.pumpAndSettle();
    expect(find.descendant(of: find.byKey(const Key('preview')), matching: find.text('shelf')), findsOneWidget);
  });

  testWidgets('opens a file, views it, edits it', (t) async {
    await start(t);
    files.nextLimg = (path: '/x/library-scenes.limg', bytes: repoFile('samples/library-scenes.limg'));
    await t.tap(find.byKey(const Key('home-open')));
    await t.pumpAndSettle();
    expect(find.text('Town library guide'), findsWidgets);
    await t.tap(find.text('Edit'));
    await t.pumpAndSettle();
    expect(model(t).scenes, hasLength(3));
    expect(find.byKey(const Key('canvas')), findsOneWidget);
  });

  testWidgets('refuses a damaged file with a clear message', (t) async {
    await start(t);
    files.nextLimg = (path: '/x/bad.limg', bytes: repoFile('conformance/invalid/E021-hash-mismatch.limg'));
    await t.tap(find.byKey(const Key('home-open')));
    await t.pumpAndSettle();
    expect(find.textContaining('changed or damaged'), findsOneWidget);
  });

  test('import keeps JPEG/PNG/WebP bytes, rotates EXIF-rotated photos', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    final jpg = repoFile('conformance/fixtures/photo.jpg');
    final same = await importImage('p.jpg', jpg);
    expect(same.bytes, jpg);
    final rotated = readLimg(repoFile('conformance/valid/exif-orientation-warning.limg')).document!;
    final src = rotated.entry(rotated.scenes.first.image.path);
    final h = readImageHeader(src)!;
    final out = await importImage('r.jpg', src);
    expect(out.ext, 'png');
    expect(readImageHeader(out.bytes)!.orientation, isNull);
    // Orientation 5–8 swaps width and height.
    if (h.orientation! >= 5) {
      expect((out.width, out.height), (h.height, h.width));
    } else {
      expect((out.width, out.height), (h.width, h.height));
    }
  });
}

double _cos(double a) => math.cos(a);
double _sin(double a) => math.sin(a);
