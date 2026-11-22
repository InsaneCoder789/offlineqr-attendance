import 'dart:convert';
import 'dart:io' show HttpDate;
import 'dart:math';

import 'package:http/http.dart' as http;

import '../attendance/attendance_qr_protocol.dart';
import '../database/local_database.dart';
import '../network/api_config.dart';
import '../security/device_crypto.dart';

const int proofSyncBatchLimit = 20;

class AttendanceProofSyncReport {
  const AttendanceProofSyncReport({
    required this.submitted,
    required this.accepted,
    required this.retryPending,
    required this.rejected,
    required this.repaired,
    this.networkUnavailable = false,
    this.serverError = false,
    this.retryAfter,
  });

  final int submitted;
  final int accepted;
  final int retryPending;
  final int rejected;
  final int repaired;

  /// The request never got a usable answer: offline, timeout, airplane mode
  /// mid-batch, or a captive portal returning HTML instead of JSON.
  final bool networkUnavailable;

  /// The service answered with a 5xx.
  final bool serverError;

  /// Server-requested minimum wait (HTTP 429 Retry-After).
  final Duration? retryAfter;

  /// True when the service itself was reached and answered sensibly.
  bool get reachedServer => !networkUnavailable;

  bool get hasFailures => retryPending > 0 || rejected > 0;
}

class AttendanceProofSyncService {
  AttendanceProofSyncService({
    required this.database,
    required this.baseUri,
    this.keyStore,
    http.Client? client,
    Random? random,
  })  : _client = client,
        _random = random ?? Random.secure();

  final LocalAttendanceDatabase database;
  final Uri baseUri;
  final DeviceKeyStore? keyStore;
  final http.Client? _client;
  final Random _random;

