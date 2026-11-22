// Midnight Silk core screens (Today, Attendance, Scan, Scan result) across
// sizes x text scales x directions: no exception or overflow in any state.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:client/core/database/local_database.dart';
import 'package:client/core/security/device_crypto.dart';
import 'package:client/core/sync/bootstrap_models.dart';
import 'package:client/features/student_attendance/student_attendance_page.dart';
import 'package:client/features/student_scan/student_scan_page.dart';
import 'package:client/features/student_timetable/student_timetable_page.dart';
import 'package:client/ui/product_theme.dart';
import 'package:client/ui/silk/silk_extra_a.dart';

import '../support/bootstrap_fixture.dart';

const _sizes = <String, Size>{
  '280x653': Size(280, 653),
  '360x640': Size(360, 640),
  '390x844': Size(390, 844),
  '430x932': Size(430, 932),
  '768x1024': Size(768, 1024),
  '844x390': Size(844, 390),
};
const _scales = <double>[0.85, 1.0, 1.3, 2.0];

/// One hour-long class every hour of every day, so a live class always exists
/// whatever the clock says.
BootstrapSyncPayload _allDay() {
  final base = sampleBootstrapPayload();
  String hhmm(int m) =>
      '${(m ~/ 60).toString().padLeft(2, '0')}:${(m % 60).toString().padLeft(2, '0')}:00';
  var n = 1;
  final entries = <TimetableEntryDto>[
    for (var d = 1; d <= 7; d++)
      for (var h = 0; h < 24; h++)
        TimetableEntryDto(
          id: 'c0000000-0000-4000-8000-${(n++).toString().padLeft(12, '0')}',
          courseOfferingId: '60000000-0000-4000-8000-00000000000${h % 2 + 1}',
          dayOfWeek: d,
          startTime: hhmm(h * 60),
          endTime: hhmm(h == 23 ? 23 * 60 + 59 : (h + 1) * 60),
          room: 'C-304',
          validFrom: '2026-01-01',
          validUntil: '2027-12-31',
        ),
  ];
  return BootstrapSyncPayload(
    syncVersion: base.syncVersion,
    serverTime: base.serverTime,
    student: base.student,
    academicTerms: base.academicTerms,
    sections: base.sections,
    courses: base.courses,
    courseOfferings: base.courseOfferings,
    enrollments: base.enrollments,
    faculty: base.faculty,
    facultyAssignments: base.facultyAssignments,
    timetableEntries: entries,
    attendanceSessions: base.attendanceSessions,
    attendanceRecords: base.attendanceRecords,
    cursor: base.cursor,
  );
}

Widget _app(Widget home,
        {required double scale, required TextDirection dir, Key? key}) =>
    MaterialApp(
      key: key,
      theme: buildProductTheme(),
      builder: (context, child) => Directionality(
        textDirection: dir,
        child: MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(textScaler: TextScaler.linear(scale)),
          child: child!,
        ),
      ),
      home: home,
    );

Future<void> _matrix(WidgetTester tester, Widget Function() home,
    {bool scroll = true}) async {
  addTearDown(tester.view.reset);
  var n = 0;
  for (final size in _sizes.entries) {
    for (final scale in _scales) {
      for (final dir in TextDirection.values) {
        final label = '${size.key} @${scale}x ${dir.name}';
        tester.view.physicalSize = size.value * 2;
        tester.view.devicePixelRatio = 2;
        await tester.pumpWidget(
            _app(home(), scale: scale, dir: dir, key: ValueKey(n++)));
        await tester.pump(const Duration(milliseconds: 400));
        expect(tester.takeException(), isNull, reason: label);
        if (scroll) {
          final scrollables = find.byType(Scrollable);
          if (scrollables.evaluate().isNotEmpty) {
            await tester.drag(scrollables.first, const Offset(0, -3000),
                warnIfMissed: false);
            await tester.pump(const Duration(milliseconds: 300));
            expect(tester.takeException(), isNull, reason: '$label (scrolled)');
          }
        }
      }
    }
  }
}

LocalAttendanceDatabase _db(void Function(LocalAttendanceDatabase db) fill) {
  final db = LocalAttendanceDatabase.inMemory();
  fill(db);
  addTearDown(db.close);
  return db;
}

LocalAttendanceDatabase _closed() =>
    LocalAttendanceDatabase.inMemory()..close();

