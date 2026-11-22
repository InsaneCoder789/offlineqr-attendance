import 'package:flutter/material.dart';

import '../../core/database/local_database.dart';
import '../attendance/attendance_math.dart';
import '../../ui/dark_kit_extra_a.dart';
import '../../ui/product_theme.dart';
import '../../ui/responsive.dart';
import '../../ui/silk/network_skeleton.dart';
import '../../ui/silk/silk.dart';
import '../../ui/silk/silk_extra_a.dart';
import '../../ui/state_views.dart';

const double _threshold = 75.0;

Color _toneFor(double pct) =>
    pct >= _threshold ? ProductColors.present : SilkPalette.coral;

/// Classes in a row needed to get back to 75% (0 when already there).
int _streakNeeded(int present, int total) {
  if (total == 0 || present * 4 >= total * 3) return 0;
  return 3 * total - 4 * present;
}

double _textScale(BuildContext context) =>
    MediaQuery.textScalerOf(context).scale(14) / 14;

/// Attendance overview: compact overall hero, one-line forecast, and the
/// courses (sortable). Scrolls as a whole, so nothing can overflow.
///
/// Every non-happy path is a first-class state: loading skeleton, no student
/// synced, no courses, database error with retry and an optional stale strip.
class StudentAttendancePage extends StatefulWidget {
  const StudentAttendancePage(
      {super.key,
      required this.database,
      this.staleNotice,
      this.refreshToken = 0});

  final int refreshToken;
  final LocalAttendanceDatabase database;

  /// When non-null a slim warning strip is shown above the content, for
  /// example "Offline. Last synced 2 days ago."
  final String? staleNotice;

  @override
  State<StudentAttendancePage> createState() => _StudentAttendancePageState();
}

enum _Sort { lowestFirst, alphabetical }

class _AttendanceData {
  const _AttendanceData(
      {required this.student,
      required this.summaries,
      required this.forecastText});

  final StudentProfile? student;
  final List<CourseSummary> summaries;
  final String forecastText;
}

