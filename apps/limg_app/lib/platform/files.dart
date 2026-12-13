import 'dart:io';
import 'dart:typed_data';

import 'package:file_selector/file_selector.dart';

const limgTypes = XTypeGroup(label: 'LIMG files', extensions: ['limg'], uniformTypeIdentifiers: ['org.limg.limg'], mimeTypes: ['application/vnd.limg']);
const imageTypes = XTypeGroup(
  label: 'Pictures',
  extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'tif', 'tiff', 'gif'],
  uniformTypeIdentifiers: ['public.image'],
);

/// File access behind an interface, so tests can replace it.
abstract class FileService {
  Future<({String path, Uint8List bytes})?> openLimg();
  Future<({String name, Uint8List bytes})?> openImage();
  Future<String?> saveLocation(String suggestedName);
  Future<void> write(String path, Uint8List bytes);
  Future<Uint8List> read(String path);
}

class NativeFileService implements FileService {
  const NativeFileService();

  @override
  Future<({String path, Uint8List bytes})?> openLimg() async {
    final f = await openFile(acceptedTypeGroups: const [limgTypes]);
    if (f == null) return null;
    return (path: f.path, bytes: await f.readAsBytes());
  }

  @override
  Future<({String name, Uint8List bytes})?> openImage() async {
    final f = await openFile(acceptedTypeGroups: const [imageTypes]);
    if (f == null) return null;
    return (name: f.name, bytes: await f.readAsBytes());
  }

  @override
  Future<String?> saveLocation(String suggestedName) async =>
      (await getSaveLocation(suggestedName: suggestedName, acceptedTypeGroups: const [limgTypes]))?.path;

  @override
  Future<void> write(String path, Uint8List bytes) => File(path).writeAsBytes(bytes, flush: true);

  @override
  Future<Uint8List> read(String path) => File(path).readAsBytes();
}
