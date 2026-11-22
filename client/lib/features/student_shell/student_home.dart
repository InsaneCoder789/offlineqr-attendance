import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/database/local_database.dart';
import '../../core/security/device_crypto.dart';
import '../../core/sync/connection_monitor.dart';
import '../../ui/product_theme.dart';
import '../../ui/responsive.dart';
import '../../ui/silk/network_skeleton.dart';
import '../../ui/silk/silk.dart';
import '../../ui/silk/system_screens.dart';
import '../student_attendance/student_attendance_page.dart';
import '../student_portals/student_portals_page.dart';
import '../student_profile/student_profile_page.dart';
import '../student_scan/student_scan_page.dart';
import '../student_timetable/student_timetable_page.dart';

class StudentHome extends StatefulWidget {
  const StudentHome({
    super.key,
    required this.database,
    required this.keyStore,
    this.onSync,
    this.onAttendanceRecorded,
    this.syncing = false,
    this.syncError,
    this.refreshToken = 0,
    this.initialTab = 0,
    this.syncIssue,
    this.connection,
  });

  final LocalAttendanceDatabase database;
  final DeviceKeyStore keyStore;
  final Future<void> Function()? onSync;
  final Future<bool> Function()? onAttendanceRecorded;
  final bool syncing;
  final String? syncError;
  final int refreshToken;

  /// Starting destination: Timetable (0), Attendance (1), Scan (2), Portals (3).
  final int initialTab;

  /// Classified cause of [syncError]; offline / server failures show a
  /// non-blocking banner under the header.
  final SystemIssue? syncIssue;

  /// Connection state machine; when set, every tab shows the Reconnecting /
  /// Offline strip and skeletons. Null behaves as always online.
  final ConnectionMonitor? connection;

  @override
  State<StudentHome> createState() => _StudentHomeState();
}

const _destinations = <({IconData icon, IconData selected, String label})>[
  (
    icon: Icons.calendar_today_outlined,
    selected: Icons.calendar_today_rounded,
    label: 'Timetable'
  ),
  (
    icon: Icons.fact_check_outlined,
    selected: Icons.fact_check_rounded,
    label: 'Attendance'
  ),
  (
    icon: Icons.qr_code_scanner_rounded,
    selected: Icons.qr_code_scanner_rounded,
    label: 'Scan'
  ),
  (icon: Icons.apps_outlined, selected: Icons.apps_rounded, label: 'Portals'),
];

class _StudentHomeState extends State<StudentHome> {
  late int index;
  late List<Widget> _pages;
  final Set<int> _visited = {};

  @override
  void initState() {
    super.initState();
    final tab = widget.initialTab;
    index = tab >= 0 && tab < _destinations.length ? tab : 0;
    _visited.add(index);
    _pages = _makePages();
  }

  @override
  void didUpdateWidget(covariant StudentHome oldWidget) {
    super.didUpdateWidget(oldWidget);
    _pages = _makePages();
  }

  void _selectTab(int value) {
    if (value == index) return;
    setState(() {
      index = value;
      _visited.add(value);
    });
  }

  List<Widget> _makePages() => [
        StudentTimetablePage(
          refreshToken: widget.refreshToken,
          database: widget.database,
          syncError: widget.syncError,
          onSync: widget.onSync,
          onScanRequested: () => _selectTab(2),
        ),
        StudentAttendancePage(
          refreshToken: widget.refreshToken,
          database: widget.database,
        ),
        StudentScanPage(
          refreshToken: widget.refreshToken,
          database: widget.database,
          keyStore: widget.keyStore,
          onAttendanceRecorded: widget.onAttendanceRecorded,
          onViewAttendance: () => _selectTab(1),
          onSync: widget.onSync,
        ),
        const StudentPortalsPage(),
      ];
  @override
  Widget build(BuildContext context) {
    final body = LayoutBuilder(builder: (context, outer) {
      final wide = outer.maxWidth >= Breakpoints.medium;
      return _buildScaffold(context, wide);
    });
    final monitor = widget.connection;
    return monitor == null
        ? body
        : ConnectionScope(monitor: monitor, child: body);
  }

