import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../../core/attendance/attendance_qr_protocol.dart';
import '../../core/database/local_database.dart';
import '../../core/security/device_crypto.dart';
import '../../core/sync/background_sync.dart';
import '../../core/sync/upload_queue.dart';
import '../../ui/dark_kit_extra_a.dart';
import '../../ui/product_theme.dart';
import '../../ui/responsive.dart';
import '../../ui/silk/network_skeleton.dart';
import '../../ui/silk/silk.dart';
import '../../ui/silk/silk_extra_a.dart';
import '../../ui/state_views.dart';
import 'upload_queue_page.dart';

const String _reviewAdvice =
    'What to do: scan the live QR again, or ask your faculty to mark you present. Your other scans are not affected.';

String _formatDateTime(String value) {
  final parsed = DateTime.tryParse(value);
  if (parsed == null) return value;
  final p =
      parsed.isUtc ? parsed.add(const Duration(hours: 5, minutes: 30)) : parsed;
  final day = p.day.toString().padLeft(2, '0');
  final month = p.month.toString().padLeft(2, '0');
  final hour = p.hour.toString().padLeft(2, '0');
  final minute = p.minute.toString().padLeft(2, '0');
  return '$day/$month/${p.year} $hour:$minute';
}

class StudentScanPage extends StatefulWidget {
  const StudentScanPage({
    super.key,
    required this.database,
    this.refreshToken = 0,
    required this.keyStore,
    this.onAttendanceRecorded,
    this.onViewAttendance,
    this.onSync,
  });

  /// Runs a full sync (used by the Upload queue's "Sync now").
  final Future<void> Function()? onSync;

  final int refreshToken;
  final LocalAttendanceDatabase database;
  final DeviceKeyStore keyStore;
  final Future<bool> Function()? onAttendanceRecorded;

  /// Offered as "View attendance" on the scan result (the shell switches to
  /// the Attendance tab). Hidden when null.
  final VoidCallback? onViewAttendance;

  @override
  State<StudentScanPage> createState() => _StudentScanPageState();
}

class _StudentScanPageState extends State<StudentScanPage> {
  StudentProfile? _student;
  List<AttendanceLogEntry> _entries = const [];
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant StudentScanPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.database != widget.database ||
        oldWidget.refreshToken != widget.refreshToken) {
      _load();
    }
  }

  void _load() {
    try {
      _student = widget.database.getCurrentStudent();
      _entries = widget.database.getRecentAttendanceLog(limit: 50);
      _error = null;
    } catch (error) {
      _error = error;
    }
  }

  @override
  Widget build(BuildContext context) {
    final student = _student;
    final entries = _entries;
    final recent = entries.take(3).toList();
    final failed = entries.where((e) => e.hasDiscrepancy).length;
    final pending =
        entries.where((e) => !e.isServerAccepted && !e.hasDiscrepancy).length;
    final text = Theme.of(context).textTheme;
    return SilkScaffold(
      intensity: 0.85,
      body: SafeArea(
        child: ConnectionBoundary(
          updatedAt: widget.database.lastSuccessfulSyncAt(),
          child: AdaptivePage(
            children: [
              const SizedBox(height: ProductSpacing.x2),
              Semantics(
                header: true,
                child: Text('Scan',
                    style: text.headlineMedium?.copyWith(
                        fontSize: 30,
                        fontWeight: FontWeight.w600,
                        letterSpacing: -0.6,
                        height: 1.15)),
              ),
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  student == null
                      ? 'Sync your account before scanning a classroom QR.'
                      : 'Your proof is saved on this phone first, then sent automatically.',
                  style: text.bodyMedium
                      ?.copyWith(color: ProductColors.textSecondary),
                ),
              ),
              const SizedBox(height: ProductSpacing.x5),
              _ScanHero(enabled: student != null, onTap: _openScanner),
              const SizedBox(height: ProductSpacing.x5),
              if (ConnectionScope.maybeOf(context)?.clockSkewWarning ??
                  false) ...[
                const _Note(
                  color: SilkPalette.amber,
                  icon: Icons.access_time_rounded,
                  title: 'Your phone clock looks wrong',
                  body:
                      'It differs from the server by more than 5 minutes. Scans can be rejected. Turn on automatic date and time in Settings.',
                ),
                const SizedBox(height: ProductSpacing.x4),
              ],
              if (student != null && failed > 0) ...[
                _ReviewNote(count: failed),
                const SizedBox(height: ProductSpacing.x4),
              ],
              if (student != null && pending > 0) ...[
                _SyncNote(count: pending),
                const SizedBox(height: ProductSpacing.x4),
              ],
              if (student != null)
                _QueueEntryCard(
                  waiting: pending,
                  review: failed,
                  lastSynced: widget.database.lastSuccessfulSyncAt(),
                  onTap: _openQueue,
                ),
              if (student != null) const SizedBox(height: ProductSpacing.x4),
              // Wrap, not Row: at huge text scales on narrow screens the action
              // drops under the title instead of overflowing.
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Semantics(
                    header: true,
                    child: Text('Recent scans',
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: text.titleLarge?.copyWith(
                            fontWeight: FontWeight.w600, letterSpacing: -0.3)),
                  ),
                  SilkTextAction(label: 'See all', onPressed: _openLogger),
                ],
              ),
              const SizedBox(height: ProductSpacing.x2),
              if (_error != null)
                StateView.error(
                  compact: true,
                  title: 'Could not read your scans',
                  message: 'Your saved scans are safe on this phone.',
                  onAction: () => setState(_load),
                )
              else if (recent.isEmpty)
                const StateView.empty(
                  compact: true,
                  icon: Icons.qr_code_2_rounded,
                  title: 'No scans yet',
                  message:
                      'No scans yet. Your scans will appear here with their sync status.',
                )
              else
                NetworkSkeleton(
                    radius: 22,
                    child: SatinCard(
                      radius: 22,
                      padding: EdgeInsets.zero,
                      child: Column(
                        children: [
                          for (var index = 0;
                              index < recent.length;
                              index++) ...[
                            Reveal(
                                index: index,
                                child: _RecentScanRow(
                                    entry: recent[index], onTap: _openLogger)),
                            if (index < recent.length - 1)
                              const Divider(
                                  height: 1, color: ProductColors.divider),
                          ],
                        ],
                      ),
                    )),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _openScanner() async {
    final result = await Navigator.of(context).push<_ScanCompletion>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => _AttendanceScannerRoute(
          database: widget.database,
          keyStore: widget.keyStore,
          onAttendanceRecorded: widget.onAttendanceRecorded,
        ),
      ),
    );
    if (!mounted) return;
    setState(_load);
    if (result == null) return;
    final kind = result.alreadyScanned
        ? ScanResultKind.alreadyScanned
        : result.synced
            ? ScanResultKind.success
            : ScanResultKind.savedOffline;
    final at = institutionNow();
    final time =
        '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}';
    final view = widget.onViewAttendance;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      backgroundColor: ProductColors.surfaceElevated,
      barrierColor: const Color(0x52143A28),
      constraints: const BoxConstraints(maxWidth: 520),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (sheetContext) => ScanResultSheet(
        kind: kind,
        courseName: result.courseName,
        detail: kind == ScanResultKind.alreadyScanned ? null : time,
        pendingCount: kind == ScanResultKind.savedOffline
            ? widget.database
                .getUploadQueue()
                .where((e) => e.syncState != 'SERVER_REJECTED')
                .length
            : 0,
        onOpenQueue: kind == ScanResultKind.savedOffline
            ? () {
                Navigator.of(sheetContext).pop();
                _openQueue();
              }
            : null,
        onViewAttendance: view == null
            ? null
            : () {
                Navigator.of(sheetContext).pop();
                view();
              },
      ),
    );
  }

  void _openQueue() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (routeContext) {
          final page = UploadQueuePage(
              database: widget.database, onSyncNow: widget.onSync);
          final monitor = ConnectionScope.maybeOf(context);
          return monitor == null
              ? page
              : ConnectionScope(monitor: monitor, child: page);
        },
      ),
    ).then((_) {
      if (mounted) setState(_load);
    });
  }

  void _openLogger() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ScanHistoryPage(database: widget.database),
      ),
    );
  }
}

