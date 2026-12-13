import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:limg/limg.dart';
import 'package:test/test.dart';

const repo = '../..';

Uint8List file(String p) => File('$repo/$p').readAsBytesSync();

void main() {
  test('hit testing matches the TypeScript golden grid exactly', () {
    final golden = (jsonDecode(File('$repo/conformance/hit-golden.json').readAsStringSync()) as Map).cast<String, Map>();
    const n = 41;
    var checked = 0;
    final diffs = <String>[];
    for (final MapEntry(key: f, value: scenes) in golden.entries) {
      final doc = readLimg(file('conformance/$f')).document!;
      for (final MapEntry(key: sid, value: row) in scenes.entries) {
        final s = doc.scene(sid as String)!;
        for (var j = 0; j < n; j++) {
          for (var i = 0; i < n; i++) {
            final got = hitTest(s.regions, i / (n - 1), j / (n - 1), s.image.width, s.image.height)?.id;
            if (got != (row as List)[j * n + i]) diffs.add('$f/$sid ($i,$j): $got vs ${row[j * n + i]}');
            checked++;
          }
        }
      }
    }
    expect(diffs, isEmpty);
    expect(checked, greaterThan(10000));
  });

  test('round trip: write, read back, same manifest content', () {
    final doc = readLimg(file('samples/library-scenes.limg')).document!;
    final files = {for (final s in doc.scenes) s.image.path: doc.entry(s.image.path)};
    final bytes = writeLimg(doc.manifest, files);
    final again = readLimg(bytes);
    expect(again.errors, isEmpty);
    expect(JsonSchema.deepEqual(again.document!.manifest, doc.manifest), isTrue);
    // Deterministic output.
    expect(writeLimg(doc.manifest, files), bytes);
  });

  test('files written by Dart pass the Python validator', () {
    final doc = readLimg(file('samples/map-all-shapes.limg')).document!;
    final out = File('${Directory.systemTemp.createTempSync('limg').path}/x.limg')
      ..writeAsBytesSync(writeLimg(doc.manifest, {doc.scenes.first.image.path: doc.entry(doc.scenes.first.image.path)}));
    final r = Process.runSync('python3', ['-I', '$repo/tools/limg_validate.py', out.path]);
    expect(r.stdout as String, contains(': valid'), reason: '${r.stdout}${r.stderr}');
  });

  test('writer fills sizes, hashes and dimensions, and refuses bad input', () {
    final jpg = file('conformance/fixtures/photo.jpg');
    final draft = <String, Object?>{
      'format': 'LIMG',
      'version': '1.0',
      'image': {'path': 'image/photo.jpg', 'alt': 'Photo'},
      'regions': [
        {'id': 'a', 'title': 'A', 'shape': 'rectangle', 'coordinates': {'x': 0.1, 'y': 0.1, 'width': 0.2, 'height': 0.2},
         'action': {'type': 'openUrl', 'url': 'https://example.org/'}},
      ],
    };
    final doc = readLimg(writeLimg(draft, {'image/photo.jpg': jpg})).document!;
    expect(doc.scenes.first.image.width, 800);
    expect(doc.scenes.first.image.bytes, jpg.length);
    expect(() => writeLimg(draft, {}), throwsA(isA<LimgWriteError>()));
    final bad = jsonDecode(jsonEncode(draft)) as Map<String, Object?>;
    ((bad['regions'] as List)[0] as Map)['action'] = {'type': 'openUrl', 'url': 'javascript:alert(1)'};
    expect(() => writeLimg(bad, {'image/photo.jpg': jpg}), throwsA(isA<LimgWriteError>()));
  });

  group('strict JSON', () {
    Object? p(String s) => parseStrictJson(s);
    String code(String s) {
      try {
        p(s);
        return 'ok';
      } on FatalIssue catch (e) {
        return e.issue.code;
      }
    }

    test('rejects duplicates, lone surrogates, deep nesting, trailing data', () {
      expect(code('{"a":1,"a":2}'), 'E010');
      expect(code(r'"\ud800"'), 'E010');
      expect(code('${'[' * 40}${']' * 40}'), 'E010');
      expect(code('{} x'), 'E010');
      expect(code('[1e400]'), 'E010');
      expect(code(r'"😀"'), 'ok');
    });
    test('BOM and bad UTF-8 are rejected', () {
      expect(() => decodeUtf8Strict([0xef, 0xbb, 0xbf, 0x7b, 0x7d]), throwsA(isA<FatalIssue>()));
      expect(() => decodeUtf8Strict([0xc0, 0x80]), throwsA(isA<FatalIssue>()));
    });
  });

  test('fuzz: random byte flips never crash the reader', () {
    final base = file('samples/business-card.limg');
    var seed = 42;
    int rnd(int n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (var k = 0; k < 2000; k++) {
      final b = Uint8List.fromList(base);
      for (var f = 0; f < 1 + rnd(4); f++) {
        b[rnd(b.length)] = rnd(256);
      }
      final r = readLimg(b); // must return, never throw
      expect(r.ok || r.errors.isNotEmpty, isTrue);
    }
  });

  test('URL safety', () {
    expect(checkActionUrl('https://example.com/a@b'), isNull);
    expect(checkActionUrl('https://user:pw@example.com/'), isNotNull);
    expect(checkActionUrl('javascript:alert(1)'), isNotNull);
    expect(checkActionUrl('mailto:a@example.com'), isNull);
    expect(checkActionUrl('tel:+15550100'), isNull);
  });
}
