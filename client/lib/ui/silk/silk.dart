import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../product_theme.dart';

/// Pearl Silk — the app's visual language.
///
/// * [SilkBackground]: luminous pearl canvas with soft satin folds.
/// * [SatinCard]: surface with a faint sheen, hairline highlight and shadow.
/// * [JadeButton]: the single primary action per screen.
/// * [SilkPill], [SilkIconBadge]: small labels and icon chips.
///
/// Mood tints the silk: [SilkMood.calm] (jade), [SilkMood.warning] (amber,
/// offline), [SilkMood.danger] (coral, server problems).

enum SilkMood { calm, warning, danger }

class SilkPalette {
  const SilkPalette._();

  // Jade button gradient. A white label passes 4.5:1 on every stop
  // (jadeLight 5.1:1, jade 5.2:1, jadeDeep 6.6:1).
  static const jadeLight = Color(0xFF0C7F45);
  static const jade = Color(0xFF0B7D44);
  static const jadeDeep = Color(0xFF0A6B3A);

  /// Pearl highlight used for satin sheen.
  static const pearl = Color(0xFFFFFFFF);
  static const amber = Color(0xFFE5A23A);
  static const amberText = Color(0xFF8A5600);
  static const coral = Color(0xFFE2614F);
  static const coralText = Color(0xFFA6311F);

  /// Hairline border for white satin surfaces on the pearl ground.
  static const hairline = Color(0xFFDDE8E1);

  /// Neutral pale fill (inactive chips, inputs, skeleton base).
  static const mist = Color(0xFFEEF3EF);

  /// Pale grey ring/progress track.
  static const track = Color(0xFFE3EBE6);

  /// Darkest ink used when deriving readable accent text.
  static const ink = Color(0xFF0E1A14);

  /// Layered soft green-grey shadow for floating white surfaces.
  static const floatShadow = [
    BoxShadow(
        color: Color(0x15143A28),
        blurRadius: 12,
        offset: Offset(0, 4),
        spreadRadius: -5),
  ];

  /// Soft tint fill for [c] used behind pills and icon chips.
  static Color tint(Color c, [double alpha = 0.12]) =>
      Color.alphaBlend(c.withValues(alpha: alpha), Colors.white);

  /// A readable text/icon colour derived from [c] that reaches at least
  /// [minContrast] against [background] (default: a soft tint of [c]).
  static Color inkOn(Color c, {Color? background, double minContrast = 4.6}) {
    final bg = background ?? tint(c, 0.16);
    final lb = bg.computeLuminance();
    double ratio(Color f) {
      final lf = f.computeLuminance();
      final hi = math.max(lf, lb), lo = math.min(lf, lb);
      return (hi + 0.05) / (lo + 0.05);
    }

    var out = c.withValues(alpha: 1);
    var t = 0.0;
    while (ratio(out) < minContrast && t < 1) {
      t += 0.05;
      out = Color.lerp(c.withValues(alpha: 1), ink, t)!;
    }
    return out;
  }

  /// White when it reads on [fill] at 4.5:1, otherwise [ink].
  static Color labelOn(Color fill) {
    final l = fill.computeLuminance();
    return (1.05 / (l + 0.05)) >= 4.5 ? Colors.white : ink;
  }

  static Color accentFor(SilkMood mood) => switch (mood) {
        SilkMood.calm => const Color(0xFF2FB872),
        SilkMood.warning => amber,
        SilkMood.danger => coral,
      };

  /// Readable accent for text and icons on the light ground.
  static Color inkFor(SilkMood mood) => switch (mood) {
        SilkMood.calm => ProductColors.brandPrimaryStrong,
        SilkMood.warning => amberText,
        SilkMood.danger => coralText,
      };

  static List<Color> groundFor(SilkMood mood) => switch (mood) {
        SilkMood.calm => const [
            Color(0xFFFCFDFB),
            Color(0xFFF3F7F2),
            Color(0xFFE9F0EB)
          ],
        SilkMood.warning => const [
            Color(0xFFFFFCF5),
            Color(0xFFFBF5E9),
            Color(0xFFF3EBDA)
          ],
        SilkMood.danger => const [
            Color(0xFFFFF9F7),
            Color(0xFFFBF0ED),
            Color(0xFFF3E4E0)
          ],
      };
}

