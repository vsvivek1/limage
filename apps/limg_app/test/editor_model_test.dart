import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:limg/limg.dart';
import 'package:limg_app/editor/editor_model.dart';

import 'helpers.dart';

final photo = ImportedImage(name: 'Photo One.jpg', bytes: repoFile('conformance/fixtures/photo.jpg'), width: 800, height: 600, ext: 'jpg');

EditorModel fresh() => EditorModel()..reset(photo);

void main() {
  test('starts a document from an image', () {
    final m = fresh();
    expect(m.title, 'Photo One');
    expect(m.scene.imagePath, 'image/photo-one.jpg');
    expect(m.canUndo, isFalse);
  });

  test('undo and redo restore regions and the selection', () {
    final m = fresh();
    final r = m.addRegion('rectangle', {'x': 0.1, 'y': 0.1, 'width': 0.2, 'height': 0.2});
    m.duplicate();
    final copyId = m.selectedId;
    expect(m.scene.regions, hasLength(2));
    m.undo();
    expect(m.scene.regions, hasLength(1));
    expect(m.selectedId, r['id']);
    m.redo();
    expect(m.scene.regions, hasLength(2));
    expect(m.selectedId, copyId);
  });

  test('keeps moved regions inside the image', () {
    final m = fresh();
    final r = m.addRegion('rectangle', {'x': 0.8, 'y': 0.8, 'width': 0.1, 'height': 0.1});
    m.moveRegion(r['id'] as String, 0.5, 0.5);
    expect(m.scene.regions.first['coordinates'], {'x': 0.9, 'y': 0.9, 'width': 0.1, 'height': 0.1});
  });

  test('keeps circles round when resized', () {
    final m = fresh();
    final r = m.addRegion('circle', {'cx': 0.5, 'cy': 0.5, 'r': 0.1});
    m.resizeRegion(r['id'] as String, const Rect(0.2, 0.2, 0.4, 0.1));
    expect(((m.scene.regions.first['coordinates'] as Map)['r'] as num).toDouble(), closeTo(30 / 800, 1e-5));
  });

  test('reports problems that block saving', () {
    final m = fresh();
    final r = m.addRegion('rectangle', {'x': 0, 'y': 0, 'width': 0.1, 'height': 0.1});
    final id = r['id'] as String;
    expect(m.regionProblems(m.selected!), ['Enter a link (https://, mailto: or tel:).']);
    m.updateRegion(id, {'action': {'type': 'openUrl', 'url': 'javascript:alert(1)'}});
    expect(m.regionProblems(m.selected!).first, startsWith('Link:'));
    m.updateRegion(id, {'action': {'type': 'openUrl', 'url': 'https://example.org/'}});
    expect(m.regionProblems(m.selected!), isEmpty);
    expect(m.firstProblem(), isNull);
  });

  test('saves a file the strict reader and the Python validator accept, scenes included', () {
    final m = fresh();
    final a = m.addRegion('rectangle', {'x': 0.1, 'y': 0.1, 'width': 0.2, 'height': 0.2});
    m.updateRegion(a['id'] as String, {'action': {'type': 'openUrl', 'url': 'https://example.org/'}});
    final b = m.addRegion('ellipse', {'cx': 0.5, 'cy': 0.5, 'rx': 0.1, 'ry': 0.2});
    m.addRegion('path', {
      'commands': [['M', 0.6, 0.6], ['Q', 0.7, 0.5, 0.8, 0.6], ['L', 0.7, 0.8], ['Z']],
    });
    m.updateRegion(m.selectedId!, {'action': {'type': 'none'}});
    final sceneId = m.addScene(photo);
    m.selectScene('main');
    m.updateRegion(b['id'] as String, {'action': {'type': 'goToScene', 'sceneId': sceneId}});
    final bytes = m.build();
    final res = readLimg(bytes);
    expect(res.errors, isEmpty);
    expect(res.document!.scenes, hasLength(2));
    expect(m.toDraft().files.keys.toList()..sort(), ['image/photo-one.jpg', 'image/scenes/photo-one.jpg']);
    final out = File('${Directory.systemTemp.createTempSync('limg').path}/m.limg')..writeAsBytesSync(bytes);
    final py = Process.runSync('python3', ['-I', '$repo/tools/limg_validate.py', out.path]);
    expect(py.stdout as String, contains(': valid'), reason: '${py.stdout}${py.stderr}');

    final again = EditorModel()..load(res.document!);
    expect([for (final s in again.scenes) s.regions.length], [3, 0]);
  });

  test('removing a scene is undoable and unlinks areas that pointed to it', () {
    final m = fresh();
    final id = m.addScene(photo);
    m.selectScene('main');
    final r = m.addRegion('rectangle', {'x': 0, 'y': 0, 'width': 0.1, 'height': 0.1});
    m.updateRegion(r['id'] as String, {'action': {'type': 'goToScene', 'sceneId': id}});
    m.removeScene(id);
    expect(m.scenes, hasLength(1));
    expect((m.scene.regions.first['action'] as Map)['type'], 'none');
    m.undo();
    expect(m.scenes.map((s) => s.id), contains(id));
  });

  test('helpers', () {
    expect(sanitizeEntryName('../Évil Name!!.PNG'), 'vil-name-');
    expect(sanitizeEntryName('...'), 'image');
    expect(simplify([for (var i = 0; i < 50; i++) (i.toDouble(), i * 2.0)], 0.5), [(0.0, 0.0), (49.0, 98.0)]);
    final cmds = freeformCommands([(0.1, 0.1), (0.5, 0.1), (0.5, 0.5), (0.1, 0.5)], 800, 600);
    expect(cmds.first.first, 'M');
    expect(cmds.last, ['Z']);
    final wb = withBounds({'id': 'a', 'title': 'a', 'shape': 'circle', 'coordinates': {'cx': 0.5, 'cy': 0.5, 'r': 0.1}}, 800, 600);
    final bounds = wb['bounds'] as Map;
    expect(bounds['x'] as double, lessThanOrEqualTo(0.4));
    expect((bounds['y'] as double), lessThanOrEqualTo(0.5 - 80 / 600));
  });
}
