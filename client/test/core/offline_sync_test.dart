import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:client/core/database/local_database.dart';
import 'package:client/core/security/student_auth_store.dart';
import 'package:client/core/sync/attendance_proof_sync_service.dart';
import 'package:client/core/sync/bootstrap_sync_service.dart';
import 'package:client/core/sync/connection_monitor.dart';
import 'package:client/core/sync/upload_queue.dart';
import 'package:client/ui/silk/system_screens.dart';

import '../support/bootstrap_fixture.dart';
import '../support/outbox_fixture.dart';

LocalAttendanceDatabase _db() {
  final db = LocalAttendanceDatabase.inMemory();
  addTearDown(db.close);
  db.applyBootstrap(sampleBootstrapPayload());
  return db;
}

AttendanceProofSyncService _service(
        LocalAttendanceDatabase db, http.Client client) =>
    AttendanceProofSyncService(
        database: db,
        baseUri: Uri.parse('https://attendance.example'),
        client: client);

void main() {
  group('proof sync edge cases', () {
    test('offline (SocketException) keeps the proof and reports network down',
        () async {
      final db = _db();
      enqueueFixtureProof(db, 'p1');
      final report = await _service(db,
              MockClient((_) async => throw const SocketException('no route')))
          .syncPendingProofs(force: true);
      expect(report.networkUnavailable, isTrue);
      expect(report.serverError, isFalse);
      expect(report.retryPending, 1);
      final e = outboxEntry(db, 'p1')!;
      expect(e.state, 'RETRY_PENDING');
      expect(e.lastErrorCode, 'NETWORK_UNAVAILABLE');
    });

    test('timeout is treated as offline', () async {
      final db = _db();
      enqueueFixtureProof(db, 'p1');
      final report = await _service(
              db, MockClient((_) async => throw TimeoutException('slow')))
          .syncPendingProofs(force: true);
      expect(report.networkUnavailable, isTrue);
      expect(outboxEntry(db, 'p1')!.lastErrorCode, 'NETWORK_UNAVAILABLE');
    });

    test('5xx is a server error, not offline', () async {
      final db = _db();
      enqueueFixtureProof(db, 'p1');
      final report = await _service(
              db, MockClient((_) async => http.Response('boom', 503)))
          .syncPendingProofs(force: true);
      expect(report.serverError, isTrue);
      expect(report.networkUnavailable, isFalse);
      expect(outboxEntry(db, 'p1')!.lastErrorCode, 'HTTP_503');
    });

    test('429 Retry-After (seconds and HTTP date) delays the next attempt',
        () async {
      final db = _db();
      enqueueFixtureProof(db, 'p1');
      final report = await _service(
              db,
              MockClient((_) async =>
                  http.Response('', 429, headers: {'retry-after': '300'})))
          .syncPendingProofs(force: true);
      expect(report.retryAfter, const Duration(seconds: 300));
      expect(report.serverError, isFalse);
      final next = DateTime.parse(outboxEntry(db, 'p1')!.nextAttemptAt!);
      expect(
          next.isAfter(
              DateTime.now().toUtc().add(const Duration(seconds: 290))),
          isTrue);

      final db2 = _db();
      enqueueFixtureProof(db2, 'p2');
      final date = HttpDate.format(
          DateTime.now().toUtc().add(const Duration(minutes: 10)));
      final r2 = await _service(
              db2,
              MockClient((_) async =>
                  http.Response('', 429, headers: {'retry-after': date})))
          .syncPendingProofs(force: true);
      expect(r2.retryAfter!.inSeconds, greaterThan(500));
    });

    test('captive portal HTML (200) is offline and never parsed as JSON',
        () async {
      final db = _db();
      enqueueFixtureProof(db, 'p1');
      final report = await _service(
              db,
              MockClient((_) async => http.Response(
                  '<html><body>Sign in to Wi-Fi</body></html>', 200,
                  headers: {'content-type': 'text/html; charset=utf-8'})))
          .syncPendingProofs(force: true);
      expect(report.networkUnavailable, isTrue);
      expect(report.rejected, 0);
      expect(outboxEntry(db, 'p1')!.lastErrorCode, 'CAPTIVE_PORTAL');
    });

    test('captive portal HTML without a content-type or on a 511 is offline',
        () async {
      final db = _db();
      enqueueFixtureProof(db, 'p1');
      final r = await _service(db,
              MockClient((_) async => http.Response('<!doctype html>x', 511)))
          .syncPendingProofs(force: true);
      expect(r.networkUnavailable, isTrue);
      expect(r.serverError, isFalse);
    });

    test('partial batch: unanswered proofs retry and nothing is sent twice',
        () async {
      final db = _db();
      for (final id in ['a', 'b', 'c']) {
        enqueueFixtureProof(db, id);
      }
      final sent = <List<String>>[];
      final client = MockClient((request) async {
        final ids = [
          for (final p in (jsonDecode(request.body)['proofs'] as List))
            p['proof_id'] as String
        ];
        sent.add(ids);
        final answer = ids.first == 'a' && sent.length == 1 ? ['a'] : ids;
        return http.Response(
            jsonEncode({
              'results': [for (final id in answer) acceptedResult(id)]
            }),
            200,
            headers: {'content-type': 'application/json'});
      });
      final first = await _service(db, client).syncPendingProofs(force: true);
      expect(first.accepted, 1);
      expect(first.retryPending, 2);
      expect(outboxEntry(db, 'b')!.lastErrorCode, 'MISSING_BATCH_RESULT');
      final second = await _service(db, client).syncPendingProofs(force: true);
      expect(second.accepted, 2);
      expect(sent[1], unorderedEquals(['b', 'c']));
      expect(outboxEntry(db, 'a'), isNull);
    });

    test('airplane mode mid-sync: half-sent batch retries without duplicates',
        () async {
      final db = _db();
      for (final id in ['a', 'b']) {
        enqueueFixtureProof(db, id);
      }
      var calls = 0;
      final accepted = <String>[];
      final client = MockClient((request) async {
        calls++;
        final ids = [
          for (final p in (jsonDecode(request.body)['proofs'] as List))
            p['proof_id'] as String
        ];
        if (calls == 1) {
          // The server may have processed it, but the response never arrived.
          accepted.addAll(ids);
          throw const SocketException('connection reset');
        }
        // Idempotent server: already-processed proofs are ALREADY_ACCEPTED.
        return http.Response(
            jsonEncode({
              'results': [
                for (final id in ids)
                  acceptedResult(id,
                      result: accepted.contains(id)
                          ? 'ALREADY_ACCEPTED'
                          : 'ACCEPTED')
              ]
            }),
            200,
            headers: {'content-type': 'application/json'});
      });
      final r1 = await _service(db, client).syncPendingProofs(force: true);
      expect(r1.networkUnavailable, isTrue);
      expect(outboxEntry(db, 'a')!.state, 'RETRY_PENDING');
      final r2 = await _service(db, client).syncPendingProofs(force: true);
      expect(r2.accepted, 2);
      expect(r2.retryPending, 0);
      // A third sync has nothing to send.
      final r3 = await _service(db, client).syncPendingProofs(force: true);
      expect(r3.submitted, 0);
      expect(calls, 2);
    });

    test('duplicate delivery: repeated results in one response count once',
        () async {
      final db = _db();
      enqueueFixtureProof(db, 'a');
      final report = await _service(
              db,
              MockClient((_) async => http.Response(
                  jsonEncode({
                    'results': [
                      acceptedResult('a'),
                      acceptedResult('a', result: 'ALREADY_ACCEPTED'),
                    ]
                  }),
                  200,
                  headers: {'content-type': 'application/json'})))
          .syncPendingProofs(force: true);
      expect(report.accepted, 1);
      expect(outboxEntry(db, 'a'), isNull);
    });

    test('expired window result is a permanent rejection with its code',
        () async {
      final db = _db();
      enqueueFixtureProof(db, 'old');
      await _service(
              db,
              MockClient((_) async => http.Response(
                  jsonEncode({
                    'results': [
                      {
                        'proof_id': 'old',
                        'result': 'REJECTED',
                        'error_code': 'RECONCILIATION_WINDOW_CLOSED',
                        'retryable': false,
                      }
                    ]
                  }),
                  200,
                  headers: {'content-type': 'application/json'})))
          .syncPendingProofs(force: true);
      final queue = db.getUploadQueue();
      expect(queue.single.lastErrorCode, 'RECONCILIATION_WINDOW_CLOSED');
      final item = describeQueueEntry(queue.single, now: DateTime.now());
      expect(item.state, QueueItemState.tooLate);
      expect(item.label, 'Too late to upload');
      expect(item.detail, contains('7-day'));
    });
  });

  group('bootstrap sync', () {
    test('captive portal HTML throws CaptivePortalException classified offline',
        () async {
      final db = _db();
      final service = BootstrapSyncService(
        database: db,
        baseUri: Uri.parse('https://attendance.example'),
        client: MockClient((_) async => http.Response('<html>login</html>', 200,
            headers: {'content-type': 'text/html'})),
      );
      Object? error;
      try {
        await service.sync();
      } catch (e) {
        error = e;
      }
      expect(error, isA<CaptivePortalException>());
      expect(classifySyncError(error), SystemIssue.offline);
    });

    test('an invalid-JSON 200 is offline, a 503 is a server issue', () async {
      final db = _db();
      Future<Object?> run(http.Response r) async {
        try {
          await BootstrapSyncService(
              database: db,
              baseUri: Uri.parse('https://attendance.example'),
              client: MockClient((_) async => r)).sync();
        } catch (e) {
          return e;
        }
        return null;
      }

      expect(classifySyncError(await run(http.Response('not json', 200))),
          SystemIssue.offline);
      expect(classifySyncError(await run(http.Response('x', 503))),
          SystemIssue.server);
    });
  });

  group('ConnectionMonitor', () {
    test('online -> checking -> offline after the settle window, then recovers',
        () async {
      final m = ConnectionMonitor(
          settleAfter: const Duration(milliseconds: 60),
          slowAfter: const Duration(milliseconds: 20));
      addTearDown(m.dispose);
      final seen = <ConnectionPhase>[];
      m.addListener(() => seen.add(m.phase));
      m.requestFailed();
      expect(m.phase, ConnectionPhase.checking);
      await Future<void>.delayed(const Duration(milliseconds: 120));
      expect(m.phase, ConnectionPhase.offline);
      m.requestSucceeded();
      expect(m.phase, ConnectionPhase.online);
      expect(seen, [
        ConnectionPhase.checking,
        ConnectionPhase.offline,
        ConnectionPhase.online
      ]);
    });

    test('a slow request enters checking; success before settling stays calm',
        () async {
      final m = ConnectionMonitor(
          settleAfter: const Duration(milliseconds: 200),
          slowAfter: const Duration(milliseconds: 20));
      addTearDown(m.dispose);
      m.requestStarted();
      await Future<void>.delayed(const Duration(milliseconds: 60));
      expect(m.phase, ConnectionPhase.checking);
      m.requestSucceeded();
      await Future<void>.delayed(const Duration(milliseconds: 250));
      expect(m.phase, ConnectionPhase.online);
    });

    test('clock skew over five minutes raises the warning', () {
      final m = ConnectionMonitor();
      addTearDown(m.dispose);
      m.reportServerTime(
          DateTime.now().toUtc().add(const Duration(minutes: 2)));
      expect(m.clockSkewWarning, isFalse);
      m.reportServerTime(
          DateTime.now().toUtc().add(const Duration(minutes: 9)));
      expect(m.clockSkewWarning, isTrue);
    });
  });

  group('queue presentation', () {
    AttendanceLogEntry entry(String state,
            {String? code, String? next, String? at}) =>
        AttendanceLogEntry(
          proofId: 'p',
          sessionId: 's',
          courseCode: 'DAA',
          courseName: 'Algorithms',
          sectionCode: 'CSE-21',
          recordedAt: at ?? DateTime.now().toUtc().toIso8601String(),
          claimState: 'PROOF_READY',
          syncState: state,
          attemptCount: 1,
          lastErrorCode: code,
          nextAttemptAt: next,
        );

    test('states map to waiting / uploading / retry / review / too late', () {
      final now = DateTime.now().toUtc();
      expect(describeQueueEntry(entry('QUEUED'), now: now).state,
          QueueItemState.waiting);
      expect(describeQueueEntry(entry('SYNCING'), now: now).label, 'Uploading');
      final retry = describeQueueEntry(
          entry('RETRY_PENDING',
              code: 'NETWORK_UNAVAILABLE',
              next: now.add(const Duration(seconds: 12)).toIso8601String()),
          now: now);
      expect(retry.state, QueueItemState.retrying);
      expect(retry.label, matches(RegExp(r'^Retry in 1[0-2] s$')));
      final review = describeQueueEntry(
          entry('SERVER_REJECTED', code: 'INVALID_SIGNATURE'),
          now: now);
      expect(review.state, QueueItemState.needsReview);
      expect(review.detail, contains('What to do'));
      final late = describeQueueEntry(
          entry('QUEUED',
              at: now.subtract(const Duration(days: 8)).toIso8601String()),
          now: now);
      expect(late.label, 'Too late to upload');
    });

    test('timeAgo', () {
      final now = DateTime.utc(2026, 1, 1, 12);
      expect(
          timeAgo(now.subtract(const Duration(seconds: 10)), now), 'just now');
      expect(
          timeAgo(now.subtract(const Duration(minutes: 5)), now), '5 min ago');
      expect(timeAgo(now.subtract(const Duration(hours: 3)), now), '3 h ago');
      expect(timeAgo(now.subtract(const Duration(days: 2)), now), '2 d ago');
    });

    test('database queue lists unsynced scans and last sync time', () {
      final db = _db();
      expect(db.lastSuccessfulSyncAt(), DateTime.utc(2026, 8, 18, 10));
      enqueueFixtureProof(db, 'q1');
      enqueueFixtureProof(db, 'q2');
      expect(db.getUploadQueue(), hasLength(2));
    });
  });

  group('session expiry', () {
    String jwt(int exp) {
      String enc(Map<String, Object?> m) =>
          base64Url.encode(utf8.encode(jsonEncode(m))).replaceAll('=', '');
      return '${enc({'alg': 'none'})}.${enc({'exp': exp})}.sig';
    }

    test('offline login stays valid until the token real expiry', () {
      final inAnHour = DateTime.now()
              .toUtc()
              .add(const Duration(hours: 1))
              .millisecondsSinceEpoch ~/
          1000;
      final live = StudentAuthSession(
          accessToken: jwt(inAnHour), studentId: 's', rollNumber: 'r');
      expect(live.isExpiredAt(DateTime.now()), isFalse);
      expect(live.isExpiredAt(DateTime.now().add(const Duration(hours: 2))),
          isTrue);
      const opaque = StudentAuthSession(
          accessToken: 'opaque', studentId: 's', rollNumber: 'r');
      expect(opaque.expiresAt, isNull);
      expect(opaque.isExpiredAt(DateTime.now().add(const Duration(days: 400))),
          isFalse);
    });
  });
}
