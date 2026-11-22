// Breaking-point sweep: widths 240-1280 (20 px steps) x heights x text scales
// 0.8-2.5 x LTR/RTL, with hostile fixtures (200-char names, 60-char rooms,
// emoji, Devanagari / Odia, 0 and 500 rows) across every student screen and
// the network states (online, checking, offline, error, loading).
//
// Every width gets a rotating (height, scale, direction) combo so all
// combinations occur across the sweep, plus fixed worst-case corners. Failures
// are collected per scenario and reported together, so one run lists every
// breakpoint instead of stopping at the first.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:client/core/database/local_database.dart';
import 'package:client/core/security/device_crypto.dart';
import 'package:client/core/sync/bootstrap_models.dart';
import 'package:client/core/sync/connection_monitor.dart';
import 'package:client/features/student_attendance/student_attendance_page.dart';
import 'package:client/features/student_profile/student_profile_page.dart';
import 'package:client/features/student_scan/student_scan_page.dart';
import 'package:client/features/student_scan/upload_queue_page.dart';
import 'package:client/features/student_shell/student_home.dart';
import 'package:client/ui/product_theme.dart';
import 'package:client/ui/silk/network_skeleton.dart';
import 'package:client/ui/silk/system_screens.dart';
import 'package:client/ui/state_views.dart';

import '../support/bootstrap_fixture.dart';
import '../support/outbox_fixture.dart';

final List<double> _widths = [for (var w = 240.0; w <= 1280; w += 20) w];
const _heights = <double>[480, 568, 667, 844, 1024];
const _scales = <double>[0.8, 1.15, 1.5, 1.85, 2.2, 2.5];

typedef _Cfg = ({double w, double h, double scale, bool rtl});

/// Rotating combos so every (height, scale, direction) shows up many times.
List<_Cfg> _sweep(List<double> widths) => [
      for (var i = 0; i < widths.length; i++)
        (
          w: widths[i],
          h: _heights[i % _heights.length],
          scale: _scales[(i + i ~/ 5) % _scales.length],
          rtl: i.isOdd,
        ),
      // Worst-case corners.
      (w: 240, h: 480, scale: 2.5, rtl: false),
      (w: 240, h: 480, scale: 2.5, rtl: true),
      (w: 320, h: 568, scale: 2.5, rtl: true),
      (w: 360, h: 480, scale: 2.2, rtl: false),
      (w: 1280, h: 480, scale: 2.5, rtl: true),
    ];

/// Coarser widths for the (cheaper to reason about) network states.
final List<double> _stateWidths = [for (var w = 240.0; w <= 1280; w += 100) w];

// ---------------------------------------------------------------- fixtures

const _scripts = '😀👩‍👩‍👧‍👦 हिन्दी देवनागरी पाठ ଓଡ଼ିଆ ଭାଷା ';

String _hostile(int chars, [String seed = '']) {
  final buf = StringBuffer(seed);
  var i = 0;
  while (buf.toString().characters.length < chars) {
    buf.write('${_scripts}Extraordinarily${i++} ');
  }
  return buf.toString().characters.take(chars).toString();
}

final _name200 = _hostile(200, 'Aarav ');
final _room60 = _hostile(60, 'Block ');

enum _Rows { zero, hostile, many }

