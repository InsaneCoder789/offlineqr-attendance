import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/database/local_database.dart';
import '../../ui/dark_kit_extra_b.dart';
import '../../ui/product_theme.dart';
import '../../ui/responsive.dart';
import '../../ui/silk/network_skeleton.dart';
import '../../ui/silk/silk.dart';
import '../student_scan/upload_queue_page.dart';
import '../../ui/silk/silk_extra_b.dart';
import '../device_security/device_screen.dart';

/// Which settings row is expanded inline (only one at a time).
enum _Detail { account, sync, offline }

/// Counts shown by the Synchronization / Offline data rows. Read once per
/// build from the local database; every read is guarded so a storage hiccup
/// shows dashes instead of breaking the page.
class ProfileDataSummary {
  const ProfileDataSummary({
    this.timetableEntries,
    this.attendanceRows,
    this.pendingUploads,
    this.needsReview,
    this.latestRecord,
  });

  final int? timetableEntries;
  final int? attendanceRows;
  final int? pendingUploads;
  final int? needsReview;
  final String? latestRecord;

  factory ProfileDataSummary.read(LocalAttendanceDatabase database) {
    int? timetable;
    int? attendance;
    int? pending;
    int? review;
    String? latest;
    try {
      timetable = [
        for (var day = 1; day <= 7; day++)
          database.getTimetableForDay(day).length
      ].fold<int>(0, (a, b) => a + b);
    } catch (_) {}
    try {
      attendance = database.getAttendanceHistory().length;
    } catch (_) {}
    try {
      final log = database.getRecentAttendanceLog(limit: 500);
      pending =
          log.where((e) => !e.isServerAccepted && !e.hasDiscrepancy).length;
      review = log.where((e) => e.hasDiscrepancy).length;
      latest = log.isEmpty ? null : log.first.recordedAt;
    } catch (_) {}
    return ProfileDataSummary(
      timetableEntries: timetable,
      attendanceRows: attendance,
      pendingUploads: pending,
      needsReview: review,
      latestRecord: latest,
    );
  }
}

class StudentProfilePage extends StatefulWidget {
  const StudentProfilePage({
    super.key,
    required this.database,
    this.onSync,
  });

  final LocalAttendanceDatabase database;

  /// Runs a full sync; offered as "Sync now" in the Upload queue.
  final Future<void> Function()? onSync;

  /// Initials from the name's words that start with a letter ("Student
  /// 90010001" -> "S", "Aarav Mehta" -> "AM"). Falls back to the first
  /// character, then '?'.
  static String initialsOf(String name) {
    final words = name
        .trim()
        .split(RegExp(r'\s+'))
        .where(
            (w) => w.isNotEmpty && RegExp(r'^\p{L}', unicode: true).hasMatch(w))
        .toList();
    if (words.isEmpty) {
      final t = name.trim();
      return t.isEmpty ? '?' : t.characters.first.toUpperCase();
    }
    final first = words.first.characters.first;
    final last = words.length > 1 ? words.last.characters.first : '';
    return (first + last).toUpperCase();
  }

  @override
  State<StudentProfilePage> createState() => _StudentProfilePageState();
}

class _StudentProfilePageState extends State<StudentProfilePage> {
  _Detail? _open;

  void _toggle(_Detail d) => setState(() => _open = _open == d ? null : d);

