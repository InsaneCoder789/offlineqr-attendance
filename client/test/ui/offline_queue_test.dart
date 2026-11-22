import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:client/core/database/local_database.dart';
import 'package:client/core/security/device_crypto.dart';
import 'package:client/core/sync/connection_monitor.dart';
import 'package:client/features/student_scan/student_scan_page.dart';
import 'package:client/features/student_scan/upload_queue_page.dart';
import 'package:client/features/student_shell/student_home.dart';
import 'package:client/ui/product_theme.dart';
import 'package:client/ui/silk/network_skeleton.dart';

import '../support/bootstrap_fixture.dart';
import '../support/outbox_fixture.dart';

Widget _app(Widget home,
    {ConnectionMonitor? monitor,
    bool reduce = false,
    Size size = const Size(390, 844)}) {
  Widget child = home;
  if (monitor != null) child = ConnectionScope(monitor: monitor, child: home);
  return MediaQuery(
    data: MediaQueryData(size: size, disableAnimations: reduce),
    child: MaterialApp(theme: buildProductTheme(), home: child),
  );
}

LocalAttendanceDatabase _db() {
  final db = LocalAttendanceDatabase.inMemory();
  addTearDown(db.close);
  db.applyBootstrap(sampleBootstrapPayload());
  return db;
}

Future<void> _unmount(WidgetTester t) async {
  await t.pumpWidget(const SizedBox());
}

