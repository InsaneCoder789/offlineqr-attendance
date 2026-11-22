import 'package:flutter/material.dart';

import '../../core/sync/connection_monitor.dart';
import '../../core/sync/upload_queue.dart' show timeAgo;
import '../product_theme.dart';
import 'silk.dart';

export '../../core/sync/connection_monitor.dart' show ConnectionPhase;

/// Makes the [ConnectionMonitor] available to the student screens.
///
/// Screens read [ConnectionScope.phaseOf]; without a scope the phase is
/// [ConnectionPhase.online], so every screen still works standalone.
class ConnectionScope extends InheritedNotifier<ConnectionMonitor> {
  const ConnectionScope(
      {super.key, required ConnectionMonitor monitor, required super.child})
      : super(notifier: monitor);

  static ConnectionMonitor? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ConnectionScope>()?.notifier;

  static ConnectionPhase phaseOf(BuildContext context) =>
      maybeOf(context)?.phase ?? ConnectionPhase.online;
}

/// Slim "Reconnecting…" strip (SilkNote look, spinner). Fixed 36 px tall so
/// switching to the offline strip never moves the content below it.
class ReconnectingStrip extends StatelessWidget {
  const ReconnectingStrip({super.key});

  @override
  Widget build(BuildContext context) {
    final reduced = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    return _Strip(
      key: const ValueKey('reconnecting-strip'),
      color: ProductColors.info,
      semanticsLabel: 'Reconnecting. Showing data saved on this phone.',
      leading: reduced
          ? const Icon(Icons.sync_rounded, size: 16)
          : const SizedBox(
              width: 14,
              height: 14,
              child: CircularProgressIndicator(strokeWidth: 2)),
      message: 'Reconnecting…',
    );
  }
}

/// Calm offline strip shown once checking has settled.
class OfflineStrip extends StatelessWidget {
  const OfflineStrip({super.key, this.updatedAt});

  final DateTime? updatedAt;

  @override
  Widget build(BuildContext context) {
    final when = updatedAt == null
        ? ''
        : ' · updated ${timeAgo(updatedAt!, DateTime.now())}';
    return _Strip(
      key: const ValueKey('offline-strip'),
      color: SilkPalette.amber,
      semanticsLabel: 'Offline. Showing data saved on this phone$when',
      leading: const Icon(Icons.cloud_off_rounded, size: 16),
      message: 'Offline · saved on this phone$when',
    );
  }
}

class _Strip extends StatelessWidget {
  const _Strip(
      {super.key,
      required this.color,
      required this.leading,
      required this.message,
      required this.semanticsLabel});

  final Color color;
  final Widget leading;
  final String message;
  final String semanticsLabel;