class _ScanHero extends StatefulWidget {
  const _ScanHero({required this.enabled, required this.onTap});

  final bool enabled;
  final VoidCallback onTap;

  @override
  State<_ScanHero> createState() => _ScanHeroState();
}

class _ScanHeroState extends State<_ScanHero>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
      vsync: this, duration: const Duration(milliseconds: 2400));
  bool _animating = false;

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  void _sync(bool reduce) {
    final want = widget.enabled && !reduce;
    if (want == _animating) return;
    _animating = want;
    if (want) {
      _pulse.repeat(count: 4); // finite so the screen settles and saves battery
    } else {
      _pulse.stop();
      _pulse.value = 0;
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final reduce = MediaQuery.of(context).disableAnimations;
    _sync(reduce);
    final enabled = widget.enabled;
    final tone = enabled ? ProductColors.brandPrimary : ProductColors.textMuted;
    final media = MediaQuery.of(context);
    final short = media.size.height < 560;
    final scale = media.textScaler.scale(14) / 14;
    return Semantics(
      button: true,
      enabled: enabled,
      label: 'Scan attendance QR',
      child: ExcludeSemantics(
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: enabled ? widget.onTap : null,
          child: SatinCard(
            radius: 28,
            glow: enabled ? ProductColors.brandPrimary : null,
            padding:
                EdgeInsets.all(short ? ProductSpacing.x4 : ProductSpacing.x6),
            child: LayoutBuilder(builder: (context, c) {
              final horizontal = short && c.maxWidth >= 480;
              final dial = horizontal
                  ? 132.0
                  : (c.maxWidth < 240 || scale > 1.6
                      ? 124.0
                      : (short ? 148.0 : 188.0));
              final art = _pulseDial(dial, tone, enabled, reduce);
              final copy = Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: horizontal
                    ? CrossAxisAlignment.start
                    : CrossAxisAlignment.center,
                children: [
                  Text('Scan attendance QR',
                      textAlign:
                          horizontal ? TextAlign.start : TextAlign.center,
                      style: text.headlineSmall?.copyWith(
                          fontWeight: FontWeight.w600,
                          letterSpacing: -0.4,
                          color: enabled
                              ? ProductColors.textPrimary
                              : ProductColors.textSecondary)),
                  const SizedBox(height: ProductSpacing.x1),
                  Text(
                    enabled
                        ? 'Point your camera at the code on the classroom screen.'
                        : 'Scanning is off until this phone is signed in and synced once.',
                    textAlign: horizontal ? TextAlign.start : TextAlign.center,
                    style: text.bodyMedium
                        ?.copyWith(color: ProductColors.textSecondary),
                  ),
                  const SizedBox(height: ProductSpacing.x4),
                  DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: enabled
                          ? const LinearGradient(
                              begin: Alignment.topLeft,
                              end: Alignment.bottomRight,
                              colors: [
                                SilkPalette.jadeLight,
                                SilkPalette.jade,
                                SilkPalette.jadeDeep
                              ],
                              stops: [0, 0.55, 1],
                            )
                          : null,
                      color: enabled ? null : SilkPalette.mist,
                      borderRadius: BorderRadius.circular(18),
                      border: enabled
                          ? null
                          : Border.all(color: SilkPalette.hairline),
                      boxShadow: [
                        if (enabled)
                          BoxShadow(
                              color: ProductColors.brandPrimary
                                  .withValues(alpha: 0.30),
                              blurRadius: 28,
                              offset: const Offset(0, 12),
                              spreadRadius: -10),
                      ],
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                          horizontal: ProductSpacing.x5,
                          vertical: ProductSpacing.x3),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                              enabled
                                  ? Icons.center_focus_strong_rounded
                                  : Icons.lock_outline_rounded,
                              size: 20,
                              color: enabled
                                  ? ProductColors.onBrand
                                  : ProductColors.textMuted),
                          const SizedBox(width: ProductSpacing.x2),
                          Flexible(
                            child: Text(
                                enabled ? 'Open scanner' : 'Sync required',
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                textAlign: TextAlign.center,
                                style: text.titleMedium?.copyWith(
                                    fontWeight: FontWeight.w700,
                                    color: enabled
                                        ? ProductColors.onBrand
                                        : ProductColors.textMuted)),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              );
              if (horizontal) {
                return Row(children: [
                  art,
                  const SizedBox(width: ProductSpacing.x6),
                  Expanded(child: copy)
                ]);
              }
              return Column(children: [
                art,
                SizedBox(height: short ? ProductSpacing.x3 : ProductSpacing.x4),
                copy
              ]);
            }),
          ),
        ),
      ),
    );
  }

  Widget _pulseDial(double dial, Color tone, bool enabled, bool reduce) {
    final inner = dial * 0.6;
    return SizedBox(
      width: dial,
      height: dial,
      child: AnimatedBuilder(
        animation: _pulse,
        builder: (context, _) {
          final t = reduce ? 0.0 : _pulse.value;
          final glow = reduce ? 0.5 : 0.5 + 0.5 * math.sin(t * math.pi * 2);
          return CustomPaint(
            painter: _PulseRingPainter(
                t: t,
                color: tone,
                enabled: enabled && !reduce,
                innerRadius: inner / 2),
            child: Center(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: RadialGradient(
                    center: const Alignment(-0.3, -0.4),
                    colors: [Colors.white, SilkPalette.tint(tone, 0.14)],
                  ),
                  border:
                      Border.all(color: tone.withValues(alpha: 0.55), width: 2),
                  boxShadow: [
                    BoxShadow(
                      color: tone.withValues(
                          alpha: enabled ? 0.10 + 0.12 * glow : 0.0),
                      blurRadius: 28 + 14 * glow,
                      offset: const Offset(0, 8),
                      spreadRadius: 2,
                    ),
                  ],
                ),
                child: SizedBox(
                  width: inner,
                  height: inner,
                  child: Icon(
                      enabled
                          ? Icons.qr_code_scanner_rounded
                          : Icons.lock_outline_rounded,
                      size: inner * 0.53,
                      color: SilkPalette.inkOn(tone,
                          background: SilkPalette.tint(tone, 0.14),
                          minContrast: 3.2)),
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

class _PulseRingPainter extends CustomPainter {
  _PulseRingPainter(
      {required this.t,
      required this.color,
      required this.enabled,
      required this.innerRadius});

  final double t;
  final Color color;
  final bool enabled;
  final double innerRadius;

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final base = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5
      ..color = color.withValues(alpha: 0.18);
    canvas.drawCircle(c, size.width / 2 - 2, base);
    if (!enabled) return;
    for (final phase in [0.0, 0.5]) {
      final p = (t + phase) % 1.0;
      final r = innerRadius + (size.width / 2 - innerRadius - 2) * p;
      canvas.drawCircle(
        c,
        r,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..color = color.withValues(alpha: 0.32 * (1 - p)),
      );
    }
  }

  @override
  bool shouldRepaint(covariant _PulseRingPainter old) =>
      old.t != t ||
      old.color != color ||
      old.enabled != enabled ||
      old.innerRadius != innerRadius;
}

class _Note extends StatelessWidget {
  const _Note(
      {required this.color,
      required this.icon,
      required this.title,
      required this.body});

  final Color color;
  final IconData icon;
  final String? title;
  final String body;

  @override
  Widget build(BuildContext context) =>
      SilkNote(color: color, icon: icon, title: title, body: body);
}

/// Always-visible entry to the Upload queue from the Scan tab.
class _QueueEntryCard extends StatelessWidget {
  const _QueueEntryCard(
      {required this.waiting,
      required this.review,
      required this.lastSynced,
      required this.onTap});

  final int waiting;
  final int review;
  final DateTime? lastSynced;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final parts = <String>[
      if (waiting > 0) '$waiting waiting',
      if (review > 0) '$review need review',
      if (waiting == 0 && review == 0) 'All caught up',
      lastSynced == null
          ? 'not synced yet'
          : 'synced ${timeAgo(lastSynced!, DateTime.now())}',
    ];
    return SatinCard(
      radius: 22,
      padding: EdgeInsets.zero,
      onTap: onTap,
      semanticLabel: 'Upload queue. ${parts.join(', ')}',
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: Padding(
          padding: const EdgeInsets.symmetric(
              horizontal: ProductSpacing.x4, vertical: ProductSpacing.x3),
          child: Row(
            children: [
              const Icon(Icons.cloud_upload_outlined,
                  color: ProductColors.brandPrimaryStrong),
              const SizedBox(width: ProductSpacing.x3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Upload queue',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: text.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w600)),
                    Text(parts.join(' · '),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: text.bodySmall),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded,
                  color: ProductColors.textSecondary),
            ],
          ),
        ),
      ),
    );
  }
}

class _SyncNote extends StatelessWidget {
  const _SyncNote({required this.count});

  final int count;

  @override
  Widget build(BuildContext context) {
    return _Note(
      color: SilkPalette.amber,
      icon: Icons.cloud_upload_outlined,
      title: null,
      body:
          '$count ${count == 1 ? 'scan is' : 'scans are'} waiting to sync. They are safe on this phone and will upload when you are online.',
    );
  }
}

class _ReviewNote extends StatelessWidget {
  const _ReviewNote({required this.count});

  final int count;

  @override
  Widget build(BuildContext context) {
    return _Note(
      color: SilkPalette.coral,
      icon: Icons.error_outline_rounded,
      title: '$count ${count == 1 ? 'scan needs' : 'scans need'} review',
      body:
          'The server did not accept ${count == 1 ? 'it' : 'them'}. $_reviewAdvice',
    );
  }
}

class _RecentScanRow extends StatelessWidget {
  const _RecentScanRow({required this.entry, required this.onTap});

  final AttendanceLogEntry entry;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final accepted = entry.isServerAccepted;
    final failed = entry.hasDiscrepancy;
    final color = failed
        ? SilkPalette.coral
        : accepted
            ? ProductColors.success
            : SilkPalette.amber;
    final fg = SilkPalette.inkOn(color, background: Colors.white);
    final label = failed
        ? 'Needs review'
        : accepted
            ? 'Synchronized'
            : 'Stored locally';
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(
            horizontal: ProductSpacing.x4, vertical: 14),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: SilkPalette.tint(color, 0.14),
                borderRadius: BorderRadius.circular(14),
              ),
              child: Icon(
                failed
                    ? Icons.error_outline_rounded
                    : accepted
                        ? Icons.check_rounded
                        : Icons.schedule_rounded,
                color: fg,
                size: 20,
              ),
            ),
            const SizedBox(width: ProductSpacing.x3),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${entry.courseCode} · ${entry.sectionCode}',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: text.titleMedium
                        ?.copyWith(fontSize: 15, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: text.bodyMedium?.copyWith(
                        fontSize: 13, color: fg, fontWeight: FontWeight.w600),
                  ),
                  Text(_formatDateTime(entry.recordedAt),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: text.bodySmall),
                  if (failed) ...[
                    const SizedBox(height: ProductSpacing.x1),
                    if (entry.lastErrorCode != null)
                      Text('Code: ${entry.lastErrorCode}',
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: text.bodySmall
                              ?.copyWith(color: ProductColors.textMuted)),
                    Text(_reviewAdvice,
                        maxLines: 4,
                        overflow: TextOverflow.ellipsis,
                        style: text.bodySmall
                            ?.copyWith(color: ProductColors.textSecondary)),
                  ],
                ],
              ),
            ),
            const Padding(
              padding: EdgeInsets.only(top: 8),
              child: Icon(Icons.chevron_right_rounded,
                  color: ProductColors.textMuted),
            ),
          ],
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Scan result sheet
// ---------------------------------------------------------------------------