class _StudentAttendancePageState extends State<StudentAttendancePage> {
  _AttendanceData? _data;
  bool _loading = false;
  Object? _error;
  _Sort _sort = _Sort.lowestFirst;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant StudentAttendancePage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.database != widget.database ||
        oldWidget.refreshToken != widget.refreshToken) {
      _load();
    }
  }

  void _load() {
    try {
      final student = widget.database.getCurrentStudent();
      final summaries = widget.database.getCourseSummaries();
      final present = summaries.fold<int>(0, (s, i) => s + i.present);
      final absent = summaries.fold<int>(0, (s, i) => s + i.absent);
      final total = present + absent;
      final overall = total == 0 ? 0.0 : present / total * 100;
      _data = _AttendanceData(
        student: student,
        summaries: summaries,
        forecastText:
            _forecastText(widget.database.getOverallForecast(), overall, total),
      );
      _error = null;
    } catch (error) {
      _error = error;
    }
    _loading = false;
  }

  Future<void> _retry() async {
    setState(() => _loading = true);
    // One frame of skeleton so the retry is visibly doing something.
    await Future<void>.delayed(const Duration(milliseconds: 250));
    if (!mounted) return;
    setState(_load);
  }

  Future<void> _refresh() async {
    setState(_load);
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final Widget body;
    if (_loading) {
      body = const AdaptivePage(children: [AttendanceLoadingView()]);
    } else if (_error != null || data == null) {
      body = AdaptivePage(children: [
        const SizedBox(height: ProductSpacing.x10),
        StateView.error(
          title: 'Could not read attendance',
          message:
              'Your saved data is safe on this phone. Try again in a moment.',
          onAction: _retry,
        ),
      ]);
    } else if (data.student == null) {
      body = AdaptivePage(children: [
        if (widget.staleNotice != null) ..._stale(),
        const SizedBox(height: ProductSpacing.x10),
        const StateView.empty(
          icon: Icons.cloud_sync_outlined,
          title: 'Attendance data unavailable',
          message:
              'No student is synced to this phone yet. Sign in and sync once to save your attendance history here.',
        ),
      ]);
    } else {
      body = _content(context, data, data.student!);
    }
    return SilkScaffold(
      intensity: 0.85,
      body: SafeArea(
        child: ConnectionBoundary(
            updatedAt: widget.database.lastSuccessfulSyncAt(), child: body),
      ),
    );
  }

  List<Widget> _stale() => [
        const SizedBox(height: ProductSpacing.x4),
        StatusStrip(message: widget.staleNotice!),
      ];

  Widget _content(
      BuildContext context, _AttendanceData data, StudentProfile student) {
    final text = Theme.of(context).textTheme;
    final summaries = [...data.summaries];
    if (_sort == _Sort.lowestFirst) {
      summaries.sort((a, b) {
        final c = a.percentage.compareTo(b.percentage);
        return c != 0 ? c : a.courseCode.compareTo(b.courseCode);
      });
    } else {
      summaries.sort((a, b) =>
          a.courseName.toLowerCase().compareTo(b.courseName.toLowerCase()));
    }
    final present = summaries.fold<int>(0, (s, i) => s + i.present);
    final absent = summaries.fold<int>(0, (s, i) => s + i.absent);
    final total = present + absent;
    final overall = total == 0 ? 0.0 : present / total * 100;

    return AdaptivePage(
      onRefresh: _refresh,
      children: [
        if (widget.staleNotice != null) ..._stale(),
        FreshnessLabel(updatedAt: widget.database.lastSuccessfulSyncAt()),
        _Identity(student: student),
        const SizedBox(height: ProductSpacing.x5),
        _OverallCard(
          percentage: overall,
          present: present,
          total: total,
          forecast: data.forecastText,
          hasData: total > 0,
        ),
        const SizedBox(height: ProductSpacing.x6),
        Wrap(
          spacing: ProductSpacing.x3,
          runSpacing: ProductSpacing.x2,
          crossAxisAlignment: WrapCrossAlignment.center,
          alignment: WrapAlignment.spaceBetween,
          children: [
            Wrap(
              spacing: ProductSpacing.x2,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Semantics(
                  header: true,
                  child: Text('Courses',
                      style: text.titleLarge?.copyWith(
                          fontWeight: FontWeight.w600, letterSpacing: -0.3)),
                ),
                Text('${summaries.length}',
                    style: text.bodyMedium
                        ?.copyWith(color: ProductColors.textMuted)),
              ],
            ),
            if (summaries.length > 1)
              _SortToggle(
                  value: _sort, onChanged: (v) => setState(() => _sort = v)),
          ],
        ),
        const SizedBox(height: ProductSpacing.x3),
        if (summaries.isEmpty)
          const StateView.empty(
            icon: Icons.assignment_outlined,
            title: 'No attendance records yet',
            message:
                'Course attendance appears here once your first sync completes.',
          )
        else
          NetworkSkeleton(child: LayoutBuilder(builder: (context, c) {
            final cols = c.maxWidth >= 560 ? 2 : 1;
            final w = (c.maxWidth - (cols - 1) * 10) / cols;
            return Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [
                for (var i = 0; i < summaries.length; i++)
                  SizedBox(
                    width: w,
                    child: i < 10
                        ? Reveal(
                            index: i, child: _courseCard(context, summaries[i]))
                        : _courseCard(context, summaries[i]),
                  ),
              ],
            );
          })),
      ],
    );
  }

  Widget _courseCard(BuildContext context, CourseSummary summary) {
    return _CourseCard(
      summary: summary,
      onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => SubjectAttendanceDetailPage(
            database: widget.database, courseCode: summary.courseCode),
      )),
    );
  }
}

String _forecastText(AttendanceForecast f, double overall, int total) {
  if (total == 0) {
    return 'Your forecast appears after your first classes are recorded.';
  }
  final needed = f.classesToAttendToReachThreshold;
  if (needed < 0) {
    return 'Attendance is below 75% and cannot be restored by attending alone.';
  }
  if (needed == 0) {
    final misses = f.missesAvailableBeforeBelowThreshold;
    if (misses == 0) {
      return 'You are right on the 75% line. Do not miss the next class.';
    }
    return 'You can miss ${misses == 1 ? '1 class' : '$misses classes'} and stay above 75%.';
  }
  return 'Attend the next $needed ${needed == 1 ? 'class' : 'classes'} in a row to get back to 75%.';
}

