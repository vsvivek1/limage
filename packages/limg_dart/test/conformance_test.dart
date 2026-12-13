import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:limg/limg.dart';
import 'package:test/test.dart';

const repo = '../..';
final corpus = '$repo/conformance';
final expected = (jsonDecode(File('$corpus/expected.json').readAsStringSync()) as Map).cast<String, List>();

Uint8List load(String f) => File('$corpus/$f').readAsBytesSync();

void main() {
  group('conformance corpus (Dart reader)', () {
    test('has files', () => expect(expected.length, greaterThan(30)));
    for (final f in expected.keys) {
      test(f, () {
        final r = readLimg(load(f));
        final codes = r.errors.map((e) => e.code).toList();
        if (expected[f]!.isEmpty) {
          expect(codes, isEmpty, reason: r.errors.join('\n'));
          expect(r.document, isNotNull);
        } else {
          expect(r.ok, isFalse);
          expect(codes, contains(expected[f]![0]));
          expect(r.document, isNull);
        }
      });
    }
    test('warns about EXIF orientation', () {
      final r = readLimg(load('valid/exif-orientation-warning.limg'));
      expect(r.warnings.map((w) => w.code), contains('W003'));
    });
  });

  test('Dart, Python (and so TypeScript) report the same error codes for every corpus file', () {
    final files = expected.keys.toList();
    final out = Process.runSync('python3', ['-I', '$repo/tools/limg_validate.py', '--json', ...files.map((f) => '$corpus/$f')]);
    final py = (jsonDecode(out.stdout as String) as Map).cast<String, List>();
    final mismatches = <String>[];
    for (final f in files) {
      final dart = readLimg(load(f)).errors.map((e) => e.code).toSet().toList()..sort();
      final p = py['$corpus/$f']!.cast<String>().where((c) => c.startsWith('E')).toSet().toList()..sort();
      if (dart.join(',') != p.join(',')) mismatches.add('$f: dart=$dart py=$p');
    }
    expect(mismatches, isEmpty);
  });

  group('spec/examples manifests', () {
    final ex = '$repo/spec/examples';
    for (final f in Directory('$ex/valid').listSync().whereType<File>()) {
      test('valid/${f.uri.pathSegments.last}', () {
        final issues = validateManifest(parseStrictJson(f.readAsStringSync()));
        expect(issues.where((i) => i.isError), isEmpty, reason: issues.join('\n'));
      });
    }
    for (final f in Directory('$ex/invalid').listSync().whereType<File>()) {
      final name = f.uri.pathSegments.last;
      test('invalid/$name', () {
        final codes = validateManifest(parseStrictJson(f.readAsStringSync())).map((i) => i.code);
        expect(codes, contains(name.split('-')[0]));
      });
    }
  });

  test('embedded schema matches FORMAT_SCHEMA.json (run tool/sync_schema.dart if not)', () {
    final file = jsonDecode(File('$repo/FORMAT_SCHEMA.json').readAsStringSync());
    expect(JsonSchema.deepEqual(JsonSchema.format().root, file), isTrue);
  });
}