void main() {
  testWidgets('queue lists every state with a reason and Sync now',
      (tester) async {
    final db = _db();
    enqueueFixtureProof(db, 'waiting');
    enqueueFixtureProof(db, 'retry');
    enqueueFixtureProof(db, 'review');
    final soon = DateTime.now()
        .toUtc()
        .add(const Duration(seconds: 30))
        .toIso8601String();
    db.markProofRetryPending(
        proofId: 'retry',
        nextAttemptAt: soon,
        now: DateTime.now().toUtc().toIso8601String(),
        errorCode: 'NETWORK_UNAVAILABLE');
    db.markProofRejected(
        proofId: 'review',
        now: DateTime.now().toUtc().toIso8601String(),
        errorCode: 'INVALID_SIGNATURE');
    var synced = 0;
    await tester.pumpWidget(_app(UploadQueuePage(
        database: db,
        onSyncNow: () async {
          synced++;
        })));
    await tester.pump();
    expect(find.text('Upload queue'), findsOneWidget);
    expect(find.text('Waiting'), findsOneWidget);
    expect(find.textContaining('Retry in'), findsOneWidget);
    expect(find.text('Needs review'), findsOneWidget);
    expect(find.textContaining('What to do'), findsOneWidget);
    expect(find.text('Sync now'), findsOneWidget);
    expect(find.textContaining('Last successful sync'), findsOneWidget);
    await tester.tap(find.text('Sync now'));
    await tester.pump();
    expect(synced, 1);
    await _unmount(tester);
  });

  testWidgets('an expired proof says Too late to upload with the reason',
      (tester) async {
    final db = _db();
    enqueueFixtureProof(db, 'old',
        createdAt: DateTime.now().subtract(const Duration(days: 9)));
    await tester.pumpWidget(_app(UploadQueuePage(database: db)));
    await tester.pump();
    expect(find.text('Too late to upload'), findsOneWidget);
    expect(find.textContaining('7 days'), findsOneWidget);
    expect(find.text('Sync now'), findsNothing);
    await _unmount(tester);
  });

  testWidgets('empty queue is a calm all-clear', (tester) async {
    await tester.pumpWidget(_app(UploadQueuePage(database: _db())));
    await tester.pump();
    expect(find.text('Nothing waiting'), findsOneWidget);
    await _unmount(tester);
  });

  testWidgets('offline result sheet explains auto-upload and the count',
      (tester) async {
    await tester.pumpWidget(_app(Scaffold(
        body: ScanResultSheet(
            kind: ScanResultKind.savedOffline,
            courseName: 'Algorithms',
            detail: '10:05',
            pendingCount: 3,
            onOpenQueue: () {}))));
    expect(find.text('Saved on this phone'), findsWidgets);
    expect(find.textContaining('upload automatically'), findsOneWidget);
    expect(find.text('3 scans waiting to upload'), findsOneWidget);
    expect(find.text('Upload queue'), findsOneWidget);
  });

  testWidgets('Scan hub opens the Upload queue', (tester) async {
    final db = _db();
    enqueueFixtureProof(db, 'p1');
    tester.view.physicalSize = const Size(780, 1688);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_app(
        StudentScanPage(database: db, keyStore: InMemoryDeviceKeyStore())));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.scrollUntilVisible(find.text('Upload queue').first, 200,
        scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Upload queue').first);
    await tester.pump(const Duration(milliseconds: 600));
    await tester.pump(const Duration(seconds: 1));
    expect(find.byType(UploadQueuePage), findsOneWidget);
    await _unmount(tester);
  });

  group('network skeleton', () {
    testWidgets('checking shows the strip and the skeleton, keeps content',
        (tester) async {
      final m = ConnectionMonitor();
      addTearDown(m.dispose);
      await tester.pumpWidget(_app(
          const Scaffold(
              body: ConnectionBoundary(
                  child: NetworkSkeleton(child: Text('saved timetable')))),
          monitor: m));
      expect(find.byKey(const ValueKey('reconnecting-strip')), findsNothing);
      m.requestFailed();
      await tester.pump();
      expect(find.text('Reconnecting…'), findsOneWidget);
      expect(find.text('saved timetable'), findsOneWidget);
      expect(find.byKey(const ValueKey('network-skeleton')), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 300));
      m.requestSucceeded();
      await tester.pump();
      expect(find.text('Reconnecting…'), findsNothing);
      expect(find.byKey(const ValueKey('network-skeleton')), findsNothing);
      await _unmount(tester);
    });

    testWidgets('settles into the calm offline strip after the window',
        (tester) async {
      final m = ConnectionMonitor(settleAfter: const Duration(seconds: 6));
      addTearDown(m.dispose);
      await tester.pumpWidget(_app(
          Scaffold(
              body: ConnectionBoundary(
                  updatedAt:
                      DateTime.now().subtract(const Duration(minutes: 5)),
                  child: const Text('saved'))),
          monitor: m));
      m.requestFailed();
      await tester.pump(const Duration(seconds: 5));
      expect(find.text('Reconnecting…'), findsOneWidget);
      await tester.pump(const Duration(seconds: 2));
      expect(find.byKey(const ValueKey('offline-strip')), findsOneWidget);
      expect(find.textContaining('updated 5 min ago'), findsOneWidget);
      expect(find.text('saved'), findsOneWidget);
      await _unmount(tester);
    });

    testWidgets('disableAnimations gives a static placeholder', (tester) async {
      await tester.pumpWidget(_app(
          const Scaffold(body: NetworkSkeleton(active: true, child: Text('x'))),
          reduce: true));
      expect(find.byKey(const ValueKey('network-skeleton-static')),
          findsOneWidget);
      expect(find.byKey(const ValueKey('network-skeleton')), findsNothing);
    });

    testWidgets('header pill shows Offline once settled', (tester) async {
      final db = _db();
      final m = ConnectionMonitor(settleAfter: const Duration(seconds: 1));
      addTearDown(m.dispose);
      await tester.pumpWidget(_app(
          StudentHome(
              database: db,
              keyStore: InMemoryDeviceKeyStore(),
              connection: m,
              onSync: () async {}),
          size: const Size(600, 900)));
      await tester.pump(const Duration(milliseconds: 400));
      m.requestFailed();
      await tester.pump();
      expect(find.text('Reconnecting'), findsOneWidget);
      await tester.pump(const Duration(seconds: 2));
      expect(find.text('Offline'), findsOneWidget);
      await _unmount(tester);
    });
  });
}