  Future<AttendanceProofSyncReport> syncPendingProofs(
      {bool force = false}) async {
    final now = canonicalUtcTimestamp(DateTime.now());
    final repaired = await _repairRejectedProofs();
    final entries = database.pendingProofOutboxEntries(
      limit: proofSyncBatchLimit,
      now: now,
      force: force,
    );
    if (entries.isEmpty) {
      return AttendanceProofSyncReport(
        submitted: 0,
        accepted: 0,
        retryPending: 0,
        rejected: 0,
        repaired: repaired,
      );
    }

    for (final entry in entries) {
      database.markProofSyncing(entry.proofId, now);
    }

    final client = _client ?? http.Client();
    try {
      final response = await client
          .post(
            baseUri.resolve('/api/v1/attendance/proofs/batch'),
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({
              'proofs': [
                for (final entry in entries)
                  jsonDecode(entry.payloadJson) as Map<String, dynamic>,
              ],
            }),
          )
          .timeout(apiRequestTimeout);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        final retryAfter = response.statusCode == 429
            ? _parseRetryAfter(response.headers['retry-after'])
            : null;
        final portal = _looksLikeCaptivePortal(response);
        _markBatchRetry(
          entries,
          portal ? 'CAPTIVE_PORTAL' : 'HTTP_${response.statusCode}',
          minDelay: retryAfter,
        );
        return AttendanceProofSyncReport(
          submitted: entries.length,
          accepted: 0,
          retryPending: entries.length,
          rejected: 0,
          repaired: repaired,
          networkUnavailable: portal,
          serverError: !portal && response.statusCode >= 500,
          retryAfter: retryAfter,
        );
      }
      if (_looksLikeCaptivePortal(response)) {
        // Wi-Fi sign-in pages answer 200 with HTML. That is "offline", not a
        // server fault, and the signed proofs stay untouched in the outbox.
        _markBatchRetry(entries, 'CAPTIVE_PORTAL');
        return AttendanceProofSyncReport(
          submitted: entries.length,
          accepted: 0,
          retryPending: entries.length,
          rejected: 0,
          repaired: repaired,
          networkUnavailable: true,
        );
      }
      final body = jsonDecode(response.body);
      if (body is! Map<String, dynamic> || body['results'] is! List) {
        _markBatchRetry(entries, 'MALFORMED_BATCH_RESPONSE');
        return AttendanceProofSyncReport(
          submitted: entries.length,
          accepted: 0,
          retryPending: entries.length,
          rejected: 0,
          repaired: repaired,
        );
      }
      final results = body['results'] as List<dynamic>;
      final entriesByProofId = {
        for (final entry in entries) entry.proofId: entry
      };
      var accepted = 0;
      var retryPending = 0;
      var rejected = 0;
      final handledProofIds = <String>{};
      for (final result in results) {
        if (result is! Map<String, dynamic>) continue;
        final proofId = result['proof_id'];
        if (proofId is! String || !handledProofIds.add(proofId)) continue;
        final entry = entriesByProofId[proofId];
        if (entry == null) continue;
        final resultName = result['result'];
        if (resultName is! String) {
          database.markProofRetryPending(
            proofId: proofId,
            nextAttemptAt: _nextAttemptAt(entry.attemptCount + 1),
            now: canonicalUtcTimestamp(DateTime.now()),
            errorCode: 'MALFORMED_PROOF_RESULT',
          );
          retryPending++;
          continue;
        }
        if (resultName == 'ACCEPTED' || resultName == 'ALREADY_ACCEPTED') {
          final attendanceRecordId = result['attendance_record_id'];
          final attendanceMethod = result['attendance_method'];
          final recordedAt = result['recorded_at'];
          if (attendanceRecordId is! String ||
              attendanceMethod is! String ||
              recordedAt is! String) {
            database.markProofRetryPending(
              proofId: proofId,
              nextAttemptAt: _nextAttemptAt(entry.attemptCount + 1),
              now: canonicalUtcTimestamp(DateTime.now()),
              errorCode: 'MALFORMED_ACCEPTANCE_RESULT',
            );
            retryPending++;
            continue;
          }
          database.markProofAccepted(
            proofId: proofId,
            attendanceRecordId: attendanceRecordId,
            sessionId: entry.sessionId,
            studentId: entry.studentId,
            deviceRegistrationId: entry.deviceRegistrationId,
            method: attendanceMethod,
            recordedAt: recordedAt,
            now: canonicalUtcTimestamp(DateTime.now()),
          );
          accepted++;
        } else if (result['retryable'] == true) {
          database.markProofRetryPending(
            proofId: proofId,
            nextAttemptAt: _nextAttemptAt(entry.attemptCount + 1),
            now: canonicalUtcTimestamp(DateTime.now()),
            errorCode: result['error_code'] as String? ?? 'RETRYABLE_ERROR',
          );
          retryPending++;
        } else {
          database.markProofRejected(
            proofId: proofId,
            now: canonicalUtcTimestamp(DateTime.now()),
            errorCode: result['error_code'] as String? ?? 'SERVER_REJECTED',
          );
          rejected++;
        }
      }
      for (final entry in entries) {
        if (handledProofIds.contains(entry.proofId)) continue;
        database.markProofRetryPending(
          proofId: entry.proofId,
          nextAttemptAt: _nextAttemptAt(entry.attemptCount + 1),
          now: canonicalUtcTimestamp(DateTime.now()),
          errorCode: 'MISSING_BATCH_RESULT',
        );
        retryPending++;
      }
      return AttendanceProofSyncReport(
        submitted: entries.length,
        accepted: accepted,
        retryPending: retryPending,
        rejected: rejected,
        repaired: repaired,
      );
    } catch (_) {
      _markBatchRetry(entries, 'NETWORK_UNAVAILABLE');
      return AttendanceProofSyncReport(
        submitted: entries.length,
        accepted: 0,
        retryPending: entries.length,
        rejected: 0,
        repaired: repaired,
        networkUnavailable: true,
      );
    } finally {
      if (_client == null) {
        client.close();
      }
    }
  }

  bool _looksLikeCaptivePortal(http.Response response) {
    final type = (response.headers['content-type'] ?? '').toLowerCase();
    if (type.contains('text/html')) return true;
    final head = response.body.trimLeft();
    return head.startsWith('<') && !type.contains('json');
  }

  Future<int> _repairRejectedProofs() async {
    // Never mutate a signed proof after capture. A replacement device must not
    // be able to impersonate the device that observed the classroom QR.
    return 0;
  }

  /// Parses a Retry-After header given as delta-seconds or an HTTP date.
  Duration? _parseRetryAfter(String? value) {
    if (value == null) return null;
    final trimmed = value.trim();
    final seconds = int.tryParse(trimmed);
    if (seconds != null) {
      return seconds <= 0 ? null : Duration(seconds: seconds);
    }
    try {
      final delay = HttpDate.parse(trimmed).difference(DateTime.now().toUtc());
      return delay.isNegative || delay == Duration.zero ? null : delay;
    } catch (_) {
      return null;
    }
  }

  void _markBatchRetry(
    List<AttendanceProofOutboxEntry> entries,
    String code, {
    Duration? minDelay,
  }) {
    final now = canonicalUtcTimestamp(DateTime.now());
    for (final entry in entries) {
      database.markProofRetryPending(
        proofId: entry.proofId,
        nextAttemptAt:
            _nextAttemptAt(entry.attemptCount + 1, minDelay: minDelay),
        now: now,
        errorCode: code,
      );
    }
  }

  String _nextAttemptAt(int attemptCount, {Duration? minDelay}) {
    final cappedAttempt = attemptCount.clamp(1, 6);
    final baseSeconds = 5 * (1 << (cappedAttempt - 1));
    final jitterSeconds = _random.nextInt(baseSeconds + 1);
    var delay = Duration(seconds: baseSeconds + jitterSeconds);
    if (minDelay != null && minDelay > delay) delay = minDelay;
    return canonicalUtcTimestamp(DateTime.now().toUtc().add(delay));
  }
}
