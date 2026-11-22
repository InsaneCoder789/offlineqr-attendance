import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../product_theme.dart';
import 'silk.dart';

/// Pearl Silk additions for the student Today / Attendance / Scan screens.
///
/// * [SilkRing]: conic progress ring with a soft glow, seamless at 100%.
/// * [SilkSegmented]: satin segmented control (sort toggles).
/// * [SilkChoiceChip]: satin filter chip.
/// * [SilkRoundButton]: satin circular icon button (camera chrome).
/// * [SilkSectionLabel]: small uppercase, letter-spaced section heading.
/// * [SilkNote]: tinted inline note with icon, optional title.
/// * [SilkResultBadge]: glowing result disc (check / clock / cross).
/// * [SilkFadeSlide]: 220 ms fade + slide, off with disableAnimations.

const List<FontFeature> silkTabular = [FontFeature.tabularFigures()];

/// Progress ring. [value] is 0..100. At 100 the arc is a full, joint-free
/// circle (drawn as a circle, not an arc, so there is no seam or cap).
class SilkRing extends StatelessWidget {
  const SilkRing({
    super.key,
    required this.value,
    this.size = 124,
    this.stroke = 10,
    this.color,
    this.glow = true,
    this.child,
  });

  final double value;
  final double size;
  final double stroke;
  final Color? color;
  final bool glow;
  final Widget? child;

