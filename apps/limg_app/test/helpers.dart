import 'dart:io';
import 'dart:typed_data';

import 'dart:ui' show Size;

import 'package:flutter_test/flutter_test.dart';
import 'package:limg_app/platform/files.dart';

const repo = '../..';
Uint8List repoFile(String p) => File('$repo/$p').readAsBytesSync();

/// In-memory file service: records writes, returns canned picks.
class FakeFiles implements FileService {
  ({String path, Uint8List bytes})? nextLimg;
  final List<({String name, Uint8List bytes})> nextImages = [];
  String? saveTo = '/tmp/out.limg';
  final Map<String, Uint8List> written = {};

  @override
  Future<({String path, Uint8List bytes})?> openLimg() async => nextLimg;
  @override
  Future<({String name, Uint8List bytes})?> openImage() async => nextImages.isEmpty ? null : nextImages.removeAt(0);
  @override
  Future<String?> saveLocation(String suggestedName) async => saveTo;
  @override
  Future<void> write(String path, Uint8List bytes) async => written[path] = bytes;
  @override
  Future<Uint8List> read(String path) async => written[path] ?? File(path).readAsBytesSync();
}

/// Records opened URLs instead of launching a browser.
class FakeOpener {
  final List<Uri> opened = [];
  Future<bool> call(Uri u) async {
    opened.add(u);
    return true;
  }
}

Future<void> desktop(WidgetTester t) async {
  t.view.physicalSize = const Size(1280, 860);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
}