BootstrapSyncPayload _payload(_Rows rows) {
  final base = sampleBootstrapPayload();
  final hostile = rows != _Rows.zero;
  String hhmm(int total) =>
      '${(total ~/ 60).toString().padLeft(2, '0')}:${(total % 60).toString().padLeft(2, '0')}:00';
  var n = 1;
  final timetable = !hostile
      ? <TimetableEntryDto>[]
      : [
          for (var d = 1; d <= 7; d++)
            for (var k = 0; k < 6; k++)
              TimetableEntryDto(
                id: 'b0000000-0000-4000-8000-${(n++).toString().padLeft(12, '0')}',
                courseOfferingId:
                    '60000000-0000-4000-8000-00000000000${k % 2 + 1}',
                dayOfWeek: d,
                startTime: hhmm(8 * 60 + k * 90),
                endTime: hhmm(8 * 60 + k * 90 + 100),
                room: _room60,
                validFrom: '2026-08-01',
                validUntil: '2026-12-20',
              ),
        ];
  final many = rows == _Rows.many;
  final sessions = !many
      ? (rows == _Rows.zero
          ? <AttendanceSessionDto>[]
          : base.attendanceSessions)
      : [
          for (var i = 1; i <= 500; i++)
            AttendanceSessionDto(
              id: '80000000-0000-4000-8000-${i.toString().padLeft(12, '0')}',
              courseOfferingId:
                  '60000000-0000-4000-8000-00000000000${i % 2 + 1}',
              scheduledStart: DateTime.utc(2026, 8, 1)
                  .add(Duration(days: i % 100, hours: i % 5))
                  .toIso8601String(),
              scheduledEnd: DateTime.utc(2026, 8, 1)
                  .add(Duration(days: i % 100, hours: i % 5 + 1))
                  .toIso8601String(),
              state: 'CLOSED',
            ),
        ];
  final records = !many
      ? (rows == _Rows.zero ? <AttendanceRecordDto>[] : base.attendanceRecords)
      : [
          for (var i = 1; i <= 500; i++)
            AttendanceRecordDto(
              id: 'a0000000-0000-4000-8000-${i.toString().padLeft(12, '0')}',
              attendanceSessionId:
                  '80000000-0000-4000-8000-${i.toString().padLeft(12, '0')}',
              studentId: base.student.id,
              status: i % 3 == 0 ? 'ABSENT' : 'PRESENT',
              method: i % 3 == 0 ? null : 'DYNAMIC_QR',
              recordedAt: DateTime.utc(2026, 8, 1)
                  .add(Duration(days: i % 100, hours: i % 5, minutes: 3))
                  .toIso8601String(),
            ),
        ];
  return BootstrapSyncPayload(
    syncVersion: base.syncVersion,
    serverTime: base.serverTime,
    student: hostile
        ? StudentDto(
            id: base.student.id,
            rollNumber: base.student.rollNumber,
            institutionalEmail:
                '${_hostile(60, 'mail')}@example.edu'.replaceAll(' ', ''),
            displayName: _name200)
        : base.student,
    academicTerms: base.academicTerms,
    sections: [
      for (final s in base.sections)
        SectionDto(
            id: s.id,
            academicTermId: s.academicTermId,
            code: hostile ? _hostile(16, 'CSE') : s.code),
    ],
    courses: [
      for (final c in base.courses)
        CourseDto(
            id: c.id,
            code: hostile ? _hostile(14, c.code) : c.code,
            name: hostile ? _hostile(200, c.name) : c.name),
    ],
    courseOfferings: base.courseOfferings,
    enrollments: rows == _Rows.zero ? const [] : base.enrollments,
    faculty: base.faculty,
    facultyAssignments: base.facultyAssignments,
    timetableEntries: timetable,
    attendanceSessions: sessions,
    attendanceRecords: records,
    cursor: base.cursor,
  );
}

LocalAttendanceDatabase _db(_Rows rows) {
  final db = LocalAttendanceDatabase.inMemory();
  db.applyBootstrap(_payload(rows));
  final proofs = switch (rows) {
    _Rows.zero => 0,
    _Rows.hostile => 3,
    _Rows.many => 60,
  };
  final now = DateTime.now().toUtc();
  for (var i = 1; i <= proofs; i++) {
    enqueueFixtureProof(db, 'bp-$i', session: i);
    switch (i % 4) {
      case 1:
        db.markProofRetryPending(
            proofId: 'bp-$i',
            nextAttemptAt:
                now.add(const Duration(seconds: 40)).toIso8601String(),
            now: now.toIso8601String(),
            errorCode: 'NETWORK_UNAVAILABLE');
      case 2:
        db.markProofRejected(
            proofId: 'bp-$i',
            now: now.toIso8601String(),
            errorCode: 'INVALID_SIGNATURE');
      case 3:
        db.markProofRejected(
            proofId: 'bp-$i',
            now: now.toIso8601String(),
            errorCode: 'RECONCILIATION_WINDOW_CLOSED');
    }
  }
  return db;
}

// ----------------------------------------------------------------- harness

class _FixedMonitor extends ConnectionMonitor {
  _FixedMonitor(this._fixed);
  final ConnectionPhase _fixed;
  @override
  ConnectionPhase get phase => _fixed;
  @override
  bool get clockSkewWarning => true;
}

