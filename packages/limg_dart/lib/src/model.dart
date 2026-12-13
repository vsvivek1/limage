/// Read-only typed views over a validated manifest (SPECIFICATION.md §5–§8).
///
/// The manifest stays a JSON map so unknown properties and extensions
/// survive a round trip; these classes only add convenient accessors.
library;

typedef Json = Map<String, Object?>;

class Rect {
  const Rect(this.x, this.y, this.width, this.height);
  final double x, y, width, height;
  factory Rect.fromJson(Json j) => Rect(_d(j['x']), _d(j['y']), _d(j['width']), _d(j['height']));
  Json toJson() => {'x': x, 'y': y, 'width': width, 'height': height};
  @override
  String toString() => 'Rect($x, $y, $width, $height)';
}

double _d(Object? v) => (v as num).toDouble();

class ImageRef {
  ImageRef(this.json);
  final Json json;
  String get path => json['path'] as String;
  String get mime => json['mime'] as String;
  int get width => (json['width'] as num).toInt();
  int get height => (json['height'] as num).toInt();
  int get bytes => (json['bytes'] as num).toInt();
  String get sha256 => json['sha256'] as String;
  String? get alt => json['alt'] as String?;
}

class Region {
  Region(this.json);
  final Json json;
  String get id => json['id'] as String;
  String get title => json['title'] as String;
  String? get description => json['description'] as String?;
  String? get tooltip => json['tooltip'] as String?;
  String get shape => json['shape'] as String;
  Json get coordinates => json['coordinates'] as Json;
  Rect? get bounds => json['bounds'] == null ? null : Rect.fromJson(json['bounds'] as Json);
  Json? get action => json['action'] as Json?;
  String? get actionType => action?['type'] as String?;

  /// URL of an `openUrl` action, else null (not yet checked for safety).
  String? get url => actionType == 'openUrl' ? action!['url'] as String? : null;

  /// Target of a `goToScene` action, else null.
  String? get sceneTarget => actionType == 'goToScene' ? action!['sceneId'] as String? : null;
  String? get fillRule => coordinates['fillRule'] as String?;
}

/// A scene as used by viewers: `main` is the top-level image and regions.
class LimgScene {
  LimgScene(this.id, this.title, this.description, this.image, this.regions);
  final String id;
  final String title;
  final String? description;
  final ImageRef image;
  final List<Region> regions;
}

List<LimgScene> scenesOf(Json m) {
  final meta = m['metadata'] as Json?;
  final image = ImageRef(m['image'] as Json);
  final main = LimgScene(
    'main',
    (meta?['title'] as String?) ?? image.alt ?? 'Main',
    null,
    image,
    [for (final r in m['regions'] as List) Region(r as Json)],
  );
  return [
    main,
    for (final s in (m['scenes'] as List?) ?? const [])
      LimgScene(
        (s as Json)['id'] as String,
        s['title'] as String,
        s['description'] as String?,
        ImageRef(s['image'] as Json),
        [for (final r in s['regions'] as List) Region(r as Json)],
      ),
  ];
}