/// Loading skeleton shaped like the real attendance screen.
class AttendanceLoadingView extends StatelessWidget {
  const AttendanceLoadingView({super.key});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Loading attendance',
      child: const ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(height: ProductSpacing.x4),
            Row(
              children: [
                SkeletonBox(height: 52, width: 52, radius: 26),
                SizedBox(width: ProductSpacing.x3),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      SkeletonBox(height: 18, width: 160),
                      SizedBox(height: 8),
                      SkeletonBox(height: 12, width: 110),
                    ],
                  ),
                ),
              ],
            ),
            SizedBox(height: ProductSpacing.x4),
            SatinCard(
              radius: 28,
              child: Row(
                children: [
                  SkeletonBox(height: 112, width: 112, radius: 56),
                  SizedBox(width: ProductSpacing.x4),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SkeletonBox(height: 12, width: 90),
                        SizedBox(height: 10),
                        SkeletonBox(height: 20),
                        SizedBox(height: 10),
                        SkeletonBox(height: 24, width: 96, radius: 12),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            SizedBox(height: ProductSpacing.x5),
            SkeletonBox(height: 24, width: 120),
            SizedBox(height: ProductSpacing.x3),
            SkeletonList(rows: 3),
          ],
        ),
      ),
    );
  }
}

class _SortToggle extends StatelessWidget {
  const _SortToggle({required this.value, required this.onChanged});

  final _Sort value;
  final ValueChanged<_Sort> onChanged;

  @override
  Widget build(BuildContext context) {
    return SilkSegmented<_Sort>(
      value: value,
      onChanged: onChanged,
      options: const [
        (_Sort.lowestFirst, 'At risk first'),
        (_Sort.alphabetical, 'A–Z'),
      ],
    );
  }
}

class _Identity extends StatelessWidget {
  const _Identity({required this.student});

  final StudentProfile student;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.only(top: ProductSpacing.x2),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            header: true,
            child: Text('Attendance',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: text.headlineMedium?.copyWith(
                    fontSize: 30,
                    fontWeight: FontWeight.w600,
                    letterSpacing: -0.6,
                    height: 1.15)),
          ),
          const SizedBox(height: 4),
          Text('${student.rollNumber} · Section ${student.sectionCode}',
              style:
                  text.bodyMedium?.copyWith(color: ProductColors.textSecondary),
              maxLines: 2,
              overflow: TextOverflow.ellipsis),
        ],
      ),
    );
  }
}

/// Overall hero: glowing ring with the big %, status pill, "x of y classes"
/// and the forecast sentence. Side by side when there is room.
class _OverallCard extends StatelessWidget {
  const _OverallCard({
    required this.percentage,
    required this.present,
    required this.total,
    required this.forecast,
    required this.hasData,
  });