enum _Net { online, checking, offline, error }

Widget _host(Widget home, _Cfg c) => MediaQuery(
      data: MediaQueryData(
          size: Size(c.w, c.h), textScaler: TextScaler.linear(c.scale)),
      child: MaterialApp(
        theme: buildProductTheme(),
        builder: (context, child) => Directionality(
          textDirection: c.rtl ? TextDirection.rtl : TextDirection.ltr,
          child: child!,
        ),
        home: home,
      ),
    );

Future<void> _applyView(WidgetTester t, _Cfg c) async {
  t.view.physicalSize = Size(c.w, c.h) * 2;
  t.view.devicePixelRatio = 2;
}

String _summary(FlutterErrorDetails d) {
  final text = d.toString();
  final head = d.exceptionAsString().split('\n').first;
  final loc =
      RegExp(r'(lib/[A-Za-z0-9_/]+\.dart:\d+)').firstMatch(text)?.group(1);
  return loc == null ? head : '$head [$loc]';
}

/// Pumps [build] across [cfgs]; returns failures as "WxH @scale dir: reason".
Future<List<String>> _run(
  WidgetTester tester,
  List<_Cfg> cfgs,
  Widget Function() build,
) async {
  final failures = <String>[];
  final captured = <FlutterErrorDetails>[];
  final previous = FlutterError.onError;
  FlutterError.onError = captured.add;
  try {
    for (final c in cfgs) {
      await _applyView(tester, c);
      final label =
          '${c.w.toInt()}x${c.h.toInt()} @${c.scale} ${c.rtl ? 'rtl' : 'ltr'}';
      try {
        await tester.pumpWidget(_host(build(), c));
        await tester.pump(const Duration(milliseconds: 40));
      } catch (e) {
        failures.add('$label: build ${e.toString().split('\n').first}');
      }
      tester.takeException();
      for (final d in captured.take(3)) {
        failures.add('$label: ${_summary(d)}');
      }
      captured.clear();
    }
    await tester.pumpWidget(const SizedBox());
  } finally {
    FlutterError.onError = previous;
  }
  captured.clear();
  return failures;
}

void _report(String name, List<String> failures) {
  expect(failures, isEmpty,
      reason:
          '$name broke at ${failures.length} configs:\n${failures.take(12).join('\n')}');
}

Widget _shell(LocalAttendanceDatabase db, int tab, _Net net) {
  final monitor = _FixedMonitor(switch (net) {
    _Net.checking => ConnectionPhase.checking,
    _Net.offline => ConnectionPhase.offline,
    _ => ConnectionPhase.online,
  });
  return StudentHome(
    database: db,
    keyStore: InMemoryDeviceKeyStore(),
    initialTab: tab,
    connection: monitor,
    onSync: () async {},
    syncing: net == _Net.checking,
    syncError: net == _Net.error ? 'Sync failed' : null,
    syncIssue: net == _Net.error ? SystemIssue.server : null,
  );
}

Widget _page(Widget page, _Net net) => ConnectionScope(
      monitor: _FixedMonitor(switch (net) {
        _Net.checking => ConnectionPhase.checking,
        _Net.offline => ConnectionPhase.offline,
        _ => ConnectionPhase.online,
      }),
      child: page,
    );

typedef _Screen = Widget Function(LocalAttendanceDatabase db, _Net net);

final Map<String, _Screen> _screens = {
  'timetable tab': (db, n) => _shell(db, 0, n),
  'attendance tab': (db, n) => _shell(db, 1, n),
  'scan tab': (db, n) => _shell(db, 2, n),
  'portals tab': (db, n) => _shell(db, 3, n),
  'scan history': (db, n) => _page(ScanHistoryPage(database: db), n),
  'upload queue': (db, n) =>
      _page(UploadQueuePage(database: db, onSyncNow: () async {}), n),
  'profile': (db, n) => _page(StudentProfilePage(database: db), n),
  'course detail': (db, n) => _page(
      SubjectAttendanceDetailPage(
          database: db,
          courseCode: db.getCourseSummaries().isEmpty
              ? 'none'
              : db.getCourseSummaries().first.courseCode),
      n),
};

