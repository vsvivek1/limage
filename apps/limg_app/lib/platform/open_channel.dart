import 'package:flutter/services.dart';

/// Files macOS asks the app to open (double-click in Finder, "Open With",
/// dropping on the Dock icon). See macos/Runner/AppDelegate.swift.
class OpenFileChannel {
  static const _channel = MethodChannel('org.limg/open-files');

  /// Listen for files; also returns the ones that arrived before Flutter started.
  static Future<List<String>> listen(void Function(List<String> paths) onFiles) async {
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'openFiles') onFiles((call.arguments as List).cast<String>());
    });
    try {
      return ((await _channel.invokeMethod<List>('initialFiles')) ?? const []).cast<String>();
    } on MissingPluginException {
      return const []; // not on macOS (tests, other platforms)
    }
  }
}