  String? _initials() {
    try {
      final name = widget.database.getCurrentStudent()?.displayName.trim();
      if (name == null || name.isEmpty) return null;
      final parts = name
          .split(RegExp(r'\s+'))
          .where((p) => p.isNotEmpty && RegExp(r'^[A-Za-z]').hasMatch(p))
          .toList();
      if (parts.isEmpty) return null;
      final letters = parts.length == 1
          ? parts.first.substring(0, 1)
          : '${parts.first.substring(0, 1)}${parts.last.substring(0, 1)}';
      return letters.toUpperCase();
    } catch (_) {
      return null;
    }
  }

  int _pendingScans() {
    try {
      return widget.database
          .pendingProofOutboxEntries(
              limit: 99,
              now: DateTime.now().toUtc().toIso8601String(),
              force: true)
          .length;
    } catch (_) {
      return 0;
    }
  }

  Widget? _issueBanner() {
    final retry =
        widget.onSync == null || widget.syncing ? null : () => widget.onSync!();
    return switch (widget.syncIssue) {
      // With a connection monitor the per-page Reconnecting / Offline strip
      // and the header pill replace this banner.
      SystemIssue.offline when widget.connection != null => null,
      SystemIssue.offline => OfflineBanner(
          pendingScans: _pendingScans(), onRetry: retry, busy: widget.syncing),
      SystemIssue.server =>
        ServerErrorBanner(onRetry: retry, busy: widget.syncing),
      _ => null,
    };
  }