void main() {
  for (final rows in _Rows.values) {
    for (final entry in _screens.entries) {
      testWidgets('breakpoints ${entry.key} / ${rows.name} rows / sweep',
          (tester) async {
        final db = _db(rows);
        addTearDown(db.close);
        addTearDown(tester.view.reset);
        final failures = await _run(
            tester, _sweep(_widths), () => entry.value(db, _Net.online));
        _report('${entry.key} (${rows.name})', failures);
      });
      testWidgets(
          'breakpoints ${entry.key} / ${rows.name} rows / network states',
          (tester) async {
        final db = _db(rows);
        addTearDown(db.close);
        addTearDown(tester.view.reset);
        final failures = <String>[];
        for (final net in [_Net.checking, _Net.offline, _Net.error]) {
          final f = await _run(
              tester, _sweep(_stateWidths), () => entry.value(db, net));
          failures.addAll(f.map((s) => '[${net.name}] $s'));
        }
        _report('${entry.key} (${rows.name}) network', failures);
      });
    }
  }

  testWidgets('breakpoints standalone components / hostile text',
      (tester) async {
    addTearDown(tester.view.reset);
    final title = _hostile(200, 'Title ');
    final body = _hostile(400, 'Body ');
    final components = <String, Widget Function()>{
      'StateView.loading': () => const StateView.loading(),
      'StateView.empty': () => StateView.empty(
          icon: Icons.inbox,
          title: title,
          message: body,
          actionLabel: 'Sync now',
          onAction: () {}),
      'StateView.error': () => StateView.error(
          title: title,
          message: body,
          actionLabel: _hostile(40),
          onAction: () {}),
      'StateView.offline': () => StateView.offline(onAction: () {}),
      'SkeletonList': () => const SkeletonList(rows: 4),
      'ReconnectingStrip': () => const ReconnectingStrip(),
      'OfflineStrip': () => OfflineStrip(
          updatedAt: DateTime.now().subtract(const Duration(days: 3))),
      'FreshnessLabel': () =>
          FreshnessLabel(updatedAt: DateTime.now(), always: true),
      'NetworkSkeleton': () => NetworkSkeleton(active: true, child: Text(body)),
      'ConnectionBoundary checking': () => ConnectionBoundary(
          phase: ConnectionPhase.checking, child: Text(body)),
      'ConnectionBoundary offline': () => ConnectionBoundary(
          phase: ConnectionPhase.offline,
          updatedAt: DateTime.now(),
          child: Text(body)),
      for (final k in ScanResultKind.values)
        'ScanResultSheet ${k.name}': () => ScanResultSheet(
            kind: k,
            courseName: _hostile(200),
            reason: body,
            detail: _hostile(80),
            pendingCount: 99999,
            onOpenQueue: () {},
            onViewAttendance: () {}),
      'OfflineBanner': () => const OfflineBanner(pendingScans: 99999),
      'ServerErrorBanner': () => ServerErrorBanner(reference: _hostile(80)),
    };
    // Full-screen system screens are pages: no scroll wrapper around them.
    final fullScreens = <String, Widget Function()>{
      'OfflineScreen': () => OfflineScreen(
          pendingScans: 99999,
          lastSynced: _hostile(80),
          onTryAgain: () {},
          onScanOffline: () {}),
      'ServerErrorScreen': () => ServerErrorScreen(
          retryIn: const Duration(seconds: 30),
          reference: _hostile(80),
          onTryAgain: () {},
          onBackToToday: () {}),
      'SessionExpiredScreen': () => SessionExpiredScreen(
          pendingScans: 99999, onSignIn: () {}, onNotNow: () {}),
    };
    final failures = <String>[];
    for (final e in fullScreens.entries) {
      final f = await _run(tester, _sweep(_widths), e.value);
      failures.addAll(f.map((s) => '${e.key}: $s'));
    }
    for (final e in components.entries) {
      final f = await _run(
          tester,
          _sweep(_widths),
          () => Scaffold(
                body: SingleChildScrollView(
                    padding: const EdgeInsets.all(8), child: e.value()),
              ));
      failures.addAll(f.map((s) => '${e.key}: $s'));
    }
    _report('standalone components', failures);
  });
}