  @override
  Widget build(BuildContext context) {
    final student = widget.database.getCurrentStudent();
    final summary = ProfileDataSummary.read(widget.database);
    final pending = summary.pendingUploads ?? 0;
    final review = summary.needsReview ?? 0;
    return SilkScaffold(
      intensity: 0.7,
      appBar: silkAppBar('Profile'),
      body: SafeArea(
        top: false,
        child: ConnectionBoundary(
          updatedAt: widget.database.lastSuccessfulSyncAt(),
          child: AdaptivePage(
            children: [
              const SizedBox(height: ProductSpacing.x2),
              FadeSlideIn(
                  child: FreshnessLabel(
                      updatedAt: widget.database.lastSuccessfulSyncAt())),
              FadeSlideIn(child: _ProfileHero(student: student)),
              const SizedBox(height: ProductSpacing.x6),
              FadeSlideIn(
                index: 1,
                child: SilkGroup(label: 'Security', children: [
                  SilkListRow(
                    icon: Icons.phone_android_rounded,
                    title: 'Attendance device',
                    subtitle: 'This phone registration and verification',
                    onTap: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => DeviceScreen(database: widget.database),
                      ),
                    ),
                  ),
                ]),
              ),
              const SizedBox(height: ProductSpacing.x5),
              FadeSlideIn(
                index: 2,
                child: SilkGroup(label: 'Data', children: [
                  _ExpandableRow(
                    icon: Icons.person_outline_rounded,
                    title: 'Account',
                    subtitle: 'Institutional identity and section',
                    open: _open == _Detail.account,
                    onToggle: () => _toggle(_Detail.account),
                    detail: student == null
                        ? const _DetailNote(
                            'No account is saved on this phone yet. Sign in and sync to see your details.')
                        : Column(children: [
                            _CopyRow(label: 'Name', value: student.displayName),
                            _CopyRow(
                                label: 'Roll number',
                                value: student.rollNumber),
                            _CopyRow(
                                label: 'Section', value: student.sectionCode),
                          ]),
                  ),
                  _ExpandableRow(
                    icon: Icons.sync_rounded,
                    mood: review > 0
                        ? SilkMood.danger
                        : pending > 0
                            ? SilkMood.warning
                            : SilkMood.calm,
                    title: 'Synchronization',
                    subtitle: _syncSubtitle(summary),
                    open: _open == _Detail.sync,
                    onToggle: () => _toggle(_Detail.sync),
                    detail: Column(children: [
                      SilkFactRow(
                          label: 'Latest record',
                          value: summary.latestRecord ?? 'None yet'),
                      SilkFactRow(
                          label: 'Waiting to upload',
                          value: _count(summary.pendingUploads)),
                      SilkFactRow(
                          label: 'Needs review',
                          value: _count(summary.needsReview)),
                      const _DetailNote(
                          'Pending records upload automatically when you are back online.'),
                      SilkListRow(
                        icon: Icons.cloud_upload_outlined,
                        title: 'Upload queue',
                        subtitle: 'See each scan and sync now',
                        onTap: () {
                          final monitor = ConnectionScope.maybeOf(context);
                          Navigator.of(context).push(MaterialPageRoute<void>(
                            builder: (_) {
                              final page = UploadQueuePage(
                                  database: widget.database,
                                  onSyncNow: widget.onSync);
                              return monitor == null
                                  ? page
                                  : ConnectionScope(
                                      monitor: monitor, child: page);
                            },
                          ));
                        },
                      ),
                    ]),
                  ),
                  _ExpandableRow(
                    icon: Icons.storage_rounded,
                    title: 'Offline data',
                    subtitle: 'Attendance and timetable available offline',
                    open: _open == _Detail.offline,
                    onToggle: () => _toggle(_Detail.offline),
                    detail: Column(children: [
                      SilkFactRow(
                          label: 'Timetable entries',
                          value: _count(summary.timetableEntries)),
                      SilkFactRow(
                          label: 'Attendance rows',
                          value: _count(summary.attendanceRows)),
                      const _DetailNote(
                          'Saved on this phone, so they stay available without internet.'),
                    ]),
                  ),
                ]),
              ),
              const SizedBox(height: ProductSpacing.x5),
              FadeSlideIn(
                index: 3,
                child: SilkGroup(label: 'Support', children: [
                  SilkListRow(
                    icon: Icons.notifications_none_rounded,
                    title: 'Notifications',
                    subtitle: 'Attendance reminders and alerts',
                    onTap: () => _showInfo(
                      context,
                      icon: Icons.notifications_none_rounded,
                      title: 'Notifications',
                      lines: const [
                        'Reminders and alerts appear inside the app when a class is about to start or an attendance record needs your attention.',
                        'Keep notifications allowed in your phone settings so you do not miss a class window.',
                      ],
                    ),
                  ),
                  SilkListRow(
                    icon: Icons.help_outline_rounded,
                    title: 'Help',
                    subtitle: 'Support for attendance issues',
                    onTap: () => _showInfo(
                      context,
                      icon: Icons.help_outline_rounded,
                      title: 'Help',
                      lines: const [
                        'Missed a scan? Records captured offline upload by themselves once you are connected.',
                        'Changed or lost your phone? Open Attendance device and use Transfer device or Relink.',
                        'Anything else: contact your faculty or the ICT help desk with your roll number.',
                      ],
                    ),
                  ),
                  SilkListRow(
                    icon: Icons.info_outline_rounded,
                    title: 'About',
                    subtitle: 'OfflineQR platform',
                    onTap: () => _showInfo(
                      context,
                      icon: Icons.info_outline_rounded,
                      title: 'About OfflineQR',
                      lines: const [
                        'OfflineQR records attendance with signed QR codes, even without internet.',
                        'Your attendance identity is tied to this phone and checked again on the server.',
                      ],
                    ),
                  ),
                ]),
              ),
              const SizedBox(height: ProductSpacing.x5),
              const SilkNotice(
                title: 'Locked to this device',
                message:
                    'Attendance identity is locked to this device. Device changes require verified replacement.',
                mood: SilkMood.calm,
                icon: Icons.lock_outline_rounded,
                liveRegion: false,
              ),
            ],
          ),
        ),
      ),
    );
  }

  static String _count(int? v) => v == null ? '-' : '$v';

  static String _syncSubtitle(ProfileDataSummary s) {
    final review = s.needsReview ?? 0;
    if (review > 0) {
      return review == 1
          ? '1 attendance record needs review'
          : '$review attendance records need review';
    }
    final pending = s.pendingUploads;
    if (pending == null) return 'Saved data and pending changes';
    return pending == 0
        ? 'Everything is up to date'
        : '$pending waiting to upload';
  }

  void _showInfo(
    BuildContext context, {
    required IconData icon,
    required String title,
    required List<String> lines,
  }) {
    showSilkSheet<void>(
      context,
      builder: (context) =>
          SilkInfoSheet(icon: icon, title: title, lines: lines),
    );
  }
}