/// Full-screen silk ground. Put it behind a Scaffold with a transparent
/// background, or use [SilkScaffold].
class SilkBackground extends StatelessWidget {
  const SilkBackground(
      {super.key, this.mood = SilkMood.calm, this.intensity = 1.0, this.child});

  final SilkMood mood;

  /// 0..1 — how visible the folds are (lower on dense screens).
  final double intensity;
  final Widget? child;

  @override
  Widget build(BuildContext context) {
    final ground = SilkPalette.groundFor(mood);
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: const Alignment(-0.6, -1),
          end: const Alignment(0.6, 1),
          colors: ground,
          stops: const [0, 0.55, 1],
        ),
      ),
      child: Stack(
        fit: StackFit.expand,
        children: [
          IgnorePointer(
            child: RepaintBoundary(
              child: CustomPaint(
                  painter: _SilkFoldsPainter(
                      SilkPalette.accentFor(mood), intensity)),
            ),
          ),
          if (child != null) child!,
        ],
      ),
    );
  }
}

class _SilkFoldsPainter extends CustomPainter {
  _SilkFoldsPainter(this.accent, this.intensity);

  final Color accent;
  final double intensity;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final w = size.width;
    final h = size.height;
    // Soft accent bloom in the top corner.
    final glow = Paint()
      ..shader = RadialGradient(
        colors: [
          accent.withValues(alpha: 0.14 * intensity),
          accent.withValues(alpha: 0)
        ],
      ).createShader(Rect.fromCircle(
          center: Offset(w * 0.2, h * 0.04), radius: math.max(w, h) * 0.6));
    canvas.drawRect(Offset.zero & size, glow);

    // Satin folds: each fold is a soft shadow trough with a pearl crest just
    // above it, which reads as draped silk catching light.
    void band(
        double y, double angle, double thickness, Color center, Color mid) {
      canvas.save();
      canvas.translate(w / 2, y);
      canvas.rotate(angle);
      final rect = Rect.fromCenter(
          center: Offset.zero, width: w * 1.9, height: thickness);
      final paint = Paint()
        ..shader = RadialGradient(
          colors: [center, mid, Colors.transparent],
          stops: const [0, .46, 1],
        ).createShader(Rect.fromCircle(center: Offset.zero, radius: 1));
      canvas.scale(rect.width / 2, rect.height / 2);
      canvas.drawCircle(Offset.zero, 1, paint);
      canvas.restore();
    }

    void fold(double y, double angle, double opacity, double thickness) {
      final trough = const Color(0xFF1E4634)
          .withValues(alpha: 0.075 * opacity * intensity);
      final tint = accent.withValues(alpha: 0.10 * opacity * intensity);
      band(y + thickness * 0.32, angle, thickness * 0.9, tint, trough);
      final crest = Colors.white.withValues(alpha: 0.95 * opacity * intensity);
      band(y, angle, thickness * 0.55, crest,
          crest.withValues(alpha: crest.a * .45));
    }

    fold(h * 0.16, -0.24, 1.0, h * 0.16);
    fold(h * 0.31, -0.07, 0.7, h * 0.12);
    fold(h * 0.62, 0.16, 0.55, h * 0.14);
  }

  @override
  bool shouldRepaint(covariant _SilkFoldsPainter old) =>
      old.accent != accent || old.intensity != intensity;
}

/// Scaffold on a silk ground.
class SilkScaffold extends StatelessWidget {
  const SilkScaffold({
    super.key,
    required this.body,
    this.mood = SilkMood.calm,
    this.appBar,
    this.bottomNavigationBar,
    this.intensity = 1.0,
    this.extendBody = false,
    this.resizeToAvoidBottomInset = true,
  });

  final Widget body;
  final SilkMood mood;
  final PreferredSizeWidget? appBar;
  final Widget? bottomNavigationBar;
  final double intensity;
  final bool extendBody;
  final bool resizeToAvoidBottomInset;

