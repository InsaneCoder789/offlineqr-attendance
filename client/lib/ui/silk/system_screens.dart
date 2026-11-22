import 'dart:async';

import 'package:flutter/material.dart';

import '../product_theme.dart';
import 'silk.dart';

/// Pearl Silk system screens: not found, offline, server error, session
/// expired, maintenance, update required, camera permission, unregistered
/// device. Each is a full-screen silk ground with one glowing focal badge,
/// a reassuring headline, one [JadeButton] and one [SilkTextAction].
///
/// Every callback is optional: an action whose callback is null is hidden
/// (except [NotFoundScreen], whose primary action falls back to popping).

/// What kind of problem a failed sync represents.
enum SystemIssue { offline, server, sessionExpired, unknown }

/// Classifies a sync/bootstrap error value without touching networking.
///
/// Socket / client / timeout failures are [SystemIssue.offline]; an HTTP 5xx
/// status in the message is [SystemIssue.server]; 401 is
/// [SystemIssue.sessionExpired]. Returns null for a null error.
SystemIssue? classifySyncError(Object? error) {
  if (error == null) return null;
  if (error is TimeoutException) return SystemIssue.offline;
  final text = error.toString();
  final lower = text.toLowerCase();
  const offlineHints = [
    'socketexception',
    'clientexception',
    'timeoutexception',
    'timed out',
    'failed host lookup',
    'connection refused',
    'connection reset',
    'connection closed',
    'network is unreachable',
    'no address associated',
    'handshakeexception',
    'xmlhttprequest error',
    'failed to fetch',
    'no network',
    'captive portal',
  ];
  if (offlineHints.any(lower.contains)) return SystemIssue.offline;
  final status = RegExp(r'(?:^|\D)([1-5]\d\d)(?:\D|$)')
      .allMatches(text)
      .map((m) => int.parse(m.group(1)!))
      .toList();
  if (status.contains(401)) return SystemIssue.sessionExpired;
  if (status.any((s) => s >= 500 && s <= 599)) return SystemIssue.server;
  return SystemIssue.unknown;
}

// ---------------------------------------------------------------------------
// Shared layout

class _SystemLayout extends StatelessWidget {
  const _SystemLayout({
    required this.mood,
    required this.focal,
    required this.title,
    required this.message,
    this.details,
    this.primaryLabel,
    this.primaryBusy = false,
    this.onPrimary,
    this.secondaryLabel,
    this.onSecondary,
  });

  final SilkMood mood;
  final Widget focal;
  final String title;
  final String message;
  final Widget? details;
  final String? primaryLabel;
  final bool primaryBusy;
  final VoidCallback? onPrimary;
  final String? secondaryLabel;
  final VoidCallback? onSecondary;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final bodyColor = switch (mood) {
      SilkMood.calm => ProductColors.textSecondary,
      // Warm-tinted secondary inks, 6.5:1+ on their pearl grounds.
      SilkMood.warning => const Color(0xFF55503F),
      SilkMood.danger => const Color(0xFF5A4A47),
    };
    return SilkScaffold(
      mood: mood,
      body: SafeArea(
        child: LayoutBuilder(builder: (context, box) {
          final short = box.maxHeight < 560;
          return SingleChildScrollView(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: box.maxHeight),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 480),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                        horizontal: ProductSpacing.x6),
                    child: ConstrainedBox(
                      constraints: BoxConstraints(minHeight: box.maxHeight),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              SizedBox(
                                  height: short
                                      ? ProductSpacing.x6
                                      : box.maxHeight < 720
                                          ? ProductSpacing.x10
                                          : box.maxHeight * 0.14),
                              Center(child: focal),
                              SizedBox(height: short ? ProductSpacing.x5 : 30),
                              Semantics(
                                header: true,
                                child: Text(
                                  title,
                                  textAlign: TextAlign.center,
                                  style: t.headlineMedium?.copyWith(
                                      fontSize: 26,
                                      fontWeight: FontWeight.w700,
                                      letterSpacing: -0.4,
                                      height: 1.18),
                                ),
                              ),
                              const SizedBox(height: 10),
                              Text(
                                message,
                                textAlign: TextAlign.center,
                                style: t.bodyLarge?.copyWith(
                                    fontSize: 15,
                                    height: 1.55,
                                    color: bodyColor),
                              ),
                              if (details != null) ...[
                                const SizedBox(height: 26),
                                details!,
                              ],
                            ],
                          ),
                          Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              const SizedBox(height: ProductSpacing.x6),
                              if (primaryLabel != null &&
                                  (onPrimary != null || primaryBusy))
                                JadeButton(
                                  label: primaryLabel!,
                                  busy: primaryBusy,
                                  onPressed: onPrimary,
                                ),
                              if (secondaryLabel != null &&
                                  onSecondary != null) ...[
                                const SizedBox(height: ProductSpacing.x2),
                                Center(
                                    child: SilkTextAction(
                                        label: secondaryLabel!,
                                        onPressed: onSecondary)),
                              ],
                              const SizedBox(height: ProductSpacing.x5),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );
        }),
      ),
    );
  }
}