  final double percentage;
  final int present;
  final int total;
  final String forecast;
  final bool hasData;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final ok = percentage >= _threshold;
    final tone = hasData ? _toneFor(percentage) : ProductColors.textMuted;
    final scale = _textScale(context);
    return Semantics(
      container: true,
      label: hasData
          ? 'Overall attendance ${percentage.toStringAsFixed(0)} percent, '
              '${ok ? 'on track' : 'below 75 percent'}, $present of $total classes. $forecast'
          : 'No classes recorded yet. $forecast',
      excludeSemantics: true,
      child: SatinCard(
        radius: 28,
        glow: hasData ? tone : null,
        padding: const EdgeInsets.all(ProductSpacing.x5),
        child: LayoutBuilder(builder: (context, c) {
          final inner = c.maxWidth;
          final sideBySide = inner >= 260 && scale <= 1.45;
          final ringSize = sideBySide ? (inner >= 380 ? 136.0 : 124.0) : 120.0;
          final ring = SilkRing(
            value: hasData ? percentage : 0,
            size: ringSize,
            stroke: 10,
            color: tone,
            glow: hasData,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(hasData ? '${percentage.toStringAsFixed(0)}%' : '–',
                    style: text.displaySmall?.copyWith(
                        fontSize: 32,
                        fontWeight: FontWeight.w600,
                        letterSpacing: -0.8,
                        height: 1.0,
                        color: ProductColors.textPrimary,
                        fontFeatures: silkTabular)),
                const SizedBox(height: 2),
                Text('overall',
                    style: text.labelMedium?.copyWith(
                        fontSize: 11,
                        fontWeight: FontWeight.w500,
                        color: ProductColors.textSecondary)),
              ],
            ),
          );
          final align =
              sideBySide ? CrossAxisAlignment.start : CrossAxisAlignment.center;
          final ta = sideBySide ? TextAlign.start : TextAlign.center;
          final facts = Column(
            crossAxisAlignment: align,
            mainAxisSize: MainAxisSize.min,
            children: [
              if (hasData)
                SilkPill(
                    label: ok ? 'On track' : 'Below 75%',
                    color: tone,
                    icon: ok
                        ? Icons.check_circle_rounded
                        : Icons.warning_amber_rounded)
              else
                const SilkPill(
                    label: 'No classes yet',
                    subtle: true,
                    icon: Icons.hourglass_empty_rounded),
              const SizedBox(height: 10),
              Text('$present of $total classes',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  textAlign: ta,
                  style: text.titleLarge?.copyWith(
                      fontWeight: FontWeight.w600, fontFeatures: silkTabular)),
              const SizedBox(height: 6),
              Text(forecast,
                  maxLines: 5,
                  overflow: TextOverflow.ellipsis,
                  textAlign: ta,
                  style: text.bodyMedium?.copyWith(
                      fontSize: 13,
                      height: 1.45,
                      color: ProductColors.textSecondary)),
            ],
          );
          if (sideBySide) {
            return Row(
              children: [
                ring,
                const SizedBox(width: 18),
                Expanded(child: facts),
              ],
            );
          }
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Center(child: ring),
              const SizedBox(height: ProductSpacing.x4),
              facts,
            ],
          );
        }),
      ),
    );
  }
}

class _CourseCard extends StatelessWidget {
  const _CourseCard({required this.summary, required this.onTap});