  Widget _buildScaffold(BuildContext context, bool wide) {
    final media = MediaQuery.of(context);
    final compact = media.size.height <= 420;
    final narrow = media.size.width < 400;
    final barHeight = _StudentDock.heightFor(
        compact: compact, safeBottom: media.padding.bottom);
    final stack = IndexedStack(
      index: index,
      sizing: StackFit.expand,
      children: [
        for (var i = 0; i < _pages.length; i++)
          TickerMode(
            enabled: i == index,
            child: _visited.contains(i)
                ? RepaintBoundary(child: _pages[i])
                : const SizedBox.shrink(),
          ),
      ],
    );
    final banner = widget.syncError == null ? null : _issueBanner();
    final initials = _initials();
    final content = Column(
      children: [
        if (banner != null)
          Padding(
            padding: EdgeInsets.fromLTRB(ProductSpacing.x4 + media.padding.left,
                0, ProductSpacing.x4 + media.padding.right, ProductSpacing.x2),
            // Never taller than 40% of the screen; scrolls beyond that.
            child: ConstrainedBox(
              constraints: BoxConstraints(maxHeight: media.size.height * 0.4),
              child: SingleChildScrollView(
                child: CappedTextScale(max: 1.3, child: banner),
              ),
            ),
          ),
        Expanded(
          key: const ValueKey('student-content'),
          child: Row(
            children: [
              if (wide)
                _GlassRail(
                  index: index,
                  onSelected: _selectTab,
                ),
              Expanded(
                key: const ValueKey('student-pages'),
                child: stack,
              ),
            ],
          ),
        ),
      ],
    );
    // Dark status-bar icons over the pearl ground.
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.dark.copyWith(
        statusBarColor: Colors.transparent,
        systemNavigationBarColor: _StudentDock.surface,
        systemNavigationBarIconBrightness: Brightness.dark,
      ),
      child: SilkScaffold(
        extendBody: !wide,
        intensity: 0.8,
        appBar: AppBar(
          backgroundColor: Colors.transparent,
          toolbarHeight: compact ? 60 : 72,
          titleSpacing: narrow ? ProductSpacing.x3 : ProductSpacing.x5,
          title: CappedTextScale(
            max: 1.15,
            child: Row(
              children: [
                _LogoTile(size: narrow ? 36 : 40),
                const SizedBox(width: ProductSpacing.x3),
                // The wordmark shrinks to fit; it is never ellipsized.
                Flexible(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: AlignmentDirectional.centerStart,
                    child: Text(
                      'OfflineQR',
                      maxLines: 1,
                      softWrap: false,
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(
                            fontWeight: FontWeight.w600,
                            letterSpacing: -0.3,
                          ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          actions: [
            if (widget.onSync != null)
              if (narrow)
                _SyncIconPill(
                  syncing: widget.syncing,
                  error: widget.syncError,
                  onSync: widget.onSync!,
                )
              else
                Padding(
                  padding:
                      const EdgeInsetsDirectional.only(end: ProductSpacing.x1),
                  child: CappedTextScale(
                    max: 1.15,
                    child: _SyncPill(
                      syncing: widget.syncing,
                      error: widget.syncError,
                      onSync: widget.onSync!,
                    ),
                  ),
                ),
            Padding(
              padding: EdgeInsetsDirectional.only(
                  end: narrow ? ProductSpacing.x2 : ProductSpacing.x4),
              child: CappedTextScale(
                max: 1.0,
                child: _AvatarButton(
                  initials: initials,
                  onPressed: () {
                    Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) {
                          final page = StudentProfilePage(
                            database: widget.database,
                            onSync: widget.onSync,
                          );
                          final monitor = widget.connection;
                          return monitor == null
                              ? page
                              : ConnectionScope(monitor: monitor, child: page);
                        },
                      ),
                    );
                  },
                ),
              ),
            ),
          ],
        ),
        // Pages reserve the dock height through [ShellInsets]
        // (read by AdaptivePage) instead of by MediaQuery padding.
        body: MediaQuery.removePadding(
          context: context,
          removeBottom: !wide,
          child: ShellInsets(
            bottom: wide ? 0 : barHeight,
            child: SilkGroundProvided(child: content),
          ),
        ),
        bottomNavigationBar: wide
            ? null
            : _StudentDock(
                index: index,
                height: barHeight,
                onSelected: _selectTab,
              ),
      ),
    );
  }
}

/// Jade logo tile from the header (QR glyph on the jade gradient).
class _LogoTile extends StatelessWidget {
  const _LogoTile({required this.size});

  final double size;

  @override
  Widget build(BuildContext context) {
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(size * 0.35),
          gradient: const LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [
              SilkPalette.jadeLight,
              SilkPalette.jade,
              SilkPalette.jadeDeep
            ],
            stops: [0, 0.55, 1],
          ),
          boxShadow: [
            BoxShadow(
                color: ProductColors.brandPrimary.withValues(alpha: 0.28),
                blurRadius: 20,
                offset: const Offset(0, 8),
                spreadRadius: -8),
          ],
        ),
        child: Icon(Icons.qr_code_2_rounded,
            size: size * 0.58, color: ProductColors.onBrand),
      ),
    );
  }
}

class _AvatarButton extends StatelessWidget {
  const _AvatarButton({required this.initials, required this.onPressed});