class _ProfileHero extends StatelessWidget {
  const _ProfileHero({required this.student});

  final StudentProfile? student;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final s = student;
    final initials =
        s == null ? '?' : StudentProfilePage.initialsOf(s.displayName);
    return SatinCard(
      radius: 28,
      glow: ProductColors.brandPrimary,
      semanticLabel: s == null
          ? 'Student profile. Sync your institutional account to view details.'
          : '${s.displayName}, roll number ${s.rollNumber}, section ${s.sectionCode}',
      padding: const EdgeInsets.all(ProductSpacing.x5),
      child: ExcludeSemantics(
        child: Row(
          children: [
            Container(
              width: 64,
              height: 64,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: const LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [
                    SilkPalette.jadeLight,
                    SilkPalette.jade,
                    SilkPalette.jadeDeep
                  ],
                ),
                boxShadow: [
                  BoxShadow(
                      color: ProductColors.brandPrimary.withValues(alpha: 0.26),
                      blurRadius: 22,
                      offset: const Offset(0, 8),
                      spreadRadius: -8),
                ],
              ),
              child: MediaQuery.withClampedTextScaling(
                maxScaleFactor: 1.2,
                child: Text(
                  initials,
                  maxLines: 1,
                  style: const TextStyle(
                    color: ProductColors.onBrand,
                    fontWeight: FontWeight.w700,
                    fontSize: 22,
                    letterSpacing: -0.4,
                  ),
                ),
              ),
            ),
            const SizedBox(width: ProductSpacing.x4),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    s?.displayName ?? 'Student profile',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: t.titleLarge
                        ?.copyWith(fontSize: 20, letterSpacing: -0.4),
                  ),
                  const SizedBox(height: ProductSpacing.x1),
                  Text(
                    s == null
                        ? 'Sync your institutional account to view details.'
                        : '${s.rollNumber} · ${s.sectionCode}',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: t.bodyMedium,
                  ),
                  if (s != null) ...[
                    const SizedBox(height: ProductSpacing.x3),
                    const SilkPill(
                        label: 'Signed in', icon: Icons.verified_rounded),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Settings row that expands its [detail] inline instead of navigating.
class _ExpandableRow extends StatelessWidget {
  const _ExpandableRow({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.open,
    required this.onToggle,
    required this.detail,
    this.mood = SilkMood.calm,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final bool open;
  final VoidCallback onToggle;
  final Widget detail;
  final SilkMood mood;

  @override
  Widget build(BuildContext context) {
    final d = silkMotion(context, const Duration(milliseconds: 220));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SilkListRow(
          icon: icon,
          mood: mood,
          title: title,
          subtitle: subtitle,
          onTap: onToggle,
          expanded: open,
          trailing: AnimatedRotation(
            turns: open ? 0.5 : 0,
            duration: d,
            child: const Icon(Icons.expand_more_rounded,
                color: ProductColors.textMuted),
          ),
        ),
        SilkAnimatedSize(
          child: open
              ? Padding(
                  padding: const EdgeInsets.fromLTRB(ProductSpacing.x3, 0,
                      ProductSpacing.x3, ProductSpacing.x3),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: const Color(0xFFF4F8F5),
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: ProductColors.divider),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                          horizontal: ProductSpacing.x3,
                          vertical: ProductSpacing.x1),
                      child: detail,
                    ),
                  ),
                )
              : const SizedBox(width: double.infinity),
        ),
      ],
    );
  }
}