  final CourseSummary summary;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final tone = _toneFor(summary.percentage);
    final low = summary.percentage < _threshold;
    final held = summary.present + summary.absent;
    final needed = _streakNeeded(summary.present, held);
    final codeColor =
        low ? SilkPalette.coralText : ProductColors.brandPrimaryStrong;
    final advice = needed > 0
        ? 'Attend the next ${needed == 1 ? 'class' : '$needed'} in a row'
        : null;
    return Semantics(
      container: true,
      button: true,
      label: '${summary.courseCode} ${summary.courseName}, '
          '${summary.percentage.toStringAsFixed(0)} percent, '
          '${summary.present} present, ${summary.absent} absent'
          '${advice != null ? '. Below 75 percent. $advice' : ''}',
      child: ExcludeSemantics(
        child: SatinCard(
          radius: 22,
          onTap: onTap,
          padding: const EdgeInsets.all(14),
          child: LayoutBuilder(builder: (context, c) {
            final compact = c.maxWidth < 240;
            return Row(
              children: [
                SilkRing(
                  value: summary.percentage,
                  size: compact ? 48 : 54,
                  stroke: 5,
                  color: tone,
                  glow: false,
                  child: Text('${summary.percentage.toStringAsFixed(0)}%',
                      style: text.labelLarge?.copyWith(
                          fontWeight: FontWeight.w600,
                          color: low
                              ? SilkPalette.coralText
                              : ProductColors.textPrimary,
                          fontFeatures: silkTabular)),
                ),
                SizedBox(width: compact ? ProductSpacing.x3 : 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Wrap(
                        spacing: 4,
                        children: [
                          Text(summary.courseCode,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: text.labelMedium?.copyWith(
                                  fontSize: 11,
                                  color: codeColor,
                                  fontWeight: FontWeight.w700,
                                  letterSpacing: 0.6)),
                          if (low)
                            Text('· BELOW 75%',
                                maxLines: 1,
                                style: text.labelMedium?.copyWith(
                                    fontSize: 11,
                                    color: codeColor,
                                    fontWeight: FontWeight.w700,
                                    letterSpacing: 0.6)),
                        ],
                      ),
                      const SizedBox(height: 2),
                      Text(summary.courseName,
                          style: text.titleMedium?.copyWith(
                              fontSize: 15, fontWeight: FontWeight.w600),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis),
                      const SizedBox(height: 2),
                      Text(
                          '${summary.present} present · ${summary.absent} absent',
                          style: text.bodyMedium?.copyWith(fontSize: 13),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis),
                      if (advice != null)
                        Text(advice,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: text.bodyMedium?.copyWith(
                                fontSize: 13,
                                color: SilkPalette.coralText,
                                fontWeight: FontWeight.w600)),
                    ],
                  ),
                ),
                if (!compact)
                  const Padding(
                    padding: EdgeInsetsDirectional.only(start: 4),
                    child: Icon(Icons.chevron_right_rounded,
                        color: ProductColors.textMuted),
                  ),
              ],
            );
          }),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Course detail
// ---------------------------------------------------------------------------

enum _LogFilter { all, present, absent }

/// One flattened row of the month-grouped attendance log.
class _LogItem {
  const _LogItem.header(this.month, this.present, this.absent) : item = null;
  const _LogItem.row(this.item)
      : month = null,
        present = 0,
        absent = 0;

  final String? month;
  final int present;
  final int absent;
  final AttendanceHistoryItem? item;
}

const _monthShort = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
];
const _monthLong = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];
const _weekdayShort = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/// Parses an ISO timestamp and shifts it to institution time (IST).
DateTime? _institutionTime(String value) {
  final p = DateTime.tryParse(value);
  if (p == null) return null;
  return p.isUtc ? p.add(const Duration(hours: 5, minutes: 30)) : p;
}

List<_LogItem> _groupByMonth(List<AttendanceHistoryItem> history) {
  final out = <_LogItem>[];
  final groups = <String, List<AttendanceHistoryItem>>{};
  for (final h in history) {
    final d = _institutionTime(h.scheduledStart);
    final key =
        d == null ? 'Unknown date' : '${_monthLong[d.month - 1]} ${d.year}';
    groups.putIfAbsent(key, () => []).add(h);
  }
  groups.forEach((month, rows) {
    final present = rows.where((r) => r.status == 'PRESENT').length;
    out.add(_LogItem.header(month, present, rows.length - present));
    out.addAll(rows.map(_LogItem.row));
  });
  return out;
}

class SubjectAttendanceDetailPage extends StatefulWidget {
  const SubjectAttendanceDetailPage(
      {super.key, required this.database, required this.courseCode});

  final LocalAttendanceDatabase database;
  final String courseCode;

  @override
  State<SubjectAttendanceDetailPage> createState() =>
      _SubjectAttendanceDetailPageState();
}