enum ScanResultKind { success, alreadyScanned, savedOffline, rejected }

/// Result shown after a scan: success, already scanned, saved offline
/// (amber, syncs later) or rejected (coral, with the reason and what to do).
class ScanResultSheet extends StatelessWidget {
  const ScanResultSheet({
    super.key,
    required this.kind,
    this.courseName,
    this.reason,
    this.detail,
    this.onViewAttendance,
    this.pendingCount = 0,
    this.onOpenQueue,
  });

  /// Scans waiting to upload (including this one) for the offline variant.
  final int pendingCount;

  /// Shows an "Upload queue" action on the offline variant when set.
  final VoidCallback? onOpenQueue;

  final ScanResultKind kind;
  final String? courseName;
  final String? reason;

  /// Second line under the course, e.g. the time it was marked.
  final String? detail;

  /// Shows a "View attendance" text action when set.
  final VoidCallback? onViewAttendance;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final hasCourse = courseName != null && courseName!.trim().isNotEmpty;
    final course = hasCourse ? courseName! : 'this class';
    final (
      Color tone,
      IconData icon,
      String title,
      String body,
      String? hint,
      List<(String, bool)> chips
    ) = switch (kind) {
      ScanResultKind.success => (
          ProductColors.brandPrimary,
          Icons.check_rounded,
          'You\'re marked present',
          hasCourse ? course : 'Your attendance is recorded.',
          null,
          const [('Verified by server', true), ('Saved on this phone', false)],
        ),
      ScanResultKind.alreadyScanned => (
          ProductColors.brandPrimary,
          Icons.done_all_rounded,
          'Already marked present',
          'Your attendance for $course was already recorded. Nothing more to do.',
          null,
          const [('Recorded earlier', true)],
        ),
      ScanResultKind.savedOffline => (
          SilkPalette.amber,
          Icons.cloud_upload_outlined,
          'Saved on this phone',
          'Attendance for $course is saved securely. It will upload automatically when you are online.',
          'You do not need to scan again.',
          const [('Saved on this phone', true), ('Syncs automatically', false)],
        ),
      ScanResultKind.rejected => (
          SilkPalette.coral,
          Icons.close_rounded,
          'Code not accepted',
          reason ?? 'This QR code could not be used for attendance.',
          'What to do: hold steady on the live code on the classroom screen and scan again. If it keeps failing, tell your faculty.',
          const <(String, bool)>[],
        ),
    };
    final second = detail == null
        ? null
        : (kind == ScanResultKind.success && hasCourse
            ? detail
            : 'Marked at $detail');
    return SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(22, ProductSpacing.x1, 22, 22),
        child: Semantics(
          liveRegion: true,
          container: true,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const SizedBox(height: ProductSpacing.x3),
              Center(
                child: SilkFadeSlide(
                  offset: 8,
                  child: SilkResultBadge(icon: icon, color: tone, size: 96),
                ),
              ),
              const SizedBox(height: 22),
              Semantics(
                header: true,
                child: Text(title,
                    textAlign: TextAlign.center,
                    style: text.headlineSmall?.copyWith(
                        fontSize: 24,
                        fontWeight: FontWeight.w600,
                        letterSpacing: -0.4)),
              ),
              const SizedBox(height: ProductSpacing.x2),
              Text(body,
                  textAlign: TextAlign.center,
                  maxLines: kind == ScanResultKind.rejected ? 6 : 4,
                  overflow: TextOverflow.ellipsis,
                  style: text.bodyLarge?.copyWith(
                      fontSize: 15,
                      height: 1.5,
                      color: ProductColors.textSecondary)),
              if (second != null)
                Text(second,
                    textAlign: TextAlign.center,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: text.bodyLarge?.copyWith(
                        fontSize: 15,
                        color: ProductColors.textSecondary,
                        fontFeatures: silkTabular)),
              if (chips.isNotEmpty) ...[
                const SizedBox(height: ProductSpacing.x4),
                Wrap(
                  alignment: WrapAlignment.center,
                  spacing: ProductSpacing.x2,
                  runSpacing: ProductSpacing.x2,
                  children: [
                    for (final (label, strong) in chips)
                      SilkPill(label: label, color: tone, subtle: !strong),
                  ],
                ),
              ],
              if (kind == ScanResultKind.savedOffline && pendingCount > 0) ...[
                const SizedBox(height: ProductSpacing.x3),
                Text(
                  pendingCount == 1
                      ? '1 scan waiting to upload'
                      : '$pendingCount scans waiting to upload',
                  textAlign: TextAlign.center,
                  style: text.bodyMedium?.copyWith(
                      color: SilkPalette.amberText,
                      fontWeight: FontWeight.w600),
                ),
              ],
              if (hint != null) ...[
                const SizedBox(height: ProductSpacing.x4),
                SilkNote(
                    color: tone,
                    icon: kind == ScanResultKind.rejected
                        ? Icons.help_outline_rounded
                        : Icons.lightbulb_outline_rounded,
                    body: hint),
              ],
              const SizedBox(height: 22),
              JadeButton(
                  label: 'Done',
                  onPressed: () => Navigator.of(context).maybePop()),
              if (onOpenQueue != null &&
                  kind == ScanResultKind.savedOffline) ...[
                const SizedBox(height: ProductSpacing.x2),
                SilkTextAction(label: 'Upload queue', onPressed: onOpenQueue),
              ],
              if (onViewAttendance != null) ...[
                const SizedBox(height: ProductSpacing.x2),
                SilkTextAction(
                    label: 'View attendance', onPressed: onViewAttendance),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _ScanCompletion {
  const _ScanCompletion({
    required this.courseName,
    required this.synced,
    required this.alreadyScanned,
  });

  final String courseName;
  final bool synced;
  final bool alreadyScanned;
}

// ---------------------------------------------------------------------------
// Scanner
// ---------------------------------------------------------------------------

class _AttendanceScannerRoute extends StatefulWidget {
  const _AttendanceScannerRoute({
    required this.database,
    required this.keyStore,
    required this.onAttendanceRecorded,
  });

  final LocalAttendanceDatabase database;
  final DeviceKeyStore keyStore;
  final Future<bool> Function()? onAttendanceRecorded;

  @override
  State<_AttendanceScannerRoute> createState() =>
      _AttendanceScannerRouteState();
}

class _AttendanceScannerRouteState extends State<_AttendanceScannerRoute> {
  final controller = MobileScannerController(
    autoStart: false,
    detectionSpeed: DetectionSpeed.noDuplicates,
    formats: const [BarcodeFormat.qrCode],
    cameraResolution: const Size(1280, 720),
  );
  Timer? zoomTimer;
  bool processing = false;
  String? lastAttemptedRaw;
  String statusText =
      'The code changes every 5 seconds. Your proof is saved on this phone first, even without internet.';
  String? rejection;
  double zoomScale = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _retryCamera();
    });
    zoomTimer = Timer.periodic(const Duration(seconds: 3), (_) => _stepZoom());
  }

