import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/database/local_database.dart';
import '../../ui/dark_kit_extra_a.dart';
import '../../ui/date_picker_common.dart';
import '../../ui/date_picker_strip.dart';
import '../../ui/product_theme.dart';
import '../../ui/responsive.dart';
import '../../ui/silk/network_skeleton.dart';
import '../../ui/silk/silk.dart';
import '../../ui/silk/silk_extra_a.dart';
import '../../ui/state_views.dart';

/// Timetable: date picker, one hero for the live/next class, and an agenda.
/// Everything lives in a scroll view, so no text size or screen height can
/// overflow it. "Today" and countdowns use institution time (IST).
///
/// Database reads are synchronous, so there is no loading skeleton: the first
/// frame already has data. A thrown read shows [StateView.error] with retry.
class StudentTimetablePage extends StatefulWidget {
  const StudentTimetablePage({
    super.key,
    required this.database,
    this.syncError,
    this.refreshToken = 0,
    this.onSync,
    this.onScanRequested,
  });

  final LocalAttendanceDatabase database;

  /// Reloads cached data without replacing the current date selection.
  final int refreshToken;

  /// Last sync failure, if any. Shows an offline strip above the content.
  final String? syncError;

  /// Offered as the action when no timetable has been synced yet.
  final Future<void> Function()? onSync;

  /// Called by the hero's "Scan attendance" button (the shell switches to the
  /// Scan tab). The button is hidden when this is null.
  final VoidCallback? onScanRequested;

  @override
  State<StudentTimetablePage> createState() => _StudentTimetablePageState();
}