double _badgeSize(BuildContext context) {
  final h = MediaQuery.sizeOf(context).height;
  return h < 560
      ? 88
      : h < 720
          ? 100
          : 120;
}

/// Satin card tinted for [mood], used for detail rows on system screens.
class _MoodCard extends StatelessWidget {
  const _MoodCard(
      {required this.mood,
      required this.child,
      this.padding = const EdgeInsets.all(ProductSpacing.x4)});

  final SilkMood mood;
  final Widget child;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final accent = SilkPalette.accentFor(mood);
    final hair = switch (mood) {
      SilkMood.calm => SilkPalette.hairline,
      SilkMood.warning => const Color(0xFFF1E3C6),
      SilkMood.danger => const Color(0xFFF1D7D1),
    };
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(22),
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            Colors.white,
            Colors.white,
            SilkPalette.tint(accent, 0.05),
          ],
          stops: const [0, 0.45, 1],
        ),
        border: Border.all(color: hair),
        boxShadow: const [
          BoxShadow(
              color: Color(0x12143A28),
              blurRadius: 32,
              offset: Offset(0, 14),
              spreadRadius: -12),
          BoxShadow(
              color: Color(0x08143A28), blurRadius: 3, offset: Offset(0, 1)),
        ],
      ),
      child: Padding(padding: padding, child: child),
    );
  }
}

class _DetailRow extends StatelessWidget {
  const _DetailRow(
      {required this.leading,
      required this.title,
      required this.subtitle,
      required this.tint,
      required this.subtitleColor});

  final Widget leading;
  final String title;
  final String subtitle;
  final Color tint;
  final Color subtitleColor;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return MergeSemantics(
      child: Row(
        children: [
          Container(
            width: 36,
            height: 36,
            alignment: Alignment.center,
            decoration: BoxDecoration(
                color: SilkPalette.tint(tint, 0.14),
                borderRadius: BorderRadius.circular(12)),
            child: leading,
          ),
          const SizedBox(width: ProductSpacing.x3),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                    style: t.titleMedium
                        ?.copyWith(fontSize: 15, fontWeight: FontWeight.w600)),
                Text(subtitle,
                    style: t.bodyMedium
                        ?.copyWith(fontSize: 13, color: subtitleColor)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Screens

class NotFoundScreen extends StatelessWidget {
  const NotFoundScreen({super.key, this.onBackToToday, this.onOpenScanner});

  /// Defaults to popping the current route.
  final VoidCallback? onBackToToday;
  final VoidCallback? onOpenScanner;

  @override
  Widget build(BuildContext context) {
    final short = MediaQuery.sizeOf(context).height < 560;
    final bigSize = short ? 88.0 : 132.0;
    final focal = Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        ExcludeSemantics(
          child: ShaderMask(
            blendMode: BlendMode.srcIn,
            shaderCallback: (rect) => const LinearGradient(
              begin: Alignment(-0.2, -1),
              end: Alignment(0.2, 1),
              // Ink to jade: every stop is 4.8:1 or more on the pearl ground.
              colors: [
                ProductColors.textPrimary,
                ProductColors.brandPrimaryStrong,
                ProductColors.brandPrimary,
              ],
              stops: [0.05, 0.5, 1],
            ).createShader(rect),
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                '404',
                maxLines: 1,
                textScaler: TextScaler.noScaling,
                style: TextStyle(
                    fontSize: bigSize,
                    height: 1,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -bigSize * 0.06,
                    color: Colors.white),
              ),
            ),
          ),
        ),
        Transform.translate(
          offset: const Offset(0, -14),
          child: ExcludeSemantics(
            child: Container(
              width: short ? 60 : 76,
              height: short ? 60 : 76,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(short ? 20 : 24),
                gradient: const LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [Colors.white, Color(0xFFEFF7F2)],
                ),
                border: Border.all(color: SilkPalette.hairline),
                boxShadow: SilkPalette.floatShadow,
              ),
              child: Icon(Icons.qr_code_2_rounded,
                  size: short ? 30 : 38,
                  color: ProductColors.brandPrimaryStrong),
            ),
          ),
        ),
      ],
    );
    return Semantics(
      label: 'Page not found',
      child: _SystemLayout(
        mood: SilkMood.calm,
        focal: focal,
        title: 'This page slipped away',
        message:
            'The link may be old, or the screen was moved. Your attendance and saved scans are safe.',
        primaryLabel: 'Back to Today',
        onPrimary: onBackToToday ?? () => Navigator.of(context).maybePop(),
        secondaryLabel: 'Open scanner',
        onSecondary: onOpenScanner,
      ),
    );
  }
}