class _SubjectAttendanceDetailPageState
    extends State<SubjectAttendanceDetailPage> {
  CourseAttendanceDetail? _detail;
  Object? _error;
  _LogFilter _filter = _LogFilter.all;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant SubjectAttendanceDetailPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.database != widget.database ||
        oldWidget.courseCode != widget.courseCode) {
      _filter = _LogFilter.all;
      _load();
    }
  }

  void _load() {
    try {
      _detail = widget.database.getCourseAttendanceDetail(widget.courseCode);
      _error = null;
    } catch (e) {
      _error = e;
    }
  }

  Widget _stateScaffold(String? title, Widget state) {
    return SilkScaffold(
      intensity: 0.7,
      appBar: AppBar(
          backgroundColor: Colors.transparent,
          title: title == null
              ? null
              : Text(title, maxLines: 1, overflow: TextOverflow.ellipsis)),
      body: SafeArea(
        child: AdaptivePage(
            children: [const SizedBox(height: ProductSpacing.x10), state]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final detail = _detail;
    if (_error != null) {
      return _stateScaffold(
        null,
        StateView.error(
          title: 'Could not read this course',
          message:
              'Your saved data is safe on this phone. Try again in a moment.',
          onAction: () => setState(_load),
        ),
      );
    }
    if (detail == null) {
      return _stateScaffold(
        null,
        StateView.empty(
          icon: Icons.search_off_rounded,
          title: 'Course not found',
          message: 'This course is not saved on this phone.',
          actionLabel: 'Go back',
          onAction: () => Navigator.of(context).maybePop(),
        ),
      );
    }
    final text = Theme.of(context).textTheme;
    final tone = _toneFor(detail.percentage);
    final accent = courseAccent(detail.courseCode);
    final filtered = switch (_filter) {
      _LogFilter.all => detail.history,
      _LogFilter.present =>
        detail.history.where((h) => h.status == 'PRESENT').toList(),
      _LogFilter.absent =>
        detail.history.where((h) => h.status != 'PRESENT').toList(),
    };
    final items = _groupByMonth(filtered);

    return SilkScaffold(
      intensity: 0.7,
      appBar: AppBar(
          backgroundColor: Colors.transparent,
          title: Text(detail.courseCode,
              maxLines: 1, overflow: TextOverflow.ellipsis)),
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
                    const SizedBox(height: ProductSpacing.x3),
                    Text(detail.courseName,
                        maxLines: 4,
                        overflow: TextOverflow.ellipsis,
                        style: text.headlineSmall?.copyWith(
                            fontWeight: FontWeight.w600,
                            letterSpacing: -0.4,
                            height: 1.2)),
                    const SizedBox(height: 6),
                    Row(children: [
                      Container(
                          width: 18,
                          height: 4,
                          decoration: BoxDecoration(
                              color: accent,
                              borderRadius: BorderRadius.circular(4))),
                      const SizedBox(width: ProductSpacing.x2),
                      Flexible(
                        child: Text(detail.courseCode,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: text.labelMedium?.copyWith(
                                letterSpacing: 0.6,
                                color: ProductColors.textSecondary)),
                      ),
                    ]),
                    const SizedBox(height: ProductSpacing.x3),
                    _DetailHero(detail: detail, tone: tone),
                    const SizedBox(height: ProductSpacing.x5),
                    Semantics(
                      header: true,
                      child: Text('Attendance log',
                          style: text.titleLarge?.copyWith(
                              fontWeight: FontWeight.w600,
                              letterSpacing: -0.3)),
                    ),
                    const SizedBox(height: ProductSpacing.x2),
                    if (detail.history.isNotEmpty) ...[
                      _FilterRow(
                          value: _filter,
                          onChanged: (v) => setState(() => _filter = v)),
                      const SizedBox(height: ProductSpacing.x3),
                    ],
                    if (detail.history.isEmpty)
                      const StateView.empty(
                        icon: Icons.history_outlined,
                        title: 'No classes logged',
                        message: 'Sync to load this course\'s history.',
                      )
                    else if (filtered.isEmpty)
                      const StateView.empty(
                        compact: true,
                        icon: Icons.filter_list_off_rounded,
                        title: 'Nothing matches',
                        message: 'No classes match this filter.',
                      ),
                  ]),
                ),
              ),
              if (items.isNotEmpty)
                SliverPadding(
                  padding:
                      EdgeInsets.fromLTRB(side, 0, side, ProductSpacing.x8),
                  sliver: SliverList.builder(
                    itemCount: items.length,
                    itemBuilder: (context, i) {
                      final it = items[i];
                      if (it.item == null) {
                        return _MonthHeader(
                            month: it.month!,
                            present: it.present,
                            absent: it.absent);
                      }
                      return _LogRow(item: it.item!);
                    },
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

class _DetailHero extends StatelessWidget {
  const _DetailHero({required this.detail, required this.tone});

  final CourseAttendanceDetail detail;
  final Color tone;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final scale = _textScale(context);
    final held = detail.present + detail.absent;
    final ok = detail.percentage >= _threshold;
    final needed = _streakNeeded(detail.present, held);
    return SatinCard(
      radius: 28,
      glow: held > 0 ? tone : null,
      padding: const EdgeInsets.all(ProductSpacing.x5),
      child: LayoutBuilder(builder: (context, c) {
        final sideBySide = c.maxWidth >= 300 && scale <= 1.45;
        final ring = SilkRing(
          value: detail.percentage,
          size: sideBySide ? 128 : 116,
          stroke: 10,
          color: tone,
          glow: held > 0,
          child: Text('${detail.percentage.toStringAsFixed(0)}%',
              style: text.displaySmall?.copyWith(
                  fontSize: 32,
                  fontWeight: FontWeight.w600,
                  letterSpacing: -0.8,
                  height: 1.0,
                  color: ProductColors.textPrimary,
                  fontFeatures: silkTabular)),
        );
        final metrics = Wrap(
          alignment: sideBySide ? WrapAlignment.start : WrapAlignment.center,
          runSpacing: ProductSpacing.x3,
          spacing: ProductSpacing.x5,
          children: [
            _Metric(
                label: 'Present',
                value: detail.present,
                color: ProductColors.brandPrimaryStrong,
                icon: Icons.check_rounded),
            _Metric(
                label: 'Absent',
                value: detail.absent,
                color: SilkPalette.coralText,
                icon: Icons.close_rounded),
            _Metric(
                label: 'Held',
                value: held,
                color: ProductColors.textPrimary,
                icon: Icons.event_note_rounded),
          ],
        );
        final status = held == 0
            ? null
            : SilkPill(
                label: ok
                    ? 'On track'
                    : 'Attend the next ${needed == 1 ? 'class' : '$needed'} in a row',
                color: tone,
                icon: ok
                    ? Icons.check_circle_rounded
                    : Icons.warning_amber_rounded);
        final side = Column(
          crossAxisAlignment:
              sideBySide ? CrossAxisAlignment.start : CrossAxisAlignment.center,
          mainAxisSize: MainAxisSize.min,
          children: [
            metrics,
            if (status != null) ...[
              const SizedBox(height: ProductSpacing.x3),
              status,
            ],
          ],
        );
        if (sideBySide) {
          return Row(children: [
            ring,
            const SizedBox(width: ProductSpacing.x5),
            Expanded(child: side)
          ]);
        }
        return Column(
          mainAxisSize: MainAxisSize.min,
          children: [ring, const SizedBox(height: ProductSpacing.x4), side],
        );
      }),
    );
  }
}

class _FilterRow extends StatelessWidget {
  const _FilterRow({required this.value, required this.onChanged});

  final _LogFilter value;
  final ValueChanged<_LogFilter> onChanged;

  @override
  Widget build(BuildContext context) {
    Widget chip(String label, _LogFilter f) => SilkChoiceChip(
          label: label,
          selected: value == f,
          semanticLabel: 'Show $label',
          onTap: () => onChanged(f),
        );
    return Wrap(
      spacing: ProductSpacing.x2,
      runSpacing: ProductSpacing.x2,
      children: [
        chip('All', _LogFilter.all),
        chip('Present', _LogFilter.present),
        chip('Absent', _LogFilter.absent),
      ],
    );
  }
}

class _MonthHeader extends StatelessWidget {
  const _MonthHeader(
      {required this.month, required this.present, required this.absent});

  final String month;
  final int present;
  final int absent;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.only(
          top: ProductSpacing.x4, bottom: ProductSpacing.x2),
      child: Wrap(
        spacing: ProductSpacing.x3,
        runSpacing: 2,
        crossAxisAlignment: WrapCrossAlignment.center,
        alignment: WrapAlignment.spaceBetween,
        children: [
          Text(month.toUpperCase(),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: text.labelMedium?.copyWith(
                  letterSpacing: 1.2,
                  fontWeight: FontWeight.w700,
                  color: ProductColors.textSecondary)),
          Text('$present present · $absent absent',
              style: text.labelMedium?.copyWith(
                  fontWeight: FontWeight.w500,
                  color: ProductColors.textMuted,
                  fontFeatures: silkTabular),
              maxLines: 1,
              overflow: TextOverflow.ellipsis),
        ],
      ),
    );
  }
}

