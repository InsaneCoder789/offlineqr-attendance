import 'package:client/ui/product_theme.dart';
import 'package:client/ui/silk/silk.dart';
import 'package:client/ui/silk/silk_extra_a.dart' as actions;
import 'package:client/ui/silk/silk_extra_b.dart' as scanner;
import 'package:client/ui/silk/system_screens.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';

import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('circular actions clip ink and expose an accessible tap',
      (tester) async {
    final semantics = tester.ensureSemantics();
    var taps = 0;
    for (final button in [
      actions.SilkRoundButton(
          icon: Icons.refresh, tooltip: 'Retry sync', onPressed: () => taps++),
      scanner.SilkRoundButton(
          icon: Icons.flashlight_on, tooltip: 'Torch', onPressed: () => taps++),
    ]) {
      await tester.pumpWidget(MaterialApp(
          theme: buildProductTheme(),
          home: Scaffold(body: Center(child: button))));
      final ink = find.byType(InkWell);
      expect(tester.widget<InkWell>(ink).customBorder, isA<CircleBorder>());
      expect(
        find.ancestor(
            of: ink,
            matching: find.byWidgetPredicate((widget) =>
                widget is Material &&
                widget.shape is CircleBorder &&
                widget.clipBehavior != Clip.none)),
        findsOneWidget,
      );
      final node = tester.getSemantics(find.bySemanticsLabel(
          button is actions.SilkRoundButton ? 'Retry sync' : 'Torch'));
      expect(node.getSemanticsData().hasAction(SemanticsAction.tap), isTrue);
      await tester.tap(ink);
    }
    expect(taps, 2);
    semantics.dispose();
  });

  testWidgets('offline retry keeps its action space while busy',
      (tester) async {
    Future<void> render({required bool busy}) => tester.pumpWidget(MaterialApp(
          theme: buildProductTheme(),
          home: OfflineScreen(busy: busy, onTryAgain: busy ? null : () {}),
        ));
    await render(busy: false);
    final before = tester.getSize(find.byType(JadeButton));
    await render(busy: true);
    expect(tester.getSize(find.byType(JadeButton)), before);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(
        tester.widget<JadeButton>(find.byType(JadeButton)).onPressed, isNull);
  });
}