class _RecoveryIllustration extends StatelessWidget {
  const _RecoveryIllustration(this.asset);

  final String asset;

  @override
  Widget build(BuildContext context) {
    final size = _badgeSize(context);
    return ClipRRect(
      borderRadius: BorderRadius.circular(24),
      child: Image.asset(
        asset,
        width: size,
        height: size,
        fit: BoxFit.cover,
        excludeFromSemantics: true,
      ),
    );
  }
}

class OfflineScreen extends StatelessWidget {
  const OfflineScreen(
      {super.key,
      this.pendingScans = 0,
      this.lastSynced,
      this.onTryAgain,
      this.onScanOffline,
      this.busy = false});

  final int pendingScans;

  /// Human label such as "18 min ago"; null when never synced.
  final String? lastSynced;
  final VoidCallback? onTryAgain;
  final VoidCallback? onScanOffline;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    const sub = Color(0xFF55503F);
    return _SystemLayout(
      mood: SilkMood.warning,
      focal:
          const _RecoveryIllustration('assets/illustrations/offline-sync.webp'),
      title: "You're offline",
      message:
          'Eligible scans can be saved on this phone. OfflineQR retries when the attendance service is reachable.',
      details: _MoodCard(
        mood: SilkMood.warning,
        child: Column(
          children: [
            _DetailRow(
              tint: SilkPalette.amber,
              subtitleColor: sub,
              leading: Text(
                '$pendingScans',
                textScaler: TextScaler.noScaling,
                style: const TextStyle(
                    color: SilkPalette.amberText,
                    fontWeight: FontWeight.w600,
                    fontSize: 14),
              ),
              title: pendingScans == 0
                  ? 'No scans waiting'
                  : pendingScans == 1
                      ? 'Scan waiting to sync'
                      : 'Scans waiting to sync',
              subtitle: 'Safe on this phone',
            ),
            const Padding(
              padding: EdgeInsets.symmetric(vertical: ProductSpacing.x3),
              child: Divider(height: 1, color: Color(0xFFF1E3C6)),
            ),
            _DetailRow(
              tint: ProductColors.brandPrimary,
              subtitleColor: sub,
              leading: const Icon(Icons.schedule_rounded,
                  size: 18, color: ProductColors.brandPrimaryStrong),
              title: lastSynced == null
                  ? 'Not synced yet'
                  : 'Last synced $lastSynced',
              subtitle: lastSynced == null
                  ? 'Connect once to load your timetable'
                  : 'Timetable available offline',
            ),
          ],
        ),
      ),
      primaryLabel: busy ? 'Trying again' : 'Try again',
      primaryBusy: busy,
      onPrimary: onTryAgain,
      secondaryLabel: 'Scan offline',
      onSecondary: onScanOffline,
    );
  }
}

