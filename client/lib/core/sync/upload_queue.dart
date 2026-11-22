import '../database/local_database.dart';

/// How long the server accepts a captured proof after class (7 days).
const Duration proofReconcileWindow = Duration(days: 7);

enum QueueItemState { waiting, uploading, retrying, needsReview, tooLate }

/// Presentation model for one scan in the upload queue.
class UploadQueueItem {
  const UploadQueueItem({
    required this.entry,
    required this.state,
    required this.label,
    required this.detail,
    this.retryIn,
  });

  final AttendanceLogEntry entry;
  final QueueItemState state;

  /// Short state label, e.g. "Waiting", "Retry in 12 s", "Too late to upload".
  final String label;

  /// Plain-language explanation / what to do. Never empty for review states.
  final String detail;
  final Duration? retryIn;

  bool get needsAttention =>
      state == QueueItemState.needsReview || state == QueueItemState.tooLate;
}

const _windowClosedCodes = {
  'RECONCILIATION_WINDOW_CLOSED',
  'SESSION_RECONCILED',
};

/// Maps an outbox/log entry to what the student should see.
UploadQueueItem describeQueueEntry(
  AttendanceLogEntry entry, {
  required DateTime now,
}) {
  final code = entry.lastErrorCode;
  final captured = DateTime.tryParse(entry.recordedAt)?.toUtc();
  final age =
      captured == null ? Duration.zero : now.toUtc().difference(captured);
  final rejected = entry.syncState == 'SERVER_REJECTED' ||
      entry.syncState == 'CONFLICT_REVIEW';

  if ((code != null && _windowClosedCodes.contains(code)) ||
      (!entry.isServerAccepted && age > proofReconcileWindow)) {
    return UploadQueueItem(
      entry: entry,
      state: QueueItemState.tooLate,
      label: 'Too late to upload',
      detail: code != null && _windowClosedCodes.contains(code)
          ? 'The 7-day upload window for this class has closed, so the server can no longer accept this scan. Ask your faculty to mark you present.'
          : 'This scan is more than 7 days old, so the server will not accept it. Ask your faculty to mark you present.',
    );
  }
  if (rejected) {
    return UploadQueueItem(
      entry: entry,
      state: QueueItemState.needsReview,
      label: 'Needs review',
      detail: _reviewReason(code),
    );
  }
  if (entry.syncState == 'SYNCING') {
    return UploadQueueItem(
      entry: entry,
      state: QueueItemState.uploading,
      label: 'Uploading',
      detail: 'Sending this scan to the attendance service.',
    );
  }
  if (entry.syncState == 'RETRY_PENDING' && entry.nextAttemptAt != null) {
    final next = DateTime.tryParse(entry.nextAttemptAt!)?.toUtc();
    final left = next?.difference(now.toUtc());
    if (left != null && left > Duration.zero) {
      final secs = left.inSeconds < 1 ? 1 : left.inSeconds;
      return UploadQueueItem(
        entry: entry,
        state: QueueItemState.retrying,
        label: secs >= 120
            ? 'Retry in ${(secs / 60).ceil()} min'
            : 'Retry in $secs s',
        detail: _retryReason(code),
        retryIn: left,
      );
    }
  }
  return UploadQueueItem(
    entry: entry,
    state: QueueItemState.waiting,
    label: 'Waiting',
    detail: 'Saved on this phone. It will upload automatically.',
  );
}

String _retryReason(String? code) {
  switch (code) {
    case 'NETWORK_UNAVAILABLE':
      return 'No connection. It is safe on this phone and will retry by itself.';
    case 'CAPTIVE_PORTAL':
      return 'This Wi-Fi needs a sign-in page. Finish signing in or switch to mobile data.';
    case 'HTTP_429':
      return 'The service asked us to slow down. Retrying shortly.';
    case String c when c.startsWith('HTTP_5'):
      return 'The service had a problem. Retrying shortly; your scan is safe.';
    default:
      return 'Will retry automatically. Your scan is safe on this phone.';
  }
}

String _reviewReason(String? code) {
  final base = switch (code) {
    'CLAIM_EXPIRED' => 'The code had expired when it was captured.',
    'INVALID_SIGNATURE' => 'The server could not verify this phone\'s proof.',
    'DEVICE_NOT_REGISTERED' ||
    'DEVICE_REVOKED' =>
      'This phone was not an approved device for the scan.',
    _ => 'The server did not accept this scan.',
  };
  return '$base What to do: scan the live QR again, or ask your faculty to mark you present. Your other scans are not affected.';
}

/// "just now", "5 min ago", "3 h ago", "2 d ago".
String timeAgo(DateTime then, DateTime now) {
  final d = now.toUtc().difference(then.toUtc());
  if (d.inSeconds < 45) return 'just now';
  if (d.inMinutes < 60) return '${d.inMinutes < 1 ? 1 : d.inMinutes} min ago';
  if (d.inHours < 24) return '${d.inHours} h ago';
  return '${d.inDays} d ago';
}
