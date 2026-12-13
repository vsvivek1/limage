import Cocoa
import FlutterMacOS

/// Passes files that macOS asks us to open (Finder double-click, "Open With",
/// drop on the Dock icon) to Dart over the 'org.limg/open-files' channel.
/// Files that arrive before Flutter is ready are queued and handed over when
/// Dart calls 'initialFiles'. See lib/platform/open_channel.dart.
@main
class AppDelegate: FlutterAppDelegate {
  private var pending: [String] = []
  private var channel: FlutterMethodChannel?
  private var dartReady = false  // set once Dart has asked for 'initialFiles'

  override func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return true
  }

  override func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
    return true
  }

  func attach(_ controller: FlutterViewController) {
    let ch = FlutterMethodChannel(
      name: "org.limg/open-files", binaryMessenger: controller.engine.binaryMessenger)
    ch.setMethodCallHandler { [weak self] call, result in
      guard let self = self else { return result(nil) }
      if call.method == "initialFiles" {
        result(self.pending)
        self.pending = []
        self.dartReady = true
      } else {
        result(FlutterMethodNotImplemented)
      }
    }
    channel = ch
  }

  override func application(_ application: NSApplication, open urls: [URL]) {
    let paths = urls.filter { $0.isFileURL }.map { $0.path }
    if paths.isEmpty { return }
    if let ch = channel, dartReady {
      ch.invokeMethod("openFiles", arguments: paths)
    } else {
      pending.append(contentsOf: paths)
    }
  }
}