  @override
  void dispose() {
    zoomTimer?.cancel();
    controller.dispose();
    super.dispose();
  }

  Future<void> _stepZoom() async {
    if (!mounted || processing || !controller.value.isRunning) return;
    if (zoomScale >= 0.54) {
      zoomTimer?.cancel();
      return;
    }
    final next = zoomScale + 0.18;
    try {
      await controller.setZoomScale(next);
      if (mounted) {
        setState(() => zoomScale = next);
      }
    } catch (_) {
      zoomTimer?.cancel();
    }
  }

  Future<void> _process(String raw) async {
    if (!mounted || processing || ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    if (raw.trim().isEmpty || raw.length > 16384) return;
    if (lastAttemptedRaw == raw) return;
    lastAttemptedRaw = raw;
    setState(() {
      processing = true;
      rejection = null;
      statusText = 'Verifying secure attendance proof...';
    });
    try {
      await controller.stop();
      if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
      final created = await AttendanceClaimService(
        database: widget.database,
        keyStore: widget.keyStore,
      ).capture(raw);
      unawaited(scheduleImmediateAttendanceSync());
      HapticFeedback.mediumImpact();
      final synced = created.alreadyScanned
          ? true
          : await widget.onAttendanceRecorded?.call() ?? false;
      if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
      Navigator.of(context).pop(
        _ScanCompletion(
          courseName: created.courseName,
          synced: synced,
          alreadyScanned: created.alreadyScanned,
        ),
      );
    } on AttendanceQrException catch (exception) {
      assert(() {
        debugPrint('Attendance QR verification failed: ${exception.code}');
        return true;
      }());
      HapticFeedback.heavyImpact();
      if (mounted) {
        setState(() {
          processing = false;
          lastAttemptedRaw = null;
          rejection = exception.message;
          statusText = exception.message;
        });
        await _retryCamera();
      }
    } catch (_) {
      HapticFeedback.heavyImpact();
      if (mounted) {
        setState(() {
          processing = false;
          lastAttemptedRaw = null;
          rejection = 'Invalid QR code. Please scan the classroom QR.';
          statusText = 'Invalid QR code. Please scan the classroom QR.';
        });
        await _retryCamera();
      }
    }
  }

  Future<void> _toggleTorch() async {
    try {
      await controller.toggleTorch();
    } catch (_) {
      if (mounted) {
        setState(() {
          statusText = 'Could not switch the torch. Try again.';
        });
      }
    }
  }

  Future<void> _retryCamera() async {
    if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
    try {
      await controller.start();
    } catch (_) {
      // The error builder keeps showing the current problem.
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      // Live camera viewfinder stays black.
      backgroundColor: Colors.black,
      body: SafeArea(
        child: ValueListenableBuilder<MobileScannerState>(
          valueListenable: controller,
          builder: (context, state, _) {
            final cameraProblem = state.error != null;
            final torchOn = state.torchState == TorchState.on;
            final torchUnavailable = state.torchState == TorchState.unavailable;
            return Stack(
              fit: StackFit.expand,
              children: [
                MobileScanner(
                  controller: controller,
                  fit: BoxFit.cover,
                  placeholderBuilder: (context) => const ScannerCameraOverlay(
                      kind: ScannerCameraProblem.starting),
                  errorBuilder: (context, error) {
                    final kind = state.isStarting
                        ? ScannerCameraProblem.starting
                        : ScannerCameraOverlay.kindForCode(
                            error.errorCode.name);
                    return ScannerCameraOverlay(
                      kind: kind,
                      detail: error.errorCode.name,
                      onRetry: state.isStarting ||
                              kind == ScannerCameraProblem.unsupported
                          ? null
                          : _retryCamera,
                    );
                  },
                  onDetect: (capture) {
                    final raw = capture.barcodes.isEmpty
                        ? null
                        : capture.barcodes.first.rawValue;
                    if (raw != null) {
                      _process(raw);
                    }
                  },
                ),
                if (!cameraProblem) ...[
                  DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [
                          const Color(0xFF030806).withValues(alpha: 0.55),
                          const Color(0xFF030806).withValues(alpha: 0.25),
                          const Color(0xFF030806).withValues(alpha: 0.7),
                        ],
                        stops: const [0, 0.45, 1],
                      ),
                    ),
                  ),
                  _FullScreenScannerFrame(
                      rejected: rejection != null, busy: processing),
                ],
                PositionedDirectional(
                  top: ProductSpacing.x4,
                  start: ProductSpacing.x4,
                  end: ProductSpacing.x4,
                  child: SilkOnMedia(
                      enabled: !cameraProblem,
                      child: Row(
                        children: [
                          SilkRoundButton(
                            tooltip: 'Close scanner',
                            icon: Icons.close_rounded,
                            onPressed: () => Navigator.of(context).pop(),
                          ),
                          const Spacer(),
                          if (!cameraProblem)
                            SilkRoundButton(
                              tooltip: torchUnavailable
                                  ? 'Torch unavailable on this camera'
                                  : torchOn
                                      ? 'Turn torch off'
                                      : 'Turn torch on',
                              icon: torchOn
                                  ? Icons.flashlight_on_rounded
                                  : torchUnavailable
                                      ? Icons.flash_off_rounded
                                      : Icons.flashlight_off_outlined,
                              active: torchOn,
                              onPressed: state.isRunning &&
                                      !processing &&
                                      !torchUnavailable
                                  ? _toggleTorch
                                  : null,
                            ),
                        ],
                      )),
                ),
                if (!cameraProblem)
                  Positioned(
                    left: ProductSpacing.x4,
                    right: ProductSpacing.x4,
                    bottom: ProductSpacing.x4,
                    child: Align(
                      alignment: Alignment.bottomCenter,
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 480),
                        child: _ScannerBottomInstruction(
                          statusText: statusText,
                          processing: processing,
                          zoomScale: zoomScale,
                          rejected: rejection != null,
                          torchUnavailable: torchUnavailable,
                        ),
                      ),
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// Viewfinder rectangle shared by the frame and the sweep line.
Rect _viewfinderRect(Size size) {
  final side = (size.shortestSide * 0.68).clamp(180.0, 340.0);
  final landscape = size.width > size.height;
  return Rect.fromCenter(
    center: Offset(
        size.width / 2, landscape ? size.height * 0.44 : size.height * 0.38),
    width: side,
    height: landscape ? (size.height * 0.58).clamp(140.0, side) : side,
  );
}

/// Glowing jade corner brackets with a soft sweep line. The sweep runs a few
/// passes and settles; it is static when animations are disabled.
class _FullScreenScannerFrame extends StatefulWidget {
  const _FullScreenScannerFrame({this.rejected = false, this.busy = false});

  final bool rejected;
  final bool busy;

  @override
  State<_FullScreenScannerFrame> createState() =>
      _FullScreenScannerFrameState();
}

class _FullScreenScannerFrameState extends State<_FullScreenScannerFrame>
    with SingleTickerProviderStateMixin {
  late final AnimationController _sweep = AnimationController(
      vsync: this, duration: const Duration(milliseconds: 2200));
  bool? _running;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final run = !MediaQuery.disableAnimationsOf(context);
    if (run == _running) return;
    _running = run;
    if (run) {
      _sweep.repeat(reverse: true);
    } else {
      _sweep.stop();
      _sweep.value = 0.46;
    }
  }

  @override
  void dispose() {
    _sweep.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Bright jade reads over the live (dark) camera feed.
    final color = widget.rejected
        ? SilkPalette.coral
        : SilkPalette.accentFor(SilkMood.calm);
    return IgnorePointer(
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: _sweep,
          builder: (context, _) => CustomPaint(
            painter: _FullScreenScannerFramePainter(
              color: color,
              sweep: widget.busy || widget.rejected
                  ? null
                  : Curves.easeInOutSine.transform(_sweep.value),
            ),
          ),
        ),
      ),
    );
  }
}

class _FullScreenScannerFramePainter extends CustomPainter {
  _FullScreenScannerFramePainter({required this.color, this.sweep});

  final Color color;

  /// 0..1 position of the sweep line, or null to hide it.
  final double? sweep;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = _viewfinderRect(size);
    const radius = 22.0;
    final arm = (rect.shortestSide * 0.22).clamp(36.0, 64.0);
    final glow = Paint()
      ..color = color.withValues(alpha: 0.6)
      ..strokeWidth = 8
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 9);
    final line = Paint()
      ..color = color
      ..strokeWidth = 4
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke;
    for (final (corner, dx, dy) in [
      (rect.topLeft, 1.0, 1.0),
      (rect.topRight, -1.0, 1.0),
      (rect.bottomLeft, 1.0, -1.0),
      (rect.bottomRight, -1.0, -1.0),
    ]) {
      final path = Path()
        ..moveTo(corner.dx, corner.dy + dy * arm)
        ..lineTo(corner.dx, corner.dy + dy * radius)
        ..arcToPoint(Offset(corner.dx + dx * radius, corner.dy),
            radius: const Radius.circular(radius), clockwise: dx * dy > 0)
        ..lineTo(corner.dx + dx * arm, corner.dy);
      canvas.drawPath(path, glow);
      canvas.drawPath(path, line);
    }
    final t = sweep;
    if (t == null) return;
    final y = rect.top + rect.height * (0.08 + 0.84 * t);
    final band =
        Rect.fromLTRB(rect.left + 14, y - 1.5, rect.right - 14, y + 1.5);
    final shader = LinearGradient(colors: [
      color.withValues(alpha: 0),
      color.withValues(alpha: 0.9),
      color.withValues(alpha: 0),
    ]).createShader(band);
    canvas.drawRRect(
        RRect.fromRectAndRadius(band.inflate(4), const Radius.circular(8)),
        Paint()
          ..shader = shader
          ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 8));
    canvas.drawRRect(RRect.fromRectAndRadius(band, const Radius.circular(2)),
        Paint()..shader = shader);
  }

