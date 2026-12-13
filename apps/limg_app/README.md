# LIMG for Mac

Desktop app to view and make `.limg` linked images. Flutter, macOS first.

## Build and run (on a Mac)

```sh
# Needs Flutter 3.50+ and Xcode
cd apps/limg_app
flutter pub get
flutter run -d macos          # run in debug
flutter build macos           # build/macos/Build/Products/Release/limg_app.app
```

The app is not signed. The first time, right-click the app and choose
**Open** to get past the "unidentified developer" warning.

## Tests (any OS)

```sh
flutter test      # widget and flow tests; some call python3 tools/limg_validate.py
flutter analyze
```

## Layout

- `lib/viewer/`: scene view, hit testing, link confirmation
- `lib/editor/`: editor model (undo/redo), canvas tools, panel
- `lib/platform/`: file dialogs and the Finder open-file channel
- `macos/Runner/`: `AppDelegate.swift` (open-file bridge), `Info.plist`
  (document type `org.limg.limg`), sandbox entitlements

Security: files are untrusted, links are http/https only and always confirmed
before opening; nothing inside a file is executed.