class ServerErrorScreen extends StatefulWidget {
  const ServerErrorScreen(
      {super.key,
      this.retryIn,
      this.reference,
      this.onTryAgain,
      this.onBackToToday});

  /// When set, [onTryAgain] is called automatically after this delay.
  final Duration? retryIn;
  final String? reference;
  final VoidCallback? onTryAgain;
  final VoidCallback? onBackToToday;

  @override
  State<ServerErrorScreen> createState() => _ServerErrorScreenState();
}

class _ServerErrorScreenState extends State<ServerErrorScreen> {
  Timer? _timer;
  int _left = 0;
  bool _reduced = false;
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final reduced = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    if (!_started || reduced != _reduced) {
      _reduced = reduced;
      _started = true;
      _start();
    }
  }

  @override
  void didUpdateWidget(covariant ServerErrorScreen old) {
    super.didUpdateWidget(old);
    if (old.retryIn != widget.retryIn) _start();
  }

  void _start() {
    _timer?.cancel();
    _timer = null;
    final d = widget.retryIn;
    if (d == null || d <= Duration.zero) {
      _left = 0;
      return;
    }
    _left = d.inSeconds.clamp(1, 1 << 30);
    if (_reduced) {
      // Reduced motion: no per-second ticking text, one quiet retry.
      _timer = Timer(d, _fire);
    } else {
      _timer = Timer.periodic(const Duration(seconds: 1), (t) {
        if (!mounted) return;
        if (_left <= 1) {
          t.cancel();
          _fire();
        } else {
          setState(() => _left--);
        }
      });
    }
  }

  void _fire() {
    if (!mounted) return;
    setState(() => _left = 0);
    widget.onTryAgain?.call();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    const sub = Color(0xFF5A4A47);
    final t = Theme.of(context).textTheme;
    final counting = widget.retryIn != null && _left > 0;
    final status = !counting
        ? 'We\'ll keep trying in the background'
        : _reduced
            ? 'Retrying automatically in about $_left seconds'
            : 'Retrying in $_left ${_left == 1 ? 'second' : 'seconds'}';
    return _SystemLayout(
      mood: SilkMood.danger,
      focal: SilkIconBadge(
          icon: Icons.dns_outlined,
          mood: SilkMood.danger,
          size: _badgeSize(context)),
      title: 'The attendance server hit a snag',
      message:
          "It's not you. Nothing was lost, and your scans stay on this phone. We'll retry automatically.",
      details: _MoodCard(
        mood: SilkMood.danger,
        padding: const EdgeInsets.symmetric(
            horizontal: ProductSpacing.x4, vertical: 14),
        child: MergeSemantics(
          child: Row(
            children: [
              ExcludeSemantics(
                child: Container(
                  width: 10,
                  height: 10,
                  decoration: const BoxDecoration(
                    shape: BoxShape.circle,
                    color: SilkPalette.coral,
                    boxShadow: [
                      BoxShadow(
                          color: Color(0x66E2614F),
                          blurRadius: 8,
                          spreadRadius: 1)
                    ],
                  ),
                ),
              ),
              const SizedBox(width: ProductSpacing.x3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Semantics(
                      liveRegion: !_reduced,
                      child: Text(status,
                          style: t.titleMedium?.copyWith(
                              fontSize: 14, fontWeight: FontWeight.w600)),
                    ),
                    if (widget.reference != null)
                      Text('Reference ${widget.reference}',
                          style:
                              t.bodyMedium?.copyWith(fontSize: 12, color: sub)),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
      primaryLabel: 'Try again now',
      onPrimary: widget.onTryAgain == null
          ? null
          : () {
              _timer?.cancel();
              setState(() => _left = 0);
              widget.onTryAgain!();
            },
      secondaryLabel: 'Back to Today',
      onSecondary: widget.onBackToToday,
    );
  }
}

class SessionExpiredScreen extends StatelessWidget {
  const SessionExpiredScreen(
      {super.key, this.pendingScans = 0, this.onSignIn, this.onNotNow});

  final int pendingScans;
  final VoidCallback? onSignIn;
  final VoidCallback? onNotNow;

  @override
  Widget build(BuildContext context) {
    final kept = pendingScans == 0
        ? 'Anything you scanned stays on this phone.'
        : pendingScans == 1
            ? 'Your 1 saved scan stays on this phone and syncs after you sign in.'
            : 'Your $pendingScans saved scans stay on this phone and sync after you sign in.';
    return _SystemLayout(
      mood: SilkMood.calm,
      focal: SilkIconBadge(
          icon: Icons.lock_clock_outlined, size: _badgeSize(context)),
      title: 'Please sign in again',
      message: 'For your security, your session timed out. $kept',
      primaryLabel: 'Sign in again',
      onPrimary: onSignIn,
      secondaryLabel: 'Not now',
      onSecondary: onNotNow,
    );
  }
}

class MaintenanceScreen extends StatelessWidget {
  const MaintenanceScreen(
      {super.key, this.expectedBack, this.onTryAgain, this.onScanOffline});

  /// Human label such as "11:30 AM"; omitted when unknown.
  final String? expectedBack;
  final VoidCallback? onTryAgain;
  final VoidCallback? onScanOffline;

  @override
  Widget build(BuildContext context) {
    return _SystemLayout(
      mood: SilkMood.warning,
      focal: SilkIconBadge(
          icon: Icons.construction_rounded,
          mood: SilkMood.warning,
          size: _badgeSize(context)),
      title: 'Quick tune-up in progress',
      message: expectedBack == null
          ? 'The attendance service is being updated. You can keep scanning; proofs are saved on this phone.'
          : 'The attendance service should be back by $expectedBack. You can keep scanning; proofs are saved on this phone.',
      primaryLabel: 'Try again',
      onPrimary: onTryAgain,
      secondaryLabel: 'Scan offline',
      onSecondary: onScanOffline,
    );
  }
}

class UpdateRequiredScreen extends StatelessWidget {
  const UpdateRequiredScreen({super.key, this.onUpdate, this.onLater});

  final VoidCallback? onUpdate;
  final VoidCallback? onLater;

  @override
  Widget build(BuildContext context) {
    return _SystemLayout(
      mood: SilkMood.calm,
      focal: SilkIconBadge(
          icon: Icons.system_update_rounded, size: _badgeSize(context)),
      title: 'A new version is ready',
      message:
          'Update OfflineQR to keep scanning securely. Your saved scans and timetable carry over.',
      primaryLabel: 'Update now',
      onPrimary: onUpdate,
      secondaryLabel: 'Later',
      onSecondary: onLater,
    );
  }
}

class PermissionNeededScreen extends StatelessWidget {
  const PermissionNeededScreen(
      {super.key, this.onTryAgain, this.onOpenSettings});

  final VoidCallback? onTryAgain;
  final VoidCallback? onOpenSettings;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    Widget step(int n, String text) => MergeSemantics(
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 26,
                  height: 26,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                      color: ProductColors.brandPrimarySoft,
                      borderRadius: BorderRadius.circular(9)),
                  child: Text('$n',
                      textScaler: TextScaler.noScaling,
                      style: const TextStyle(
                          color: ProductColors.brandPrimaryStrong,
                          fontWeight: FontWeight.w700,
                          fontSize: 13)),
                ),
                const SizedBox(width: ProductSpacing.x3),
                Expanded(
                    child: Text(text,
                        style: t.bodyMedium
                            ?.copyWith(color: ProductColors.textPrimary))),
              ],
            ),
          ),
        );
    return _SystemLayout(
      mood: SilkMood.calm,
      focal: const _RecoveryIllustration(
          'assets/illustrations/camera-permission.webp'),
      title: 'Camera access needed',
      message:
          'The camera reads the class QR code. Nothing is recorded or uploaded.',
      details: _MoodCard(
        mood: SilkMood.calm,
        child: Column(
          children: [
            step(1, 'Open your phone Settings'),
            step(2, 'Find OfflineQR, then Camera'),
            step(3, 'Allow access and come back here'),
          ],
        ),
      ),
      primaryLabel: 'Try again',
      onPrimary: onTryAgain,
      secondaryLabel: 'Open settings',
      onSecondary: onOpenSettings,
    );
  }
}

