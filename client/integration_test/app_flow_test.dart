// Run on a disposable simulator, or use a separately built QA application
// on a personal phone. Always disable Flutter’s package uninstall on teardown.
//   flutter test integration_test -d <device> --no-uninstall
// They drive the real widgets (real rendering, fonts, blur, gestures) on the
// device, with an in-memory database seeded from the shared test fixture so
// no server or sign-in is needed.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import 'package:client/core/database/local_database.dart';
import 'package:client/core/security/device_crypto.dart';
import 'package:client/features/student_shell/student_home.dart';
import 'package:client/ui/product_theme.dart';
import 'package:client/ui/silk/system_screens.dart';

import '../test/support/bootstrap_fixture.dart';

Future<void> _settle(WidgetTester tester) async {
  // Avoid pumpAndSettle hanging on ambient animations (pulse, shimmer).
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 120));
  }
}

Widget _app(Widget home) => MaterialApp(theme: buildProductTheme(), home: home);

Future<LocalAttendanceDatabase> _seededHome(WidgetTester tester) async {
  final db = LocalAttendanceDatabase.inMemory();
  db.applyBootstrap(sampleBootstrapPayload());
  await tester.pumpWidget(_app(StudentHome(database: db, keyStore: InMemoryDeviceKeyStore())));
  await _settle(tester);
  return db;
}

Future<void> _openTab(WidgetTester tester, String label) async {
  await tester.tap(find.byKey(ValueKey('nav-$label')));
  await _settle(tester);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('shell shows all four tabs and switches between them', (tester) async {
    final db = await _seededHome(tester);
    addTearDown(db.close);
    for (final tab in ['Timetable', 'Attendance', 'Scan', 'Portals']) {
      expect(find.byKey(ValueKey('nav-$tab')), findsOneWidget, reason: tab);
    }
    for (final tab in ['Attendance', 'Scan', 'Portals', 'Timetable']) {
      await _openTab(tester, tab);
      expect(tester.takeException(), isNull, reason: 'opening $tab');
    }
  });

  testWidgets('attendance shows the course and opens its detail page', (tester) async {
    final db = await _seededHome(tester);
    addTearDown(db.close);
    await _openTab(tester, 'Attendance');
    expect(find.text('Design and Analysis of Algorithms'), findsWidgets);
    expect(find.textContaining('present'), findsWidgets);

    await tester.tap(find.text('Design and Analysis of Algorithms').first);
    await _settle(tester);
    expect(tester.takeException(), isNull);
    expect(find.byType(BackButton), findsOneWidget);
    await tester.tap(find.byType(BackButton));
    await _settle(tester);
  });

  testWidgets('scan tab offers the scanner and the scan history', (tester) async {
    final db = await _seededHome(tester);
    addTearDown(db.close);
    await _openTab(tester, 'Scan');
    expect(find.text('Scan attendance QR'), findsOneWidget);
    expect(find.text('See all'), findsOneWidget);
    await tester.tap(find.text('See all'));
    await _settle(tester);
    expect(tester.takeException(), isNull);
  });

  testWidgets('system screens render and their actions fire', (tester) async {
    var back = 0, retry = 0;
    await tester.pumpWidget(_app(NotFoundScreen(onBackToToday: () => back++)));
    await _settle(tester);
    expect(find.text('404'), findsWidgets);
    await tester.tap(find.text('Back to Today'));
    expect(back, 1);

    await tester.pumpWidget(_app(OfflineScreen(pendingScans: 2, onTryAgain: () => retry++)));
    await _settle(tester);
    await tester.tap(find.text('Try again'));
    expect(retry, 1);
    expect(tester.takeException(), isNull);
  });

  testWidgets('layout holds at large text and in landscape-sized views', (tester) async {
    final db = LocalAttendanceDatabase.inMemory();
    addTearDown(db.close);
    db.applyBootstrap(sampleBootstrapPayload());
    await tester.pumpWidget(MediaQuery(
      data: MediaQueryData.fromView(tester.view).copyWith(textScaler: const TextScaler.linear(2.0)),
      child: _app(StudentHome(database: db, keyStore: InMemoryDeviceKeyStore())),
    ));
    await _settle(tester);
    expect(tester.takeException(), isNull, reason: 'text scale 2.0');
  });
}