class _StudentTimetablePageState extends State<StudentTimetablePage> {
  late DateTime _selected = dayOnly(institutionNow());
  DateTime _now = institutionNow();
  List<List<TimetableItem>> _week = const [];
  String? _firstName;
  Object? _error;
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _load();
    _tick = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() => _now = institutionNow());
    });
  }

  @override
  void didUpdateWidget(StudentTimetablePage old) {
    super.didUpdateWidget(old);
    if (old.database != widget.database ||
        old.refreshToken != widget.refreshToken) {
      _load();
    }
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  void _load() {
    try {
      _week = [
        for (var d = 1; d <= 7; d++) widget.database.getTimetableForDay(d)
      ];
      _error = null;
    } catch (e) {
      _week = const [];
      _error = e;
    }
    try {
      final name =
          widget.database.getCurrentStudent()?.displayName.trim() ?? '';
      _firstName = name.isEmpty ? null : name.split(RegExp(r'\s+')).first;
    } catch (_) {
      _firstName = null;
    }
  }

  int _countOf(DateTime d) => _week.isEmpty ? 0 : _week[d.weekday - 1].length;

  /// First day after [from] (within eight weeks) that has classes.
  DateTime? _nextClassDay(DateTime from) {
    for (var i = 1; i <= 56; i++) {
      final d = addDays(from, i);
      if (_countOf(d) > 0) return d;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final now = _now;
    final today = dayOnly(now);
    final sel = _selected;
    final isToday = sameDay(sel, today);
    final isPast = sel.isBefore(today);
    final failed = _error != null;
    final hasAny = _week.any((d) => d.isNotEmpty);
    final items = failed ? const <TimetableItem>[] : _week[sel.weekday - 1];
    final phases = [for (final i in items) _phaseOf(i, now, isToday, isPast)];
    final liveIndex = phases.indexOf(_Phase.now);
    final nextIndex = phases.indexOf(_Phase.upcoming);
    final heroIndex = isToday ? (liveIndex >= 0 ? liveIndex : nextIndex) : -1;
    final allDone =
        isToday && items.isNotEmpty && phases.every((p) => p == _Phase.done);
    final jumpTo = items.isEmpty || allDone ? _nextClassDay(sel) : null;

    // Today: the hero is lifted out; upcoming rows are "Later today" and
    // finished ones are "Earlier". Other days: one schedule list.
    final later = <int>[];
    final earlier = <int>[];
    for (var i = 0; i < items.length; i++) {
      if (i == heroIndex) continue;
      (isToday && phases[i] == _Phase.done ? earlier : later).add(i);
    }

    Widget row(int i) => NetworkSkeleton(
        radius: 18,
        child: RepaintBoundary(
          child: Reveal(
            index: i,
            child: _AgendaRow(
              item: items[i],
              phase: phases[i],
              isNext: isToday && i == nextIndex && liveIndex >= 0,
              clash: _clashes(items, i),
            ),
          ),
        ));

    return SilkScaffold(
      intensity: 0.85,
      body: SafeArea(
        child: ConnectionBoundary(
          updatedAt: widget.database.lastSuccessfulSyncAt(),
          child: AdaptivePage(
            children: [
              _Header(date: sel, now: now, firstName: _firstName),
              FreshnessLabel(updatedAt: widget.database.lastSuccessfulSyncAt()),
              const SizedBox(height: ProductSpacing.x4),
              if (widget.syncError != null && !failed) ...[
                const StatusStrip(
                    message:
                        'Can\'t sync right now. Showing your saved timetable.'),
                const SizedBox(height: ProductSpacing.x3),
              ],
              if (failed)
                StateView.error(
                  title: 'Couldn\'t load your timetable',
                  message:
                      'Please try again. Your saved data is safe on this phone.',
                  onAction: () => setState(_load),
                )
              else ...[
                DatePickerStrip(
                  selected: sel,
                  today: today,
                  classCountOf: _countOf,
                  onSelected: (d) => setState(() => _selected = dayOnly(d)),
                ),
                const SizedBox(height: ProductSpacing.x4),
                if (!hasAny)
                  StateView.empty(
                    icon: Icons.cloud_download_outlined,
                    title: 'No timetable yet',
                    message:
                        'Sync to download your timetable. Once synced it works offline.',
                    actionLabel: widget.onSync != null ? 'Sync now' : null,
                    onAction:
                        widget.onSync == null ? null : () => widget.onSync!(),
                  )
                else if (items.isEmpty)
                  StateView.empty(
                    icon: Icons.event_available_outlined,
                    title: 'No classes this day',
                    message: jumpTo == null
                        ? 'Nothing is scheduled. Your synced timetable stays available offline.'
                        : 'Nothing is scheduled. Enjoy the free time.',
                    actionLabel:
                        jumpTo == null ? null : 'Jump to ${_shortDate(jumpTo)}',
                    onAction: jumpTo == null
                        ? null
                        : () => setState(() => _selected = jumpTo),
                  )
                else ...[
                  if (heroIndex >= 0) ...[
                    SilkFadeSlide(
                      key: ValueKey(
                          'hero-${items[heroIndex].courseCode}-${items[heroIndex].startTime}'),
                      child: _Hero(
                        item: items[heroIndex],
                        live: phases[heroIndex] == _Phase.now,
                        now: now,
                        onScan: widget.onScanRequested,
                      ),
                    ),
                    const SizedBox(height: ProductSpacing.x6),
                  ] else if (allDone) ...[
                    StateView.empty(
                      icon: Icons.check_circle_outline_rounded,
                      title: 'Classes are over',
                      message:
                          'Today\'s classes are complete. Attendance stays available offline.',
                      compact: true,
                      actionLabel: jumpTo == null
                          ? null
                          : 'Jump to ${_shortDate(jumpTo)}',
                      onAction: jumpTo == null
                          ? null
                          : () => setState(() => _selected = jumpTo),
                    ),
                    const SizedBox(height: ProductSpacing.x6),
                  ],
                  if (!isToday) ...[
                    SilkSectionLabel('Schedule',
                        trailing: classCountLabel(items.length)),
                    const SizedBox(height: ProductSpacing.x3),
                    for (final i in later) row(i),
                  ] else ...[
                    if (later.isNotEmpty) ...[
                      SilkSectionLabel('Later today',
                          trailing: classCountLabel(later.length)),
                      const SizedBox(height: ProductSpacing.x3),
                      for (final i in later) row(i),
                    ],
                    if (earlier.isNotEmpty) ...[
                      if (later.isNotEmpty)
                        const SizedBox(height: ProductSpacing.x3),
                      SilkSectionLabel('Earlier',
                          trailing: classCountLabel(earlier.length)),
                      const SizedBox(height: ProductSpacing.x3),
                      for (final i in earlier) row(i),
                    ],
                  ],
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }

  static String _shortDate(DateTime d) =>
      '${kWeekdayNames[d.weekday - 1]} ${d.day}';

  static bool _clashes(List<TimetableItem> items, int i) {
    final a = items[i];
    final aStart = _minutes(a.startTime);
    final aEnd = _minutes(a.endTime);
    for (var j = 0; j < items.length; j++) {
      if (j == i) continue;
      if (aStart < _minutes(items[j].endTime) &&
          _minutes(items[j].startTime) < aEnd) {
        return true;
      }
    }
    return false;
  }

  static _Phase _phaseOf(
      TimetableItem item, DateTime now, bool isToday, bool isPast) {
    if (isPast) return _Phase.done;
    if (!isToday) return _Phase.upcoming;
    final current = now.hour * 60 + now.minute;
    final start = _minutes(item.startTime);
    final end = _minutes(item.endTime);
    if (current >= start && current <= end) return _Phase.now;
    return current < start ? _Phase.upcoming : _Phase.done;
  }
}

enum _Phase { done, now, upcoming }

int _minutes(String value) {
  final p = value.split(':');
  return int.parse(p[0]) * 60 + int.parse(p[1]);
}

String _hhmm(String v) => v.length >= 5 ? v.substring(0, 5) : v;

String _greeting(DateTime now) {
  final h = now.hour;
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 17) return 'Good afternoon';
  return 'Good evening';
}

String _duration(int minutes) {
  final m = minutes < 0 ? 0 : minutes;
  if (m < 60) return '$m min';
  final rest = m % 60;
  return rest == 0 ? '${m ~/ 60} h' : '${m ~/ 60} h $rest min';
}

class _Header extends StatelessWidget {
  const _Header(
      {required this.date, required this.now, required this.firstName});

  final DateTime date;
  final DateTime now;
  final String? firstName;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final greeting =
        firstName == null ? _greeting(now) : '${_greeting(now)}, $firstName';
    return Padding(
      padding: const EdgeInsets.only(top: ProductSpacing.x3),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${kWeekdayNames[date.weekday - 1]}, ${date.day} ${kMonthNames[date.month - 1]}',
            style:
                text.bodyMedium?.copyWith(color: ProductColors.textSecondary),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          const SizedBox(height: 4),
          Semantics(
            header: true,
            child: Text(
              greeting,
              style: text.headlineMedium?.copyWith(
                fontSize: 30,
                fontWeight: FontWeight.w600,
                letterSpacing: -0.6,
                height: 1.15,
              ),
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
    );
  }
}

/// NOW · ENDS IN / NEXT · STARTS IN hero with a huge tabular countdown.
class _Hero extends StatelessWidget {
  const _Hero(
      {required this.item,
      required this.live,
      required this.now,
      required this.onScan});

  final TimetableItem item;
  final bool live;
  final DateTime now;
  final VoidCallback? onScan;

  @override
  Widget build(BuildContext context) {
    final current = now.hour * 60 + now.minute;
    final raw = live
        ? _minutes(item.endTime) - current
        : _minutes(item.startTime) - current;
    final m = raw < 0 ? 0 : raw;
    final text = Theme.of(context).textTheme;
    final big =
        m < 60 ? '$m' : '${m ~/ 60}:${(m % 60).toString().padLeft(2, '0')}';
    final unit = m < 60 ? 'min' : 'h';
    final spoken = live
        ? 'Now, ends in ${_duration(m)}'
        : 'Next, starts in ${_duration(m)}';
    return SatinCard(
      radius: 28,
      glow: ProductColors.brandPrimary,
      padding: const EdgeInsets.all(ProductSpacing.x5),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            label: '$spoken. ${item.courseName}',
            excludeSemantics: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    if (live) ...[
                      Container(
                        width: 8,
                        height: 8,
                        decoration: const BoxDecoration(
                          shape: BoxShape.circle,
                          color: ProductColors.brandPrimary,
                        ),
                      ),
                      const SizedBox(width: ProductSpacing.x2),
                    ],
                    Flexible(
                      child: Text(
                        live ? 'Class ends in' : 'Next class starts in',
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: text.labelMedium?.copyWith(
                          color: ProductColors.brandPrimaryStrong,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 0,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.baseline,
                  textBaseline: TextBaseline.alphabetic,
                  children: [
                    Flexible(
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: AlignmentDirectional.centerStart,
                        child: Text(
                          big,
                          maxLines: 1,
                          style: text.displayLarge?.copyWith(
                            fontSize: 56,
                            height: 1.05,
                            fontWeight: FontWeight.w600,
                            letterSpacing: -1.6,
                            color: ProductColors.textPrimary,
                            fontFeatures: silkTabular,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(unit,
                        style: text.bodyLarge
                            ?.copyWith(color: ProductColors.textSecondary)),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  item.courseName,
                  maxLines: 3,
                  overflow: TextOverflow.ellipsis,
                  style: text.titleLarge?.copyWith(
                      fontSize: 20, fontWeight: FontWeight.w600, height: 1.25),
                ),
                const SizedBox(height: 6),
                Text(
                  '${_hhmm(item.startTime)} – ${_hhmm(item.endTime)}\nRoom ${item.room}, section ${item.sectionCode}',
                  maxLines: 3,
                  overflow: TextOverflow.ellipsis,
                  style: text.bodyMedium?.copyWith(
                      color: ProductColors.textSecondary,
                      fontFeatures: silkTabular),
                ),
              ],
            ),
          ),
          if (live && onScan != null) ...[
            const SizedBox(height: ProductSpacing.x4),
            JadeButton(
                label: 'Scan attendance',
                icon: Icons.qr_code_scanner_rounded,
                onPressed: onScan),
          ],
        ],
      ),
    );
  }
}

/// "Later today" row: time column, course colour bar, name and room line.
class _AgendaRow extends StatelessWidget {
  const _AgendaRow(
      {required this.item,
      required this.phase,
      required this.isNext,
      required this.clash});

  final TimetableItem item;
  final _Phase phase;
  final bool isNext;
  final bool clash;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final live = phase == _Phase.now;
    final done = phase == _Phase.done;
    final accent = courseAccent(item.courseCode);
    final length = _minutes(item.endTime) - _minutes(item.startTime);
    final scale = MediaQuery.textScalerOf(context).scale(16) / 16;
    final time = Text(
      _hhmm(item.startTime),
      maxLines: 1,
      style: text.titleMedium?.copyWith(
        fontWeight: FontWeight.w600,
        color: done ? ProductColors.textMuted : ProductColors.textPrimary,
        fontFeatures: silkTabular,
      ),
    );
    final bar = Container(
      width: 4,
      decoration: BoxDecoration(
        color: done ? accent.withValues(alpha: 0.45) : accent,
        borderRadius: BorderRadius.circular(4),
      ),
    );
    final details = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          item.courseName,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: text.titleMedium?.copyWith(
            fontSize: 15,
            fontWeight: FontWeight.w600,
            color:
                done ? ProductColors.textSecondary : ProductColors.textPrimary,
          ),
        ),
        const SizedBox(height: 2),
        Text(
          'Room ${item.room}\n${_duration(length)}',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: text.bodyMedium
              ?.copyWith(fontSize: 13, color: ProductColors.textSecondary),
        ),
        if (live || isNext || done || clash) ...[
          const SizedBox(height: ProductSpacing.x2),
          Wrap(
            spacing: ProductSpacing.x2,
            runSpacing: ProductSpacing.x1,
            children: [
              if (live)
                const SilkPill(label: 'Now', icon: Icons.bolt_rounded)
              else if (isNext)
                const SilkPill(
                    label: 'Next', icon: Icons.schedule_rounded, subtle: true)
              else if (done)
                const SilkPill(
                    label: 'Done', icon: Icons.check_rounded, subtle: true),
              if (clash)
                const SilkPill(
                    label: 'Overlaps',
                    icon: Icons.layers_outlined,
                    color: SilkPalette.amber),
            ],
          ),
        ],
      ],
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Opacity(
        opacity: done ? 0.6 : 1,
        child: SatinCard(
          radius: 20,
          glow: live ? accent : null,
          padding: const EdgeInsets.symmetric(
              horizontal: ProductSpacing.x4, vertical: 14),
          semanticLabel:
              '${_hhmm(item.startTime)} to ${_hhmm(item.endTime)}, ${item.courseName}, room ${item.room}'
              '${live ? ', happening now' : done ? ', done' : ''}${clash ? ', overlaps another class' : ''}',
          child: ExcludeSemantics(
            child: LayoutBuilder(builder: (context, c) {
              // Very narrow or huge text: time sits above the name.
              final stacked = c.maxWidth < 150 * scale;
              if (stacked) {
                return IntrinsicHeight(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      bar,
                      const SizedBox(width: ProductSpacing.x3),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [time, const SizedBox(height: 2), details],
                        ),
                      ),
                    ],
                  ),
                );
              }
              return IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    ConstrainedBox(
                      constraints:
                          BoxConstraints(minWidth: 52 * scale.clamp(1.0, 2.0)),
                      child: Padding(
                          padding: const EdgeInsets.only(top: 1), child: time),
                    ),
                    const SizedBox(width: 14),
                    bar,
                    const SizedBox(width: 14),
                    Expanded(child: details),
                  ],
                ),
              );
            }),
          ),
        ),
      ),
    );
  }
}