  @override
  Widget build(BuildContext context) {
    final scaffold = Scaffold(
      backgroundColor: Colors.transparent,
      appBar: appBar,
      extendBody: extendBody,
      resizeToAvoidBottomInset: resizeToAvoidBottomInset,
      bottomNavigationBar: bottomNavigationBar,
      body: body,
    );
    // Inside the shell the silk ground is already painted behind the tab
    // body; painting a second one would misalign the folds. Pushed routes
    // sit outside that subtree and keep their own ground.
    if (mood == SilkMood.calm && SilkGroundProvided.isProvided(context)) {
      // The shell's header already sits below the status bar, so a tab page
      // must not add the status-bar inset a second time.
      return MediaQuery.removePadding(
          context: context, removeTop: true, child: scaffold);
    }
    return SilkBackground(mood: mood, intensity: intensity, child: scaffold);
  }
}

/// Satin surface card.
class SatinCard extends StatelessWidget {
  const SatinCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(ProductSpacing.x5),
    this.radius = 24,
    this.onTap,
    this.glow,
    this.semanticLabel,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final double radius;
  final VoidCallback? onTap;

  /// Optional accent glow in the top-left corner (hero cards).
  final Color? glow;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final shape = BorderRadius.circular(radius);
    final decoration = BoxDecoration(
      borderRadius: shape,
      gradient: const LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [
          Colors.white,
          Color(0xFFFCFDFC),
          Color(0xFFF5F9F6),
        ],
        stops: [0, 0.45, 1],
      ),
      border: Border.all(color: SilkPalette.hairline.withValues(alpha: 0.7)),
    );
    final body = Stack(
      children: [
        if (glow != null)
          Positioned.fill(
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  borderRadius: shape,
                  gradient: RadialGradient(
                    center: Alignment.topLeft,
                    radius: 1.2,
                    colors: [
                      glow!.withValues(alpha: 0.10),
                      glow!.withValues(alpha: 0)
                    ],
                  ),
                ),
              ),
            ),
          ),
        // Hairline top highlight.
        Positioned(
          left: radius,
          right: radius,
          top: 0,
          height: 1,
          child: IgnorePointer(
            child: ColoredBox(color: Colors.white.withValues(alpha: 0.9)),
          ),
        ),
        Padding(padding: padding, child: child),
      ],
    );
    Widget content = DecoratedBox(
      decoration: BoxDecoration(
          borderRadius: shape, boxShadow: SilkPalette.floatShadow),
      child: onTap == null
          ? DecoratedBox(decoration: decoration, child: body)
          : Material(
              type: MaterialType.transparency,
              shape: RoundedRectangleBorder(borderRadius: shape),
              clipBehavior: Clip.antiAlias,
              child: Ink(
                decoration: decoration,
                child: InkWell(
                  borderRadius: shape,
                  onTap: onTap,
                  child: body,
                ),
              ),
            ),
    );
    if (semanticLabel != null) {
      content = Semantics(
          label: semanticLabel, button: onTap != null, child: content);
    }
    return content;
  }
}

/// The one primary action on a screen: jade gradient, white label, 56dp.
class JadeButton extends StatelessWidget {
  const JadeButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.busy = false,
    this.expand = true,
  });

  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool busy;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null && !busy;
    final radius = BorderRadius.circular(18);
    final button = Semantics(
      button: true,
      enabled: enabled,
      label: busy ? '$label, in progress' : label,
      excludeSemantics: true,
      onTap: enabled ? onPressed : null,
      child: AnimatedOpacity(
        duration: MediaQuery.disableAnimationsOf(context)
            ? Duration.zero
            : const Duration(milliseconds: 150),
        opacity: enabled || busy ? 1 : 0.45,
        child: DecoratedBox(
          decoration: BoxDecoration(
            borderRadius: radius,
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
                  color: ProductColors.brandPrimary
                      .withValues(alpha: enabled ? 0.30 : 0),
                  blurRadius: 12,
                  offset: const Offset(0, 4),
                  spreadRadius: -5),
              BoxShadow(
                  color: ProductColors.brandPrimaryStrong
                      .withValues(alpha: enabled ? 0.18 : 0),
                  blurRadius: 6,
                  offset: const Offset(0, 2),
                  spreadRadius: -2),
            ],
          ),
          child: Material(
            type: MaterialType.transparency,
            shape: RoundedRectangleBorder(borderRadius: radius),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              borderRadius: radius,
              onTap: enabled ? onPressed : null,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 56),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                      horizontal: ProductSpacing.x5,
                      vertical: ProductSpacing.x3),
                  child: Row(
                    mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      if (busy)
                        const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(
                                strokeWidth: 2.4, color: ProductColors.onBrand))
                      else if (icon != null)
                        Icon(icon, size: 20, color: ProductColors.onBrand),
                      if (busy || icon != null)
                        const SizedBox(width: ProductSpacing.x2),
                      Flexible(
                        child: Text(
                          label,
                          maxLines: 2,
                          textAlign: TextAlign.center,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context)
                              .textTheme
                              .titleMedium
                              ?.copyWith(
                                  color: ProductColors.onBrand,
                                  fontWeight: FontWeight.w700),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    return expand ? SizedBox(width: double.infinity, child: button) : button;
  }
}

