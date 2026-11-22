import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:client/core/database/local_database.dart';

import 'support/bootstrap_fixture.dart';
import 'test_app.dart';

void main() {
  testWidgets('student dashboard renders from local database', (tester) async {
    // Phone width: the icon-only bottom bar (wide screens use the side rail).
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final database = LocalAttendanceDatabase.inMemory();
    addTearDown(database.close);
    database.applyBootstrap(sampleBootstrapPayload());

    await tester.pumpWidget(TestApp(database: database));

    for (final tab in ['Timetable', 'Attendance', 'Scan', 'Portals']) {
      expect(find.byKey(ValueKey('nav-$tab')), findsOneWidget);
    }

    // Navigate to Scan tab
    await tester.tap(find.byKey(const ValueKey('nav-Scan')));
    await tester.pumpAndSettle();
    expect(find.text('Scan attendance QR'), findsOneWidget);

    // Navigate to Attendance tab
    await tester.tap(find.byKey(const ValueKey('nav-Attendance')));
    await tester.pumpAndSettle();

    expect(find.textContaining('DEV24155001'), findsOneWidget);
    expect(find.text('Design and Analysis of Algorithms'), findsOneWidget);
    expect(find.textContaining('2 present'), findsOneWidget);
    expect(find.text('67%'), findsWidgets);
  });

  testWidgets('student destinations fit a compact phone viewport',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(320, 568));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    final database = LocalAttendanceDatabase.inMemory();
    addTearDown(database.close);
    database.applyBootstrap(sampleBootstrapPayload());

    await tester.pumpWidget(TestApp(database: database));
    await tester.pumpAndSettle();

    for (final destination in ['Attendance', 'Scan', 'Portals', 'Timetable']) {
      await tester.tap(find.byKey(ValueKey('nav-$destination')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull, reason: '$destination overflowed');
    }
  });
}
