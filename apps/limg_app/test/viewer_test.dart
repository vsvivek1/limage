import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:limg/limg.dart';
import 'package:limg_app/util/punycode.dart';
import 'package:limg_app/viewer/link_info.dart';
import 'package:limg_app/viewer/viewer_screen.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers.dart';

LimgDocument doc(String name) => readLimg(repoFile('samples/$name.limg')).document!;

Future<FakeOpener> pumpViewer(WidgetTester t, String sample) async {
  await desktop(t);
  final opener = FakeOpener();
  await t.pumpWidget(MaterialApp(home: Scaffold(body: ViewerScreen(document: doc(sample), embedded: true, openUrl: opener.call))));
  await t.pumpAndSettle();
  return opener;
}

/// Tap at normalised coordinates of the picture.
Future<void> tapAt(WidgetTester t, double nx, double ny) async {
  final r = t.getRect(find.byKey(const Key('areas')));
  await t.tapAt(r.topLeft + Offset(nx * r.width, ny * r.height));
  await t.pumpAndSettle();
}

String title(WidgetTester t) => t.widget<Text>(find.byKey(const Key('scene-title'))).data!;

void main() {
  testWidgets('asks before opening a link and shows the real destination', (t) async {
    final opener = await pumpViewer(t, 'library-scenes');
    await tapAt(t, 0.8, 0.9); // catalogue
    expect(find.byKey(const Key('destination')), findsOneWidget);
    expect(t.widget<SelectableText>(find.byKey(const Key('destination'))).data, 'https://library.example/catalogue');
    await t.tap(find.text('Cancel'));
    await t.pumpAndSettle();
    expect(opener.opened, isEmpty);
    await tapAt(t, 0.8, 0.9);
    await t.tap(find.text('Open'));
    await t.pumpAndSettle();
    expect(opener.opened, [Uri.parse('https://library.example/catalogue')]);
  });

  testWidgets('clicking empty space does nothing', (t) async {
    final opener = await pumpViewer(t, 'library-scenes');
    await tapAt(t, 0.5, 0.05);
    expect(find.byType(AlertDialog), findsNothing);
    expect(opener.opened, isEmpty);
  });

  testWidgets('navigates scenes, with back and home', (t) async {
    await pumpViewer(t, 'library-scenes');
    expect(title(t), 'Town library guide');
    await tapAt(t, 0.2, 0.5);
    expect(title(t), 'Shelf A: Fiction');
    await tapAt(t, 0.07, 0.25);
    expect(title(t), startsWith('Moby-Dick'));
    await t.tap(find.byTooltip('Back'));
    await t.pumpAndSettle();
    expect(title(t), 'Shelf A: Fiction');
    await t.tap(find.byTooltip('Home'));
    await t.pumpAndSettle();
    expect(title(t), 'Town library guide');
  });

  testWidgets('keyboard: Tab to an area, Enter to activate', (t) async {
    await pumpViewer(t, 'business-card');
    await t.tapAt(t.getRect(find.byKey(const Key('areas'))).topLeft + const Offset(2, 2)); // focus the picture
    await t.pumpAndSettle();
    await t.sendKeyEvent(LogicalKeyboardKey.tab);
    await t.sendKeyEvent(LogicalKeyboardKey.enter);
    await t.pumpAndSettle();
    expect(t.widget<SelectableText>(find.byKey(const Key('destination'))).data, '+15550100');
  });

  testWidgets('screen readers see each area by its title', (t) async {
    final h = t.ensureSemantics();
    await pumpViewer(t, 'library-scenes');
    expect(find.semantics.byLabel('Online catalogue'), findsOne);
    expect(find.semantics.byLabel('Shelf A: Fiction'), findsOne);
    h.dispose();
  });

  testWidgets('every hit agrees with package:limg on a grid of taps', (t) async {
    await pumpViewer(t, 'map-all-shapes');
    final d = doc('map-all-shapes');
    final s = d.scenes.first;
    final state = t.state<ViewerScreenState>(find.byType(ViewerScreen));
    expect(state.scene.id, 'main');
    // Each tap opens a dialog (or not) exactly when hitTest says a linked or info area is there.
    var dialogs = 0, expected = 0;
    for (var j = 1; j < 10; j++) {
      for (var i = 1; i < 10; i++) {
        final hit = hitTest(s.regions, i / 10, j / 10, s.image.width, s.image.height);
        if (hit != null && (hit.actionType == 'openUrl' || hit.actionType == 'showInfo')) expected++;
        await tapAt(t, i / 10, j / 10);
        if (find.byType(AlertDialog).evaluate().isNotEmpty) {
          dialogs++;
          await t.tap(find.text(hit?.actionType == 'showInfo' ? 'Close' : 'Cancel'));
          await t.pumpAndSettle();
        }
      }
    }
    expect(dialogs, expected);
    expect(expected, greaterThan(0));
  });

  test('link info shows look-alike hosts in ASCII', () {
    expect(punycodeEncode('münchen'), 'mnchen-3ya');
    expect(asciiHost('bücher.example'), 'xn--bcher-kva.example');
    final i = LinkInfo.describe('https://bücher.example/x');
    expect(i.host, 'xn--bcher-kva.example');
    expect(i.unicodeHost, 'bücher.example');
    expect(LinkInfo.describe('http://example.com').insecure, isTrue);
    expect(LinkInfo.describe('mailto:a@example.com').display, 'a@example.com');
  });
}