  @override
  Widget build(BuildContext context) {
    final bg = SilkPalette.tint(color, 0.10);
    final fg = SilkPalette.inkOn(color, background: bg);
    return Semantics(
      container: true,
      liveRegion: true,
      label: semanticsLabel,
      child: ExcludeSemantics(
        child: Container(
          height: 36,
          alignment: AlignmentDirectional.centerStart,
          padding: const EdgeInsets.symmetric(horizontal: ProductSpacing.x3),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: color.withValues(alpha: 0.18)),
          ),
          child: IconTheme(
            data: IconThemeData(color: fg),
            child: Row(
              children: [
                leading,
                const SizedBox(width: ProductSpacing.x2),
                Expanded(
                  child: Text(
                    message,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    softWrap: false,
                    textScaler: const TextScaler.linear(1.0),
                    style: Theme.of(context)
                        .textTheme
                        .bodySmall
                        ?.copyWith(color: fg, fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Wraps a screen body: keeps the last saved data visible and puts the slim
/// [ReconnectingStrip] (while checking) or [OfflineStrip] (once settled)
/// above it. Never replaces [child], so nothing blanks out.
class ConnectionBoundary extends StatelessWidget {
  const ConnectionBoundary(
      {super.key, required this.child, this.updatedAt, this.phase});

  final Widget child;

  /// When the saved data was last refreshed (for the offline freshness note).
  final DateTime? updatedAt;

  /// Overrides the scope (tests, previews).
  final ConnectionPhase? phase;

  @override
  Widget build(BuildContext context) {
    final current = phase ?? ConnectionScope.phaseOf(context);
    final strip = switch (current) {
      ConnectionPhase.online => null,
      ConnectionPhase.checking => const ReconnectingStrip(),
      ConnectionPhase.offline => OfflineStrip(updatedAt: updatedAt),
    };
    // The child keeps the same position in the tree in every phase, so its
    // scroll offset and state survive the strip appearing and disappearing.
    return LayoutBuilder(builder: (context, constraints) {
      // In a scroll view (unbounded height) the child cannot be Expanded.
      final bounded = constraints.hasBoundedHeight;
      return Column(
        mainAxisSize: bounded ? MainAxisSize.max : MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (strip == null)
            const SizedBox.shrink()
          else
            Padding(
              padding: const EdgeInsets.fromLTRB(
                  ProductSpacing.x4, ProductSpacing.x1, ProductSpacing.x4, 0),
              child: Center(
                child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 640),
                    child: strip),
              ),
            ),
          if (bounded) Expanded(child: child) else child,
        ],
      );
    });
  }
}

/// Overlays a shimmering placeholder on [child] while it is refreshing. The
/// saved content stays underneath (and readable by screen readers); with
/// disableAnimations the overlay is a static tint.
class NetworkSkeleton extends StatefulWidget {
  const NetworkSkeleton(
      {super.key, required this.child, this.active, this.radius = 20});

  final Widget child;

  /// Null follows the [ConnectionScope] (active while checking).
  final bool? active;
  final double radius;

  @override
  State<NetworkSkeleton> createState() => _NetworkSkeletonState();
}

class _NetworkSkeletonState extends State<NetworkSkeleton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
      vsync: this, duration: const Duration(milliseconds: 1300));

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final active = widget.active ??
        ConnectionScope.phaseOf(context) == ConnectionPhase.checking;
    final reduced = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    if (active && !reduced) {
      if (!_c.isAnimating) _c.repeat();
    } else if (_c.isAnimating) {
      _c.stop();
    }
    if (!active) return widget.child;
    return Stack(
      children: [
        widget.child,
        Positioned.fill(
          child: IgnorePointer(
            child: ExcludeSemantics(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(widget.radius),
                child: reduced
                    ? ColoredBox(
                        key: const ValueKey('network-skeleton-static'),
                        color: Colors.white.withValues(alpha: 0.45))
                    : AnimatedBuilder(
                        animation: _c,
                        builder: (context, _) => DecoratedBox(
                          key: const ValueKey('network-skeleton'),
                          decoration: BoxDecoration(
                            gradient: LinearGradient(
                              begin: Alignment(-1.6 + 3.2 * _c.value, -0.3),
                              end: Alignment(-0.6 + 3.2 * _c.value, 0.3),
                              colors: [
                                Colors.white.withValues(alpha: 0.35),
                                Colors.white.withValues(alpha: 0.75),
                                Colors.white.withValues(alpha: 0.35),
                              ],
                            ),
                          ),
                        ),
                      ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// "Saved on this phone · updated 5 min ago". Shown while not online.
class FreshnessLabel extends StatelessWidget {
  const FreshnessLabel({super.key, this.updatedAt, this.always = false});

  final DateTime? updatedAt;

  /// Show even when online.
  final bool always;

  @override
  Widget build(BuildContext context) {
    if (!always && ConnectionScope.phaseOf(context) == ConnectionPhase.online) {
      return const SizedBox.shrink();
    }
    final text = updatedAt == null
        ? 'Saved on this phone'
        : 'Saved on this phone · updated ${timeAgo(updatedAt!, DateTime.now())}';
    return Padding(
      padding: const EdgeInsets.only(bottom: ProductSpacing.x2),
      child: Text(text,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context)
              .textTheme
              .bodySmall
              ?.copyWith(color: ProductColors.textSecondary)),
    );
  }
}