/// Secondary text action under a [JadeButton].
class SilkTextAction extends StatelessWidget {
  const SilkTextAction(
      {super.key, required this.label, required this.onPressed, this.color});

  final String label;
  final VoidCallback? onPressed;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    return TextButton(
      onPressed: onPressed,
      style: TextButton.styleFrom(
        minimumSize: const Size(48, 48),
        foregroundColor: color ?? ProductColors.brandPrimaryStrong,
        textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
      ),
      child: Text(label, textAlign: TextAlign.center),
    );
  }
}

/// Small rounded label.
class SilkPill extends StatelessWidget {
  const SilkPill(
      {super.key,
      required this.label,
      this.icon,
      this.color,
      this.subtle = false});

  final String label;
  final IconData? icon;
  final Color? color;

  /// Neutral pearl tint instead of the accent.
  final bool subtle;

  @override
  Widget build(BuildContext context) {
    final c = color ?? ProductColors.brandPrimary;
    final fg = subtle
        ? ProductColors.textSecondary
        : SilkPalette.inkOn(c, background: SilkPalette.tint(c));
    return DecoratedBox(
      decoration: BoxDecoration(
        color: subtle ? SilkPalette.mist : SilkPalette.tint(c),
        borderRadius: BorderRadius.circular(99),
      ),
      // A Wrap (not a Row): in a very narrow slot the label drops under the
      // icon instead of overflowing, and it still supports intrinsic sizing
      // (agenda rows sit inside an IntrinsicHeight).
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        child: Wrap(
          spacing: 5,
          runSpacing: 2,
          alignment: WrapAlignment.center,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            if (icon != null) Icon(icon, size: 14, color: fg),
            Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context)
                  .textTheme
                  .labelMedium
                  ?.copyWith(color: fg, fontWeight: FontWeight.w700),
            ),
          ],
        ),
      ),
    );
  }
}

/// Glowing circular icon badge used as the focal point of system screens.
class SilkIconBadge extends StatelessWidget {
  const SilkIconBadge(
      {super.key,
      required this.icon,
      this.mood = SilkMood.calm,
      this.size = 120});

  final IconData icon;
  final SilkMood mood;
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = SilkPalette.accentFor(mood);
    final fg = switch (mood) {
      SilkMood.calm => ProductColors.brandPrimaryStrong,
      SilkMood.warning => SilkPalette.amberText,
      SilkMood.danger => SilkPalette.coralText,
    };
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: RadialGradient(
            center: const Alignment(-0.3, -0.4),
            colors: [Colors.white, c.withValues(alpha: 0.16)],
          ),
          boxShadow: [
            BoxShadow(color: c.withValues(alpha: 0.08), spreadRadius: 12),
            BoxShadow(
                color: c.withValues(alpha: 0.22),
                blurRadius: 56,
                offset: Offset(0, size * 0.08),
                spreadRadius: -10),
          ],
        ),
        child: Icon(icon, size: size * 0.45, color: fg),
      ),
    );
  }
}

/// Marks a subtree that already sits on a [SilkBackground] painted by an
/// ancestor (e.g. the student shell). Pages can check [isProvided] and skip
/// painting their own ground so only one silk layer is drawn.
class SilkGroundProvided extends InheritedWidget {
  const SilkGroundProvided({super.key, required super.child});

  static bool isProvided(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<SilkGroundProvided>() != null;

  @override
  bool updateShouldNotify(SilkGroundProvided oldWidget) => false;
}