class _DetailNote extends StatelessWidget {
  const _DetailNote(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: ProductSpacing.x2),
      child: Align(
        alignment: AlignmentDirectional.centerStart,
        child: Text(text,
            style: Theme.of(context)
                .textTheme
                .bodyMedium
                ?.copyWith(color: ProductColors.textMuted, fontSize: 13)),
      ),
    );
  }
}

/// Label on the start, value on the end; values wrap to 3 lines.
class _ValueRow extends StatelessWidget {
  const _ValueRow({required this.label, required this.value, this.trailing});

  final String label;
  final String value;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 44),
      child: Row(
        children: [
          Expanded(
            flex: 2,
            child: Text(label,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: t.bodyMedium),
          ),
          const SizedBox(width: ProductSpacing.x3),
          Expanded(
            flex: 3,
            child: Text(
              value,
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
              textAlign: TextAlign.end,
              style: t.labelLarge?.copyWith(color: ProductColors.textPrimary),
            ),
          ),
          if (trailing != null) trailing!,
        ],
      ),
    );
  }
}

/// Read-only value with a copy button.
class _CopyRow extends StatelessWidget {
  const _CopyRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return _ValueRow(
      label: label,
      value: value,
      trailing: IconButton(
        tooltip: 'Copy $label',
        constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
        color: ProductColors.textSecondary,
        icon: const Icon(Icons.copy_rounded, size: 18),
        onPressed: () async {
          var message = '$label copied';
          try {
            await Clipboard.setData(ClipboardData(text: value));
          } on PlatformException {
            message = 'Could not copy $label';
          } on MissingPluginException {
            message = 'Could not copy $label';
          }
          if (!context.mounted) return;
          final messenger = ScaffoldMessenger.maybeOf(context);
          messenger?.hideCurrentSnackBar();
          messenger?.showSnackBar(SnackBar(content: Text(message)));
        },
      ),
    );
  }
}