void main() {
  final keyStore = InMemoryDeviceKeyStore();

  group('Today', () {
    testWidgets('live class hero + later today', (tester) async {
      final db = _db((d) => d.applyBootstrap(_allDay()));
      await _matrix(tester,
          () => StudentTimetablePage(database: db, onScanRequested: () {}));
    });
    testWidgets('stale strip', (tester) async {
      final db = _db((d) => d.applyBootstrap(_allDay()));
      await _matrix(tester,
          () => StudentTimetablePage(database: db, syncError: 'offline'),
          scroll: false);
    });
    testWidgets('no timetable', (tester) async {
      final db = _db((d) {});
      await _matrix(tester,
          () => StudentTimetablePage(database: db, onSync: () async {}));
    });
    testWidgets('error', (tester) async {
      final db = _closed();
      await _matrix(tester, () => StudentTimetablePage(database: db),
          scroll: false);
    });
    testWidgets('greets the student and Scan attendance calls back',
        (tester) async {
      final db = _db((d) => d.applyBootstrap(_allDay()));
      var asked = 0;
      tester.view.physicalSize = const Size(390, 844) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(_app(
          StudentTimetablePage(database: db, onScanRequested: () => asked++),
          scale: 1,
          dir: TextDirection.ltr));
      await tester.pump(const Duration(milliseconds: 400));
      expect(
          find.textContaining(
              RegExp(r'^Good (morning|afternoon|evening), Aarav$')),
          findsOneWidget);
      expect(find.text('Class ends in'), findsOneWidget);
      await tester.tap(find.text('Scan attendance'));
      expect(asked, 1);
    });
    testWidgets('no Scan button without a callback', (tester) async {
      final db = _db((d) => d.applyBootstrap(_allDay()));
      await tester.pumpWidget(_app(StudentTimetablePage(database: db),
          scale: 1, dir: TextDirection.ltr));
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.text('Scan attendance'), findsNothing);
    });
    testWidgets('respects disableAnimations', (tester) async {
      final db = _db((d) => d.applyBootstrap(_allDay()));
      await tester.pumpWidget(MaterialApp(
        theme: buildProductTheme(),
        home: MediaQuery(
          data: const MediaQueryData(
              size: Size(390, 844), disableAnimations: true),
          child: StudentTimetablePage(database: db),
        ),
      ));
      // No ticking entrance animations: the first frame is settled.
      expect(tester.hasRunningAnimations, isFalse);
    });
  });

  group('Attendance', () {
    testWidgets('overview', (tester) async {
      final db = _db((d) => d.applyBootstrap(sampleBootstrapPayload()));
      await _matrix(tester, () => StudentAttendancePage(database: db));
    });
    testWidgets('no student', (tester) async {
      final db = _db((d) {});
      await _matrix(
          tester,
          () => StudentAttendancePage(
              database: db, staleNotice: 'Offline. Last synced 2 days ago.'));
    });
    testWidgets('error', (tester) async {
      final db = _closed();
      await _matrix(tester, () => StudentAttendancePage(database: db),
          scroll: false);
    });
    testWidgets('course detail', (tester) async {
      final db = _db((d) => d.applyBootstrap(sampleBootstrapPayload()));
      await _matrix(tester,
          () => SubjectAttendanceDetailPage(database: db, courseCode: 'DAA'));
    });
    testWidgets('below 75% shows the streak advice', (tester) async {
      final db = _db((d) => d.applyBootstrap(sampleBootstrapPayload()));
      tester.view.physicalSize = const Size(390, 1200) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(_app(StudentAttendancePage(database: db),
          scale: 1, dir: TextDirection.ltr));
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.textContaining('in a row'), findsWidgets);
    });
  });

  group('Scan', () {
    testWidgets('hub', (tester) async {
      final db = _db((d) => d.applyBootstrap(sampleBootstrapPayload()));
      await _matrix(
          tester, () => StudentScanPage(database: db, keyStore: keyStore));
    });
    testWidgets('hub without a student', (tester) async {
      final db = _db((d) {});
      await _matrix(
          tester, () => StudentScanPage(database: db, keyStore: keyStore));
    });
    testWidgets('history', (tester) async {
      final db = _db((d) => d.applyBootstrap(sampleBootstrapPayload()));
      await _matrix(tester, () => ScanHistoryPage(database: db));
    });
    for (final kind in ScannerCameraProblem.values) {
      testWidgets('camera ${kind.name}', (tester) async {
        await _matrix(
          tester,
          () => Scaffold(
              body: ScannerCameraOverlay(
                  kind: kind, detail: 'code', onRetry: () {})),
          scroll: false,
        );
      });
    }
  });

  group('Scan result', () {
    for (final kind in ScanResultKind.values) {
      testWidgets(kind.name, (tester) async {
        await _matrix(
          tester,
          () => Scaffold(
            body: ScanResultSheet(
              kind: kind,
              courseName: 'Design and Analysis of Algorithms',
              detail: '10:02',
              reason: kind == ScanResultKind.rejected
                  ? 'This QR code has expired.'
                  : null,
              onViewAttendance: () {},
            ),
          ),
          scroll: false,
        );
      });
    }

    testWidgets('success copy and actions', (tester) async {
      var viewed = 0;
      await tester.pumpWidget(_app(
        Scaffold(
          body: ScanResultSheet(
            kind: ScanResultKind.success,
            courseName: 'Design and Analysis of Algorithms',
            detail: '10:02',
            onViewAttendance: () => viewed++,
          ),
        ),
        scale: 1,
        dir: TextDirection.ltr,
      ));
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('You\'re marked present'), findsOneWidget);
      expect(find.text('Verified by server'), findsOneWidget);
      expect(find.text('Saved on this phone'), findsOneWidget);
      expect(find.text('Done'), findsOneWidget);
      await tester.tap(find.text('View attendance'));
      expect(viewed, 1);
    });

    testWidgets('rejected explains what to do', (tester) async {
      await tester.pumpWidget(_app(
        const Scaffold(
            body: ScanResultSheet(
                kind: ScanResultKind.rejected, reason: 'Expired code.')),
        scale: 1,
        dir: TextDirection.ltr,
      ));
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('Code not accepted'), findsOneWidget);
      expect(find.text('Expired code.'), findsOneWidget);
      expect(find.textContaining('What to do'), findsOneWidget);
      expect(find.text('View attendance'), findsNothing);
    });
  });

  testWidgets('SilkRing is seamless at 0, 74.9, 99.95 and 100', (tester) async {
    for (final v in [0.0, 74.9, 99.95, 100.0, double.nan]) {
      await tester.pumpWidget(_app(
        Scaffold(
            body: Center(child: SilkRing(value: v, child: const Text('x')))),
        scale: 1,
        dir: TextDirection.ltr,
      ));
      expect(tester.takeException(), isNull, reason: '$v');
    }
  });
}