  @override
  Widget build(BuildContext context) {
    final c = color ?? ProductColors.brandPrimary;
    return ExcludeSemantics(
      child: SizedBox(
        width: size,
        height: size,
        child: DecoratedBox(
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            boxShadow: glow
                ? [
                    BoxShadow(
                        color: c.withValues(alpha: 0.16),
                        blurRadius: size * 0.36,
                        offset: Offset(0, size * 0.06),
                        spreadRadius: -size * 0.08)
                  ]
                : null,
          ),
          child: CustomPaint(
            painter: _SilkRingPainter(
                value: value.isNaN ? 0 : value.clamp(0, 100).toDouble(),
                color: c,
                stroke: stroke),
            child: Center(
              child: Padding(
                padding: EdgeInsets.all(stroke + 4),
                child: FittedBox(fit: BoxFit.scaleDown, child: child),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _SilkRingPainter extends CustomPainter {
  _SilkRingPainter(
      {required this.value, required this.color, required this.stroke});

  final double value;
  final Color color;
  final double stroke;

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final radius = (size.shortestSide - stroke) / 2;
    final rect = Rect.fromCircle(center: center, radius: radius);
    // Inner disc: white satin so the number reads.
    canvas.drawCircle(
      center,
      radius - stroke / 2,
      Paint()
        ..shader = const RadialGradient(
          center: Alignment(-0.3, -0.4),
          colors: [Colors.white, Color(0xFFF4F8F5)],
        ).createShader(rect),
    );
    final track = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..color = SilkPalette.track;
    canvas.drawCircle(center, radius, track);
    if (value <= 0) return;
    final light = Color.lerp(color, Colors.white, 0.28)!;
    final sweepPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..shader = SweepGradient(
        startAngle: 0,
        endAngle: math.pi * 2,
        colors: [color, light, color],
        stops: const [0, 0.5, 1],
        transform: const GradientRotation(-math.pi / 2),
      ).createShader(rect);
    if (value >= 99.95) {
      canvas.drawCircle(center, radius, sweepPaint);
      return;
    }
    sweepPaint.strokeCap = StrokeCap.round;
    canvas.drawArc(
        rect, -math.pi / 2, math.pi * 2 * value / 100, false, sweepPaint);
  }

  @override
  bool shouldRepaint(covariant _SilkRingPainter old) =>
      old.value != value || old.color != color || old.stroke != stroke;
}

/// Satin pill-shaped segmented control.
class SilkSegmented<T> extends StatelessWidget {
  const SilkSegmented({
    super.key,
    required this.options,
    required this.value,
    required this.onChanged,
    this.semanticPrefix = 'Sort',
  });

  final List<(T, String)> options;
  final T value;
  final ValueChanged<T> onChanged;
  final String semanticPrefix;

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.disableAnimationsOf(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(99),
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFFEDF2EE), Color(0xFFF3F7F4)],
        ),
        border: Border.all(color: SilkPalette.hairline.withValues(alpha: 0.8)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(3),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final (v, label) in options)
              Flexible(
                child: Semantics(
                  button: true,
                  selected: v == value,
                  label: '$semanticPrefix $label',
                  excludeSemantics: true,
                  onTap: () => onChanged(v),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(99),
                    onTap: () => onChanged(v),
                    child: AnimatedContainer(
                      duration: reduce
                          ? Duration.zero
                          : const Duration(milliseconds: 200),
                      curve: Curves.easeOutCubic,
                      constraints: const BoxConstraints(minHeight: 36),
                      padding: const EdgeInsets.symmetric(
                          horizontal: ProductSpacing.x3, vertical: 7),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(99),
                        color: v == value ? Colors.white : Colors.transparent,
                        boxShadow: v == value
                            ? const [
                                BoxShadow(
                                    color: Color(0x1A143A28),
                                    blurRadius: 8,
                                    offset: Offset(0, 2)),
                              ]
                            : null,
                      ),
                      child: Text(
                        label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style:
                            Theme.of(context).textTheme.labelMedium?.copyWith(
                                  fontWeight: v == value
                                      ? FontWeight.w700
                                      : FontWeight.w500,
                                  color: v == value
                                      ? ProductColors.brandPrimaryStrong
                                      : ProductColors.textSecondary,
                                ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Satin filter chip.
class SilkChoiceChip extends StatelessWidget {
  const SilkChoiceChip(
      {super.key,
      required this.label,
      required this.selected,
      required this.onTap,
      this.semanticLabel});

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.disableAnimationsOf(context);
    return Semantics(
      button: true,
      selected: selected,
      label: semanticLabel ?? label,
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        borderRadius: BorderRadius.circular(99),
        onTap: onTap,
        child: AnimatedContainer(
          duration: reduce ? Duration.zero : const Duration(milliseconds: 200),
          constraints: const BoxConstraints(minHeight: 40),
          padding: const EdgeInsets.symmetric(
              horizontal: ProductSpacing.x4, vertical: 8),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(99),
            color: selected ? ProductColors.brandPrimarySoft : Colors.white,
            border: Border.all(
              color: selected
                  ? ProductColors.brandPrimary.withValues(alpha: 0.45)
                  : SilkPalette.hairline,
            ),
            boxShadow: selected
                ? null
                : const [
                    BoxShadow(
                        color: Color(0x0D143A28),
                        blurRadius: 6,
                        offset: Offset(0, 2)),
                  ],
          ),
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.labelLarge?.copyWith(
                  fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                  color: selected
                      ? ProductColors.brandPrimaryStrong
                      : ProductColors.textSecondary,
                ),
          ),
        ),
      ),
    );
  }
}

/// 48dp satin circle with an icon. [active] fills it with jade.
class SilkRoundButton extends StatelessWidget {
  const SilkRoundButton({
    super.key,
    required this.icon,
    required this.tooltip,
    required this.onPressed,
    this.active = false,
    this.size = 48,
  });

  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;
  final bool active;
  final double size;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null;
    final onMedia = SilkOnMedia.of(context);
    return Tooltip(
      message: tooltip,
      child: Semantics(
        button: true,
        enabled: enabled,
        onTap: onPressed,
        label: tooltip,
        excludeSemantics: true,
        child: Material(
          type: MaterialType.transparency,
          shape: const CircleBorder(),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: onPressed,
            child: Ink(
              width: size,
              height: size,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: active
                    ? const LinearGradient(colors: [
                        SilkPalette.jadeLight,
                        SilkPalette.jade,
                        SilkPalette.jadeDeep
                      ])
                    : (onMedia
                        ? null
                        : const LinearGradient(
                            begin: Alignment.topLeft,
                            end: Alignment.bottomRight,
                            colors: [Colors.white, Color(0xFFF4F8F5)],
                          )),
                // Over a live camera feed the chrome stays dark-translucent.
                color: active || !onMedia ? null : const Color(0x8C000000),
                border: active
                    ? null
                    : Border.all(
                        color: onMedia
                            ? const Color(0x33FFFFFF)
                            : SilkPalette.hairline),
                boxShadow: active
                    ? [
                        BoxShadow(
                            color: ProductColors.brandPrimary
                                .withValues(alpha: 0.30),
                            blurRadius: 18,
                            offset: const Offset(0, 6),
                            spreadRadius: -6)
                      ]
                    : (onMedia ? null : SilkPalette.floatShadow),
              ),
              child: Icon(
                icon,
                size: size * 0.46,
                color: active
                    ? ProductColors.onBrand
                    : onMedia
                        ? (enabled ? Colors.white : Colors.white54)
                        : (enabled
                            ? ProductColors.textPrimary
                            : ProductColors.textMuted),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Marks a subtree drawn over a live camera feed, so [SilkRoundButton] uses
/// dark-translucent chrome with white icons there.
class SilkOnMedia extends InheritedWidget {
  const SilkOnMedia({super.key, this.enabled = true, required super.child});

  /// False keeps the regular light chrome (e.g. when the feed is replaced by
  /// a pearl error screen).
  final bool enabled;

  static bool of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<SilkOnMedia>()?.enabled ??
      false;

  @override
  bool updateShouldNotify(SilkOnMedia oldWidget) =>
      oldWidget.enabled != enabled;
}

/// "LATER TODAY" style section label.
class SilkSectionLabel extends StatelessWidget {
  const SilkSectionLabel(this.label, {super.key, this.trailing, this.color});

  final String label;
  final String? trailing;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.labelLarge?.copyWith(
          letterSpacing: 0,
          fontWeight: FontWeight.w700,
          color: color ?? ProductColors.textSecondary,
        );
    return Semantics(
      header: true,
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Flexible(
              child: Text(label,
                  maxLines: 2, overflow: TextOverflow.ellipsis, style: style)),
          if (trailing != null) ...[
            const SizedBox(width: ProductSpacing.x2),
            Flexible(
              child: Text(trailing!,
                  textAlign: TextAlign.end,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: style?.copyWith(
                      letterSpacing: 0.3,
                      fontWeight: FontWeight.w500,
                      color: ProductColors.textMuted)),
            ),
          ],
        ],
      ),
    );
  }
}

/// Tinted inline note.
class SilkNote extends StatelessWidget {
  const SilkNote(
      {super.key,
      required this.color,
      required this.icon,
      required this.body,
      this.title});

  final Color color;
  final IconData icon;
  final String? title;
  final String body;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final bg = SilkPalette.tint(color, 0.10);
    final fg = SilkPalette.inkOn(color, background: bg);
    return Semantics(
      container: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(18),
          gradient: LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [bg, SilkPalette.tint(color, 0.04)],
          ),
          border: Border.all(color: color.withValues(alpha: 0.18)),
        ),
        child: Padding(
          padding: const EdgeInsets.all(ProductSpacing.x4),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, size: 20, color: fg),
              const SizedBox(width: ProductSpacing.x3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (title != null) ...[
                      Text(title!,
                          style: text.titleSmall?.copyWith(
                              color: fg, fontWeight: FontWeight.w700)),
                      const SizedBox(height: 2),
                    ],
                    Text(body,
                        style: text.bodyMedium?.copyWith(
                            color: ProductColors.textPrimary, height: 1.45)),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Glowing disc used as the focal point of a scan result.
class SilkResultBadge extends StatelessWidget {
  const SilkResultBadge(
      {super.key, required this.icon, required this.color, this.size = 96});

  final IconData icon;
  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) {
    // Keep the white glyph readable: light stop stays close to the base.
    final light = Color.lerp(color, Colors.white, 0.12)!;
    final deep =
        SilkPalette.inkOn(color, background: Colors.white, minContrast: 5.0);
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: RadialGradient(
              center: const Alignment(-0.3, -0.4),
              radius: 0.9,
              colors: [light, deep]),
          boxShadow: [
            BoxShadow(
                color: color.withValues(alpha: 0.10), spreadRadius: size * 0.1),
            BoxShadow(
                color: color.withValues(alpha: 0.28),
                blurRadius: size * 0.6,
                offset: Offset(0, size * 0.1),
                spreadRadius: -6),
          ],
        ),
        child: Icon(icon, size: size * 0.48, color: ProductColors.onBrand),
      ),
    );
  }
}

/// Fades and slides [child] in once (220 ms). Instant with disableAnimations.
class SilkFadeSlide extends StatelessWidget {
  const SilkFadeSlide(
      {super.key, required this.child, this.delayIndex = 0, this.offset = 12});

  final Widget child;
  final int delayIndex;
  final double offset;

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.disableAnimationsOf(context)) return child;
    final delay = delayIndex.clamp(0, 6) * 30;
    final total = 220 + delay;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: Duration(milliseconds: total),
      curve: Interval(delay / total, 1, curve: Curves.easeOutCubic),
      child: child,
      builder: (context, t, child) => Opacity(
        opacity: t,
        child: Transform.translate(
            offset: Offset(0, (1 - t) * offset), child: child),
      ),
    );
  }
}
