import 'dart:convert';

import 'package:client/core/database/local_database.dart';

const fixtureStudentId = '50000000-0000-4000-8000-000000000001';
final _slots = <String, int>{};

/// Enqueues one signed-proof outbox row (payload is a stub; the sync tests
/// use mock servers). The store allows one claim per (session, student), so
/// each distinct [proofId] takes the next of the fixture's three sessions.
void enqueueFixtureProof(
  LocalAttendanceDatabase database,
  String proofId, {
  DateTime? createdAt,
  int? session,
}) {
  final created =
      (createdAt ?? DateTime.now().subtract(const Duration(minutes: 1)))
          .toUtc()
          .toIso8601String();
  final slot = _slots.putIfAbsent(
      '${database.hashCode}-$proofId',
      () =>
          _slots.keys
                  .where((k) => k.startsWith('${database.hashCode}-'))
                  .length %
              3 +
          1);
  final sessionId = session != null
      ? '80000000-0000-4000-8000-${session.toString().padLeft(12, '0')}'
      : '80000000-0000-4000-8000-00000000000$slot';
  final claimId = 'claim-$proofId';
  database.saveAttendanceClaim(
    AttendanceClaimProjection(
      claimId: claimId,
      sessionId: sessionId,
      studentId: fixtureStudentId,
      deviceRegistrationId: 'device-1',
      qrEpoch: 1,
      qrChallenge: 'challenge',
      qrIssuedAt: created,
      qrExpiresAt: created,
      qrSignature: 'signature',
      qrCapturedAt: created,
      claimCreatedAt: created,
      claimExpiresAt: created,
      claimState: 'PROOF_READY',
      deviceSignature: 'device-signature',
    ),
  );
  database.saveProofAndEnqueueOutbox(
    proofId: proofId,
    claimId: claimId,
    sessionId: sessionId,
    studentId: fixtureStudentId,
    deviceRegistrationId: 'device-1',
    payloadJson: jsonEncode({'proof_id': proofId}),
    createdAt: created,
  );
}

Map<String, dynamic> acceptedResult(String id, {String result = 'ACCEPTED'}) =>
    {
      'proof_id': id,
      'result': result,
      'attendance_record_id': 'rec-$id',
      'attendance_method': 'SECURE_PROOF',
      'recorded_at': '2026-09-02T10:00:01Z',
    };

AttendanceProofOutboxEntry? outboxEntry(
    LocalAttendanceDatabase db, String proofId) {
  final rows = db.pendingProofOutboxEntries(
      now: '2999-01-01T00:00:00Z', force: true, limit: 500);
  for (final e in rows) {
    if (e.proofId == proofId) return e;
  }
  return null;
}