class _Metric extends StatelessWidget {
  const _Metric(
      {required this.label,
      required this.value,
      required this.color,
      required this.icon});

  final String label;
  final int value;
  final Color color;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return ConstrainedBox(
      constraints: const BoxConstraints(minWidth: 56, maxWidth: 120),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text('$value',
                style: text.headlineMedium?.copyWith(
                    color: color,
                    fontWeight: FontWeight.w600,
                    height: 1.0,
                    letterSpacing: -0.6,
                    fontFeatures: silkTabular)),
          ),
          const SizedBox(height: 4),
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 14, color: color),
              const SizedBox(width: 3),
              Flexible(
                  child: Text(label,
                      style: text.labelMedium,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis)),
            ],
          ),
        ],
      ),
    );
  }
}

class _LogRow extends StatelessWidget {
  const _LogRow({required this.item});

  final AttendanceHistoryItem item;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final present = item.status == 'PRESENT';
    final tone = present ? ProductColors.success : SilkPalette.coral;
    return Padding(
      padding: const EdgeInsets.only(bottom: ProductSpacing.x2),
      child: SatinCard(
        radius: 18,
        padding: const EdgeInsets.symmetric(
            horizontal: ProductSpacing.x3, vertical: ProductSpacing.x3),
        child: LayoutBuilder(builder: (context, c) {
          // Pill moves under the text when the row is narrow or text is large.
          final stacked = c.maxWidth < 330 || _textScale(context) > 1.4;
          final pill = SilkPill(
              label: present ? 'Present' : 'Absent',
              color: tone,
              icon: present ? Icons.check_rounded : Icons.close_rounded);
          return Row(
            crossAxisAlignment:
                stacked ? CrossAxisAlignment.start : CrossAxisAlignment.center,
            children: [
              DecoratedBox(
                decoration: BoxDecoration(
                  color: SilkPalette.tint(tone, 0.14),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: SizedBox(
                  width: 40,
                  height: 40,
                  child: Icon(
                      present ? Icons.check_rounded : Icons.close_rounded,
                      color: SilkPalette.inkOn(tone,
                          background: SilkPalette.tint(tone, 0.14)),
                      size: 22),
                ),
              ),
              const SizedBox(width: ProductSpacing.x3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(_date(item.scheduledStart),
                        style: text.titleMedium?.copyWith(
                            fontSize: 15,
                            fontWeight: FontWeight.w600,
                            fontFeatures: silkTabular),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis),
                    Text(_subtitle(item),
                        style: text.bodyMedium?.copyWith(fontSize: 13),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis),
                    if (stacked) ...[
                      const SizedBox(height: ProductSpacing.x1),
                      pill,
                    ],
                  ],
                ),
              ),
              if (!stacked) ...[
                const SizedBox(width: ProductSpacing.x2),
                pill,
              ],
            ],
          );
        }),
      ),
    );
  }

  static String _subtitle(AttendanceHistoryItem item) {
    final method = _method(item.method);
    final d = _institutionTime(item.scheduledStart);
    if (d == null) return method;
    final hh = d.hour.toString().padLeft(2, '0');
    final mm = d.minute.toString().padLeft(2, '0');
    return '$hh:$mm · $method';
  }

  static String _method(String? m) {
    switch (m) {
      case null:
        return 'Recorded by the system';
      case 'SECURE_PROOF':
        return 'Verified QR scan';
      case 'DYNAMIC_QR':
        return 'Verified QR scan';
      case 'FACULTY_ATTESTATION':
        return 'Marked by faculty';
      default:
        return m;
    }
  }

  static String _date(String value) {
    final p = _institutionTime(value);
    if (p == null) return value;
    return '${_weekdayShort[p.weekday - 1]}, ${p.day} ${_monthShort[p.month - 1]} ${p.year}';
  }
}