  @override
  bool shouldRepaint(covariant _FullScreenScannerFramePainter old) =>
      old.color != color || old.sweep != sweep;
}

class _ScannerBottomInstruction extends StatelessWidget {
  const _ScannerBottomInstruction({
    required this.statusText,
    required this.processing,
    required this.zoomScale,
    this.rejected = false,
    this.torchUnavailable = false,
  });

  final String statusText;
  final bool processing;
  final double zoomScale;
  final bool rejected;
  final bool torchUnavailable;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final height = MediaQuery.of(context).size.height;
    final tone = rejected ? SilkPalette.coral : SilkPalette.jadeLight;
    final reduce = MediaQuery.disableAnimationsOf(context);
    final title = processing
        ? 'Marking attendance'
        : rejected
            ? 'Code not accepted'
            : 'Point at the classroom QR';
    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: math.max(120.0, height * 0.5)),
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(28),
        ),
        child: SatinCard(
          radius: 28,
          glow: rejected ? SilkPalette.coral : null,
          padding: const EdgeInsets.all(ProductSpacing.x5),
          child: SingleChildScrollView(
            child: Semantics(
              liveRegion: true,
              container: true,
              child: AnimatedSwitcher(
                duration:
                    reduce ? Duration.zero : const Duration(milliseconds: 220),
                child: Column(
                  key: ValueKey(title),
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        if (processing)
                          SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(
                                strokeWidth: 2, color: tone),
                          )
                        else
                          Container(
                            width: 10,
                            height: 10,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: tone,
                              boxShadow: [
                                BoxShadow(
                                    color: tone.withValues(alpha: 0.35),
                                    blurRadius: 8,
                                    spreadRadius: 1)
                              ],
                            ),
                          ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            title,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: text.titleLarge?.copyWith(
                                fontWeight: FontWeight.w600,
                                letterSpacing: -0.2,
                                color: rejected
                                    ? SilkPalette.coralText
                                    : ProductColors.textPrimary),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: ProductSpacing.x2),
                    Text(
                      statusText,
                      maxLines: 4,
                      overflow: TextOverflow.ellipsis,
                      style: text.bodyMedium?.copyWith(
                          height: 1.5, color: ProductColors.textSecondary),
                    ),
                    if (rejected) ...[
                      const SizedBox(height: ProductSpacing.x1),
                      Text(
                        'What to do: hold steady on the live code on the classroom screen and try again.',
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        style: text.bodySmall
                            ?.copyWith(color: ProductColors.textPrimary),
                      ),
                    ],
                    if (height > 520) ...[
                      const SizedBox(height: 14),
                      Wrap(
                        spacing: ProductSpacing.x2,
                        runSpacing: ProductSpacing.x2,
                        children: [
                          SilkPill(
                            label:
                                'Hold steady · ${(1 + zoomScale * 3).toStringAsFixed(1)}× zoom',
                            icon: Icons.zoom_in_rounded,
                          ),
                          if (torchUnavailable)
                            const SilkPill(
                              label: 'Torch unavailable',
                              icon: Icons.flash_off_rounded,
                              color: SilkPalette.amber,
                            )
                          else
                            const SilkPill(
                                label: 'Works offline',
                                icon: Icons.offline_bolt_outlined,
                                subtle: true),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Camera problem overlay
// ---------------------------------------------------------------------------

enum ScannerCameraProblem { starting, permissionDenied, unsupported, error }

/// Full-bleed explanation shown instead of the camera preview while it is
/// starting, or when it cannot run. No settings package: it explains where to
/// go and offers a retry.
class ScannerCameraOverlay extends StatelessWidget {
  const ScannerCameraOverlay(
      {super.key, required this.kind, this.detail, this.onRetry});

  final ScannerCameraProblem kind;

  /// Technical code (shown small, truncated).
  final String? detail;
  final VoidCallback? onRetry;

  static ScannerCameraProblem kindForCode(String code) {
    final normalized = code.toLowerCase();
    if (normalized.contains('permission')) {
      return ScannerCameraProblem.permissionDenied;
    }
    if (normalized.contains('unsupported')) {
      return ScannerCameraProblem.unsupported;
    }
    return ScannerCameraProblem.error;
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    if (kind == ScannerCameraProblem.starting) {
      return ColoredBox(
        color: Colors.black,
        child: Center(
          child: Semantics(
            label: 'Starting camera',
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const SizedBox(
                  width: 28,
                  height: 28,
                  child: CircularProgressIndicator(
                      strokeWidth: 3, color: ProductColors.brandPrimary),
                ),
                const SizedBox(height: ProductSpacing.x3),
                Text('Starting camera...',
                    style: text.bodyMedium?.copyWith(color: Colors.white),
                    textAlign: TextAlign.center),
              ],
            ),
          ),
        ),
      );
    }
    final (IconData icon, String title, String message, List<String> steps) =
        switch (kind) {
      ScannerCameraProblem.permissionDenied => (
          Icons.no_photography_outlined,
          'Camera access is off',
          'OfflineQR needs the camera to read the classroom QR. It never records or uploads photos.',
          const [
            'Open your phone Settings.',
            'Go to Apps, then OfflineQR, then Permissions.',
            'Set Camera to Allow.',
            'Come back here and tap Try again.',
          ],
        ),
      ScannerCameraProblem.unsupported => (
          Icons.videocam_off_outlined,
          'Scanning is not supported',
          'This device has no usable camera for secure QR scanning.',
          const [
            'Use a phone with a rear camera.',
            'Ask your faculty to mark your attendance instead.',
          ],
        ),
      _ => (
          Icons.videocam_off_outlined,
          'Camera unavailable',
          'The camera could not be started. Another app may be using it.',
          const [
            'Close other apps that use the camera.',
            'Tap Try again, or close the scanner and reopen it.',
          ],
        ),
    };
    return SilkBackground(
      mood: kind == ScannerCameraProblem.permissionDenied
          ? SilkMood.warning
          : SilkMood.danger,
      intensity: 0.8,
      child: LayoutBuilder(builder: (context, c) {
        return SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(
              ProductSpacing.x5, 72, ProductSpacing.x5, ProductSpacing.x5),
          child: ConstrainedBox(
            constraints: BoxConstraints(
                minHeight: math.max(0, c.maxHeight - 72 - ProductSpacing.x5)),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Semantics(
                  container: true,
                  liveRegion: true,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Center(
                          child: SilkIconBadge(
                              icon: icon,
                              size: 96,
                              mood:
                                  kind == ScannerCameraProblem.permissionDenied
                                      ? SilkMood.warning
                                      : SilkMood.danger)),
                      const SizedBox(height: ProductSpacing.x6),
                      Text(title,
                          textAlign: TextAlign.center,
                          style: text.headlineSmall?.copyWith(
                              fontWeight: FontWeight.w600,
                              letterSpacing: -0.4)),
                      const SizedBox(height: ProductSpacing.x2),
                      Text(message,
                          textAlign: TextAlign.center, style: text.bodyMedium),
                      const SizedBox(height: ProductSpacing.x4),
                      SatinCard(
                        padding: const EdgeInsets.all(ProductSpacing.x4),
                        radius: 22,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            for (var i = 0; i < steps.length; i++)
                              Padding(
                                padding: EdgeInsets.only(
                                    bottom: i == steps.length - 1
                                        ? 0
                                        : ProductSpacing.x2),
                                child: Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    SizedBox(
                                      width: 24,
                                      child: Text('${i + 1}.',
                                          style: text.bodyMedium?.copyWith(
                                              color: ProductColors
                                                  .brandPrimaryStrong,
                                              fontWeight: FontWeight.w700,
                                              fontFeatures: silkTabular)),
                                    ),
                                    Expanded(
                                      child: Text(steps[i],
                                          style: text.bodyMedium?.copyWith(
                                              color:
                                                  ProductColors.textPrimary)),
                                    ),
                                  ],
                                ),
                              ),
                          ],
                        ),
                      ),
                      if (onRetry != null) ...[
                        const SizedBox(height: ProductSpacing.x4),
                        JadeButton(label: 'Try again', onPressed: onRetry),
                      ],
                      if (detail != null) ...[
                        const SizedBox(height: ProductSpacing.x3),
                        Text('Code: $detail',
                            textAlign: TextAlign.center,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: text.bodySmall
                                ?.copyWith(color: ProductColors.textMuted)),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
        );
      }),
    );
  }
}

// ---------------------------------------------------------------------------
// Scan history
// ---------------------------------------------------------------------------

class ScanHistoryPage extends StatefulWidget {
  const ScanHistoryPage({super.key, required this.database});

  final LocalAttendanceDatabase database;

  @override
  State<ScanHistoryPage> createState() => _ScanHistoryPageState();
}

class _ScanHistoryPageState extends State<ScanHistoryPage> {
  List<AttendanceLogEntry> _entries = const [];
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() {
    try {
      _entries = widget.database.getRecentAttendanceLog(limit: 500);
      _error = null;
    } catch (error) {
      _error = error;
    }
  }

  @override
  Widget build(BuildContext context) {
    final entries = _entries;
    final accepted = entries.where((e) => e.isServerAccepted).length;
    final review = entries.where((e) => e.hasDiscrepancy).length;
    final waiting = entries.length - accepted - review;
    final text = Theme.of(context).textTheme;
    return SilkScaffold(
      intensity: 0.7,
      appBar: AppBar(
          backgroundColor: Colors.transparent,
          title: const Text('Scan history')),
      body: SafeArea(
        child: LayoutBuilder(builder: (context, c) {
          final base = c.maxWidth >= Breakpoints.medium
              ? ProductSpacing.x6
              : ProductSpacing.x4;
          final side = ((c.maxWidth - 640) / 2).clamp(base, double.infinity);
          return CustomScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            slivers: [
              SliverPadding(
                padding: EdgeInsets.symmetric(horizontal: side),
                sliver: SliverList(
                  delegate: SliverChildListDelegate([
                    const SizedBox(height: ProductSpacing.x4),
                    if (_error != null)
                      StateView.error(
                        title: 'Could not read your scans',
                        message: 'Your saved scans are safe on this phone.',
                        onAction: () => setState(_load),
                      )
                    else if (entries.isEmpty)
                      const StateView.empty(
                        icon: Icons.receipt_long_outlined,
                        title: 'No scans recorded',
                        message:
                            'Every scan appears here with its sync status.',
                      )
                    else ...[
                      Wrap(
                        spacing: ProductSpacing.x2,
                        runSpacing: ProductSpacing.x2,
                        children: [
                          SilkPill(
                              label: '$accepted synced',
                              color: ProductColors.success,
                              icon: Icons.check_rounded),
                          if (waiting > 0)
                            SilkPill(
                                label: '$waiting waiting',
                                color: SilkPalette.amber,
                                icon: Icons.schedule_rounded),
                          if (review > 0)
                            SilkPill(
                                label: '$review need review',
                                color: SilkPalette.coral,
                                icon: Icons.error_outline_rounded),
                        ],
                      ),
                      if (review > 0) ...[
                        const SizedBox(height: ProductSpacing.x3),
                        _ReviewNote(count: review),
                      ],
                      const SizedBox(height: ProductSpacing.x4),
                      Text(
                          '${entries.length} ${entries.length == 1 ? 'scan' : 'scans'}',
                          style: text.labelMedium),
                      const SizedBox(height: ProductSpacing.x2),
                    ],
                  ]),
                ),
              ),
              if (entries.isNotEmpty && _error == null)
                SliverPadding(
                  padding:
                      EdgeInsets.fromLTRB(side, 0, side, ProductSpacing.x8),
                  sliver: SliverList.builder(
                    itemCount: entries.length,
                    itemBuilder: (context, i) => Padding(
                      padding: const EdgeInsets.only(bottom: ProductSpacing.x3),
                      child: i < 10
                          ? Reveal(
                              index: i,
                              child: _LoggerDetailCard(entry: entries[i]))
                          : _LoggerDetailCard(entry: entries[i]),
                    ),
                  ),
                )
              else
                const SliverToBoxAdapter(
                    child: SizedBox(height: ProductSpacing.x8)),
            ],
          );
        }),
      ),
    );
  }
}

class _LoggerDetailCard extends StatelessWidget {
  const _LoggerDetailCard({required this.entry});

  final AttendanceLogEntry entry;

  @override
  Widget build(BuildContext context) {
    final display = _displayState(entry);
    final text = Theme.of(context).textTheme;
    final failed = entry.hasDiscrepancy;
    return SatinCard(
      radius: 22,
      padding: const EdgeInsets.all(ProductSpacing.x4),
      glow: failed ? SilkPalette.coral : null,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: ProductSpacing.x2,
            runSpacing: ProductSpacing.x2,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(entry.courseCode,
                  style: text.titleLarge?.copyWith(fontWeight: FontWeight.w600),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis),
              SilkPill(label: display.$1, color: display.$2, icon: display.$4),
            ],
          ),
          const SizedBox(height: ProductSpacing.x1),
          Text('${entry.courseName} · ${entry.sectionCode}',
              style: text.bodyLarge,
              maxLines: 3,
              overflow: TextOverflow.ellipsis),
          const SizedBox(height: ProductSpacing.x1),
          Text(_formatDateTime(entry.recordedAt),
              style: text.bodyMedium,
              maxLines: 2,
              overflow: TextOverflow.ellipsis),
          if (failed) ...[
            const SizedBox(height: ProductSpacing.x2),
            const _Note(
                color: SilkPalette.coral,
                icon: Icons.help_outline_rounded,
                title: null,
                body: _reviewAdvice),
          ],
          Theme(
            data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
            child: ExpansionTile(
              tilePadding: EdgeInsets.zero,
              childrenPadding: const EdgeInsets.only(bottom: ProductSpacing.x2),
              expandedCrossAxisAlignment: CrossAxisAlignment.start,
              title: Text('Details', style: text.labelLarge),
              children: [
                _LogField(label: 'Claim state', value: entry.claimState),
                _LogField(label: 'Sync state', value: display.$3),
                _LogField(
                    label: 'Attempts', value: entry.attemptCount.toString()),
                if (entry.lastErrorCode != null)
                  _LogField(label: 'Review code', value: entry.lastErrorCode!),
                _LogField(label: 'Proof ID', value: entry.proofId),
                _LogField(label: 'Session ID', value: entry.sessionId),
              ],
            ),
          ),
        ],
      ),
    );
  }

  (String, Color, String, IconData) _displayState(AttendanceLogEntry entry) {
    if (entry.isServerAccepted) {
      return (
        'Server accepted',
        ProductColors.success,
        'SERVER_ACCEPTED',
        Icons.check_rounded
      );
    }
    if (entry.syncState == 'SERVER_REJECTED' ||
        entry.syncState == 'CONFLICT_REVIEW') {
      return (
        'Needs review',
        SilkPalette.coral,
        entry.syncState,
        Icons.error_outline_rounded
      );
    }
    if (entry.syncState == 'SYNCING') {
      return ('Syncing', ProductColors.info, 'SYNCING', Icons.sync_rounded);
    }
    if (entry.syncState == 'RETRY_PENDING') {
      return (
        'Sync pending',
        SilkPalette.amber,
        'RETRY_PENDING',
        Icons.schedule_rounded
      );
    }
    return (
      'Stored locally',
      SilkPalette.amber,
      entry.syncState,
      Icons.schedule_rounded
    );
  }
}

class _LogField extends StatelessWidget {
  const _LogField({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: ProductSpacing.x2),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: ProductColors.textMuted,
                  fontWeight: FontWeight.w900,
                ),
          ),
          const SizedBox(height: 2),
          SelectableText(
            value,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: ProductColors.textPrimary,
                  fontWeight: FontWeight.w700,
                ),
          ),
        ],
      ),
    );
  }
}