  final String? initials;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: 'Profile',
      child: Semantics(
        button: true,
        label: 'Profile',
        excludeSemantics: true,
        onTap: onPressed,
        child: InkResponse(
          onTap: onPressed,
          radius: 26,
          child: SizedBox(
            width: 48,
            height: 48,
            child: Center(
              child: Container(
                width: 44,
                height: 44,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: const LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: [Colors.white, Color(0xFFEAF5EE)],
                  ),
                  border: Border.all(color: SilkPalette.hairline),
                  boxShadow: SilkPalette.floatShadow,
                ),
                child: initials == null
                    ? const Icon(Icons.person_rounded,
                        size: 22, color: ProductColors.textPrimary)
                    : Text(
                        initials!,
                        style: const TextStyle(
                            color: ProductColors.textPrimary,
                            fontWeight: FontWeight.w600,
                            fontSize: 15),
                      ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

({Color color, String status, String label}) _syncState(
    bool syncing, String? error,
    [ConnectionPhase phase = ConnectionPhase.online]) {
  if (phase == ConnectionPhase.offline) {
    return (
      color: ProductColors.warning,
      status: 'Offline. Saved scans upload automatically. Tap to retry',
      label: 'Offline',
    );
  }
  if (phase == ConnectionPhase.checking) {
    return (
      color: ProductColors.info,
      status: 'Reconnecting. Showing data saved on this phone',
      label: 'Reconnecting',
    );
  }
  final offline = error != null;
  return (
    color: offline
        ? ProductColors.warning
        : syncing
            ? ProductColors.info
            : ProductColors.success,
    status: offline
        ? 'Sync failed: $error. Tap to retry'
        : syncing
            ? 'Syncing'
            : 'Synced. Tap to sync again',
    label: error ?? (syncing ? 'Syncing' : 'Synced'),
  );
}

class _GlowDot extends StatelessWidget {
  const _GlowDot({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 8,
      height: 8,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: color,
        boxShadow: [BoxShadow(color: color, blurRadius: 10)],
      ),
    );
  }
}

/// "Synced" pill with a glowing status dot; doubles as the sync button.
class _SyncPill extends StatelessWidget {
  const _SyncPill(
      {required this.syncing, required this.error, required this.onSync});

  final bool syncing;
  final String? error;
  final Future<void> Function() onSync;

  @override
  Widget build(BuildContext context) {
    final s = _syncState(syncing, error, ConnectionScope.phaseOf(context));
    final fg =
        SilkPalette.inkOn(s.color, background: SilkPalette.tint(s.color, 0.12));
    return Tooltip(
      message: s.status,
      child: Semantics(
        button: true,
        enabled: !syncing,
        label: s.status,
        excludeSemantics: true,
        onTap: syncing ? null : () => onSync(),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: syncing ? null : () => onSync(),
          child: ConstrainedBox(
            constraints: const BoxConstraints.tightFor(width: 120, height: 48),
            child: Center(
              child: Container(
                width: 120,
                height: 36,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(99),
                  color: SilkPalette.tint(s.color, 0.12),
                  border: Border.all(color: s.color.withValues(alpha: 0.18)),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    _GlowDot(color: s.color),
                    const SizedBox(width: 6),
                    Flexible(
                      child: Text(
                        s.label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            color: fg,
                            fontSize: 13,
                            fontWeight: FontWeight.w500),
                      ),
                    ),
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

/// Dot-only sync status for narrow screens: shows state, doubles as the
/// sync button, and carries the full status as tooltip and semantics.
class _SyncIconPill extends StatelessWidget {
  const _SyncIconPill({
    required this.syncing,
    required this.error,
    required this.onSync,
  });

  final bool syncing;
  final String? error;
  final Future<void> Function() onSync;

  @override
  Widget build(BuildContext context) {
    final s = _syncState(syncing, error, ConnectionScope.phaseOf(context));
    final reduced = MediaQuery.disableAnimationsOf(context);
    return Tooltip(
      message: s.status,
      child: Semantics(
        button: true,
        enabled: !syncing,
        label: s.status,
        excludeSemantics: true,
        onTap: syncing ? null : () => onSync(),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: syncing ? null : () => onSync(),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
            child: Center(
              child: Container(
                width: 40,
                height: 32,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(99),
                  color: SilkPalette.tint(s.color, 0.12),
                  border: Border.all(color: s.color.withValues(alpha: 0.18)),
                ),
                child: syncing && !reduced
                    ? SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(
                            strokeWidth: 2, color: s.color),
                      )
                    : error != null
                        ? Icon(Icons.cloud_off_outlined,
                            size: 16,
                            color: SilkPalette.inkOn(s.color,
                                background: SilkPalette.tint(s.color, 0.12)))
                        : _GlowDot(color: s.color),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Edge-to-edge phone navigation with fixed-size, icon-only controls.
class _StudentDock extends StatelessWidget {
  const _StudentDock({
    required this.index,
    required this.height,
    required this.onSelected,
  });

  static const surface = Color(0xFFF4F8F5);

  final int index;
  final double height;
  final ValueChanged<int> onSelected;

  static double heightFor(
          {required bool compact, required double safeBottom}) =>
      (compact ? 56 : 68) + safeBottom;

  @override
  Widget build(BuildContext context) {
    final safe = MediaQuery.paddingOf(context);
    return RepaintBoundary(
      child: Container(
        height: height,
        padding: EdgeInsets.fromLTRB(
            12 + safe.left, 0, 12 + safe.right, safe.bottom),
        decoration: const BoxDecoration(
          color: surface,
          border: Border(top: BorderSide(color: SilkPalette.hairline)),
        ),
        child: Row(
          children: [
            for (var i = 0; i < _destinations.length; i++)
              Expanded(
                child: _DockItem(
                  destination: _destinations[i],
                  selected: i == index,
                  onTap: () => onSelected(i),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _DockItem extends StatelessWidget {
  const _DockItem({
    required this.destination,
    required this.selected,
    required this.onTap,
  });

  final ({IconData icon, IconData selected, String label}) destination;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    const shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.all(Radius.circular(15)),
    );
    return Semantics(
      key: ValueKey('nav-${destination.label}'),
      button: true,
      selected: selected,
      label: destination.label,
      excludeSemantics: true,
      onTap: onTap,
      child: Tooltip(
        message: destination.label,
        child: Center(
          child: SizedBox(
            width: 58,
            height: 48,
            child: Material(
              color: selected
                  ? ProductColors.brandPrimaryStrong
                  : Colors.transparent,
              shape: shape,
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                customBorder: shape,
                onTap: onTap,
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    Icon(
                      selected ? destination.selected : destination.icon,
                      size: 24,
                      color:
                          selected ? Colors.white : ProductColors.textSecondary,
                    ),
                    if (selected)
                      const Positioned(
                        bottom: 5,
                        child: SizedBox(
                          width: 10,
                          height: 2,
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius:
                                  BorderRadius.all(Radius.circular(2)),
                            ),
                          ),
                        ),
                      ),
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

class _GlassRail extends StatelessWidget {
  const _GlassRail({required this.index, required this.onSelected});

  final int index;
  final ValueChanged<int> onSelected;

  @override
  Widget build(BuildContext context) {
    return CappedTextScale(
      max: 1.15,
      child: LayoutBuilder(
        builder: (context, box) => SingleChildScrollView(
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: box.maxHeight),
            child: IntrinsicHeight(
              child: Container(
                margin: const EdgeInsets.fromLTRB(
                    ProductSpacing.x3, 0, 0, ProductSpacing.x3),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(28),
                  color: Colors.white,
                  border: Border.all(
                      color: SilkPalette.hairline.withValues(alpha: 0.7)),
                  boxShadow: SilkPalette.floatShadow,
                ),
                child: NavigationRail(
                  selectedIndex: index,
                  onDestinationSelected: onSelected,
                  labelType: NavigationRailLabelType.all,
                  backgroundColor: Colors.transparent,
                  indicatorColor: ProductColors.brandPrimarySoft,
                  indicatorShape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(18)),
                  selectedIconTheme:
                      const IconThemeData(color: ProductColors.brandPrimary),
                  unselectedIconTheme:
                      const IconThemeData(color: ProductColors.textMuted),
                  selectedLabelTextStyle: const TextStyle(
                      color: ProductColors.brandPrimary,
                      fontWeight: FontWeight.w800,
                      fontSize: 12),
                  unselectedLabelTextStyle: const TextStyle(
                      color: ProductColors.textMuted,
                      fontWeight: FontWeight.w600,
                      fontSize: 12),
                  destinations: [
                    for (final d in _destinations)
                      NavigationRailDestination(
                        icon: Icon(d.icon),
                        selectedIcon: Icon(d.selected),
                        label: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(d.label, maxLines: 1, softWrap: false),
                        ),
                      ),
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