class DeviceNotRegisteredScreen extends StatelessWidget {
  const DeviceNotRegisteredScreen(
      {super.key, this.onRegister, this.onLearnMore});

  final VoidCallback? onRegister;
  final VoidCallback? onLearnMore;

  @override
  Widget build(BuildContext context) {
    return _SystemLayout(
      mood: SilkMood.calm,
      focal: SilkIconBadge(
          icon: Icons.phonelink_lock_rounded, size: _badgeSize(context)),
      title: 'Register this phone',
      message:
          'Attendance proofs are signed by a key that lives only on your registered phone. Register it once to start scanning.',
      primaryLabel: 'Register this phone',
      onPrimary: onRegister,
      secondaryLabel: 'How it works',
      onSecondary: onLearnMore,
    );
  }
}

// ---------------------------------------------------------------------------
// Inline banners

class _SilkBanner extends StatelessWidget {
  const _SilkBanner(
      {required this.mood,
      required this.icon,
      required this.title,
      this.message,
      this.actionLabel,
      this.onAction,
      this.busy = false});

  final SilkMood mood;
  final IconData icon;
  final String title;
  final String? message;
  final String? actionLabel;
  final VoidCallback? onAction;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final accent = SilkPalette.accentFor(mood);
    final fg =
        mood == SilkMood.danger ? SilkPalette.coralText : SilkPalette.amberText;
    return Semantics(
      container: true,
      liveRegion: true,
      child: _MoodCard(
        mood: mood,
        padding: const EdgeInsetsDirectional.fromSTEB(ProductSpacing.x3,
            ProductSpacing.x1, ProductSpacing.x1, ProductSpacing.x1),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Row(
            children: [
              ExcludeSemantics(
                child: Container(
                  width: 8,
                  height: 8,
                  decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: accent,
                      boxShadow: [
                        BoxShadow(
                            color: accent.withValues(alpha: 0.4),
                            blurRadius: 8,
                            spreadRadius: 1)
                      ]),
                ),
              ),
              const SizedBox(width: ProductSpacing.x3),
              Icon(icon, size: 18, color: fg),
              const SizedBox(width: ProductSpacing.x2),
              Expanded(
                child: Padding(
                  padding:
                      const EdgeInsets.symmetric(vertical: ProductSpacing.x2),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title,
                          style: t.titleMedium?.copyWith(
                              fontSize: 14, fontWeight: FontWeight.w600)),
                      if (message != null)
                        Text(message!,
                            style: t.bodyMedium?.copyWith(fontSize: 12.5)),
                    ],
                  ),
                ),
              ),
              if (actionLabel != null && (onAction != null || busy))
                SilkTextAction(
                  label: actionLabel!,
                  onPressed: busy ? null : onAction,
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Non-blocking strip: the last sync failed because there is no network.
class OfflineBanner extends StatelessWidget {
  const OfflineBanner(
      {super.key, this.pendingScans = 0, this.onRetry, this.busy = false});

  final int pendingScans;
  final VoidCallback? onRetry;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    return _SilkBanner(
      mood: SilkMood.warning,
      icon: Icons.wifi_off_rounded,
      title: "You're offline",
      message: pendingScans == 0
          ? 'Showing what is saved on this phone'
          : pendingScans == 1
              ? '1 scan saved, sends when you reconnect'
              : '$pendingScans scans saved, send when you reconnect',
      actionLabel: 'Retry',
      busy: busy,
      onAction: onRetry,
    );
  }
}

/// Non-blocking strip: the server returned an error on the last sync.
class ServerErrorBanner extends StatelessWidget {
  const ServerErrorBanner(
      {super.key, this.reference, this.onRetry, this.busy = false});

  final String? reference;
  final VoidCallback? onRetry;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    return _SilkBanner(
      mood: SilkMood.danger,
      icon: Icons.dns_outlined,
      title: 'Server hit a snag',
      message: reference == null
          ? 'Your scans are safe. Retrying soon.'
          : 'Your scans are safe. Ref $reference',
      actionLabel: 'Retry',
      busy: busy,
      onAction: onRetry,
    );
  }
}
