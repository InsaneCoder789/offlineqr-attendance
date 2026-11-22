import 'package:flutter/material.dart';

import '../product_theme.dart';
import 'silk.dart';
import 'silk_extra_a.dart' show SilkOnMedia;

/// Pearl Silk — extra primitives for the account screens (sign in,
/// profile, device, transfer, portals). Builds on [SatinCard] & co.

/// Motion helper: [d] normally, zero when the platform disables animations.
Duration silkMotion(BuildContext context,
        [Duration d = const Duration(milliseconds: 200)]) =>
    (MediaQuery.maybeOf(context)?.disableAnimations ?? false)
        ? Duration.zero
        : d;

/// Label colour used for field labels and quiet headings (7:1 on white).
const Color silkLabel = ProductColors.textSecondary;

Color silkTextFor(SilkMood mood) => switch (mood) {
      SilkMood.calm => ProductColors.brandPrimaryStrong,
      SilkMood.warning => SilkPalette.amberText,
      SilkMood.danger => SilkPalette.coralText,
    };

/// Transparent app bar that sits on the silk ground.
PreferredSizeWidget silkAppBar(String title, {List<Widget>? actions}) => AppBar(
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      title: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis),
      actions: actions,
    );

/// Text field decoration: 54dp satin field, 16dp radius, jade focus ring.
InputDecoration silkInputDecoration({
  String? labelText,
  String? hintText,
  String? errorText,
  Widget? prefixIcon,
  Widget? suffixIcon,
}) {
  OutlineInputBorder border(Color c, [double w = 1]) => OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: BorderSide(color: c, width: w),
      );
  return InputDecoration(
    labelText: labelText,
    hintText: hintText,
    errorText: errorText,
    errorMaxLines: 4,
    prefixIcon: prefixIcon,
    suffixIcon: suffixIcon,
    filled: true,
    fillColor: Colors.white,
    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
    labelStyle: const TextStyle(color: silkLabel, fontWeight: FontWeight.w600),
    floatingLabelStyle: const TextStyle(
        color: ProductColors.brandPrimaryStrong, fontWeight: FontWeight.w600),
    errorStyle: const TextStyle(color: SilkPalette.coralText),
    border: border(SilkPalette.hairline),
    enabledBorder: border(SilkPalette.hairline),
    focusedBorder: border(ProductColors.brandPrimary, 1.6),
    errorBorder: border(SilkPalette.coral.withValues(alpha: 0.8)),
    focusedErrorBorder: border(SilkPalette.coral, 1.6),
    disabledBorder: border(SilkPalette.mist),
  );
}

/// Jade logo tile (the app mark) — rounded square with a QR glyph.
class SilkLogoTile extends StatelessWidget {
  const SilkLogoTile({super.key, this.size = 56});

  final double size;

  @override
  Widget build(BuildContext context) {
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(size * 0.32),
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
                blurRadius: 24,
                offset: const Offset(0, 10),
                spreadRadius: -10),
          ],
        ),
        child: Icon(Icons.qr_code_2_rounded,
            size: size * 0.54, color: ProductColors.onBrand),
      ),
    );
  }
}

/// Small tinted rounded-square icon chip used in list rows and tiles.
class SilkIconChip extends StatelessWidget {
  const SilkIconChip(
      {super.key,
      required this.icon,
      this.mood = SilkMood.calm,
      this.color,
      this.size = 40});

  final IconData icon;
  final SilkMood mood;
  final Color? color;
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = color ?? SilkPalette.accentFor(mood);
    final fg = color == null
        ? silkTextFor(mood)
        : SilkPalette.inkOn(c, background: SilkPalette.tint(c, 0.16));
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(size * 0.34),
          gradient: LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [SilkPalette.tint(c, 0.16), SilkPalette.tint(c, 0.07)],
          ),
          border: Border.all(color: c.withValues(alpha: 0.12)),
        ),
        child: Icon(icon, size: size * 0.5, color: fg),
      ),
    );
  }
}

/// Sentence-case section label ("Security").
class SilkSectionLabel extends StatelessWidget {
  const SilkSectionLabel(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      header: true,
      child: Padding(
        padding: const EdgeInsetsDirectional.only(
            start: ProductSpacing.x1, bottom: ProductSpacing.x2),
        child: Text(
          text,
          style: Theme.of(context).textTheme.labelLarge?.copyWith(
                color: ProductColors.textSecondary,
                letterSpacing: 0,
                fontWeight: FontWeight.w700,
              ),
        ),
      ),
    );
  }
}

/// Satin card holding rows separated by hairlines.
class SilkGroup extends StatelessWidget {
  const SilkGroup({super.key, required this.children, this.label});

  final List<Widget> children;
  final String? label;

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[];
    for (var i = 0; i < children.length; i++) {
      if (i > 0) {
        rows.add(const Padding(
          padding: EdgeInsetsDirectional.only(start: 68),
          child: Divider(height: 1, thickness: 1, color: ProductColors.divider),
        ));
      }
      rows.add(children[i]);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (label != null) SilkSectionLabel(label!),
        SatinCard(
          padding: EdgeInsets.zero,
          radius: 22,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(22),
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch, children: rows),
          ),
        ),
      ],
    );
  }
}

/// List row: icon chip, title, subtitle, trailing. 64dp+ tall, whole row taps.
class SilkListRow extends StatelessWidget {
  const SilkListRow({
    super.key,
    required this.icon,
    required this.title,
    this.subtitle,
    this.trailing,
    this.onTap,
    this.mood = SilkMood.calm,
    this.expanded,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final Widget? trailing;
  final VoidCallback? onTap;
  final SilkMood mood;

  /// Non-null for rows that expand inline (announced to screen readers).
  final bool? expanded;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Semantics(
      button: onTap != null,
      expanded: expanded,
      child: InkWell(
        onTap: onTap,
        splashColor: ProductColors.brandPrimary.withValues(alpha: 0.08),
        highlightColor: ProductColors.brandPrimary.withValues(alpha: 0.04),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 64),
          child: Padding(
            padding: const EdgeInsets.symmetric(
                horizontal: ProductSpacing.x4, vertical: ProductSpacing.x3),
            child: Row(
              children: [
                SilkIconChip(icon: icon, mood: mood),
                const SizedBox(width: ProductSpacing.x3),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: t.titleMedium?.copyWith(
                              fontWeight: FontWeight.w600, fontSize: 15)),
                      if (subtitle != null) ...[
                        const SizedBox(height: 2),
                        Text(subtitle!,
                            maxLines: 3,
                            overflow: TextOverflow.ellipsis,
                            style: t.bodyMedium?.copyWith(fontSize: 13)),
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: ProductSpacing.x2),
                trailing ??
                    (onTap == null
                        ? const SizedBox.shrink()
                        : Icon(
                            Directionality.of(context) == TextDirection.rtl
                                ? Icons.chevron_left_rounded
                                : Icons.chevron_right_rounded,
                            color: ProductColors.textMuted)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Inline notice block (tinted, no border): coral / amber / jade.
class SilkNotice extends StatelessWidget {
  const SilkNotice(
      {super.key,
      this.title,
      required this.message,
      this.mood = SilkMood.danger,
      this.icon,
      this.action,
      this.liveRegion = true});

  final String? title;
  final String message;
  final SilkMood mood;
  final IconData? icon;
  final Widget? action;
  final bool liveRegion;

  @override
  Widget build(BuildContext context) {
    final c = SilkPalette.accentFor(mood);
    final fg = silkTextFor(mood);
    final t = Theme.of(context).textTheme;
    final ic = icon ??
        switch (mood) {
          SilkMood.calm => Icons.check_circle_outline_rounded,
          SilkMood.warning => Icons.info_outline_rounded,
          SilkMood.danger => Icons.error_outline_rounded,
        };
    return Semantics(
      liveRegion: liveRegion,
      container: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
            color: SilkPalette.tint(c, 0.10),
            borderRadius: BorderRadius.circular(14)),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                  padding: const EdgeInsets.only(top: 1),
                  child: Icon(ic, size: 18, color: fg)),
              const SizedBox(width: ProductSpacing.x2),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (title != null)
                      Text(title!,
                          style: t.labelLarge
                              ?.copyWith(color: fg, fontSize: 13.5)),
                    if (title != null) const SizedBox(height: 2),
                    Text(message,
                        style: t.bodyMedium
                            ?.copyWith(color: fg, fontSize: 13, height: 1.45)),
                    if (action != null)
                      Align(
                          alignment: AlignmentDirectional.centerStart,
                          child: action!),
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

/// Secondary satin button. [destructive] uses coral text and border.
class SilkOutlineButton extends StatelessWidget {
  const SilkOutlineButton(
      {super.key,
      required this.label,
      required this.onPressed,
      this.icon,
      this.destructive = false});

  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool destructive;

  @override
  Widget build(BuildContext context) {
    final fg = destructive ? SilkPalette.coralText : ProductColors.textPrimary;
    final side = destructive
        ? SilkPalette.coral.withValues(alpha: 0.35)
        : SilkPalette.hairline;
    return SizedBox(
      width: double.infinity,
      child: OutlinedButton(
        onPressed: onPressed,
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(48, 56),
          foregroundColor: fg,
          backgroundColor: Colors.white,
          disabledForegroundColor: ProductColors.textMuted,
          side: BorderSide(color: onPressed == null ? SilkPalette.mist : side),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
          padding: const EdgeInsets.symmetric(
              horizontal: ProductSpacing.x4, vertical: ProductSpacing.x3),
          textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (icon != null) ...[
              Icon(icon, size: 20),
              const SizedBox(width: ProductSpacing.x2)
            ],
            Flexible(child: Text(label, textAlign: TextAlign.center)),
          ],
        ),
      ),
    );
  }
}

/// Satin round 48dp button for camera chrome.
class SilkRoundButton extends StatelessWidget {
  const SilkRoundButton(
      {super.key,
      required this.icon,
      required this.tooltip,
      required this.onPressed});

  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final onMedia = SilkOnMedia.of(context);
    return Tooltip(
      message: tooltip,
      child: Semantics(
        button: true,
        label: tooltip,
        enabled: onPressed != null,
        onTap: onPressed,
        excludeSemantics: true,
        child: Material(
          color: Colors.transparent,
          shape: const CircleBorder(),
          clipBehavior: Clip.antiAlias,
          child: Ink(
            width: 48,
            height: 48,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              // Dark-translucent only over a live camera feed.
              color: onMedia ? const Color(0x8C000000) : Colors.white,
              border: Border.all(
                  color:
                      onMedia ? const Color(0x33FFFFFF) : SilkPalette.hairline),
              boxShadow: onMedia ? null : SilkPalette.floatShadow,
            ),
            child: InkWell(
                customBorder: const CircleBorder(),
                onTap: onPressed,
                child: Icon(icon,
                    color: onMedia ? Colors.white : ProductColors.textPrimary,
                    size: 22)),
          ),
        ),
      ),
    );
  }
}

/// Jade corner brackets around a scan window.
class SilkScanFrame extends StatelessWidget {
  const SilkScanFrame(
      {super.key, required this.size, this.color = ProductColors.brandPrimary});

  final double size;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: size,
      height: size,
      child: CustomPaint(painter: _BracketPainter(color)),
    );
  }
}

class _BracketPainter extends CustomPainter {
  _BracketPainter(this.color);

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final len = size.shortestSide * 0.2;
    const r = 18.0;
    final glow = Paint()
      ..color = color.withValues(alpha: 0.45)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 8
      ..strokeCap = StrokeCap.round
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 8);
    final line = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 4
      ..strokeCap = StrokeCap.round;
    final w = size.width, h = size.height;
    Path corner(Offset o, double sx, double sy) => Path()
      ..moveTo(o.dx, o.dy + sy * len)
      ..lineTo(o.dx, o.dy + sy * r)
      ..arcToPoint(Offset(o.dx + sx * r, o.dy),
          radius: const Radius.circular(r), clockwise: sx * sy > 0)
      ..lineTo(o.dx + sx * len, o.dy);
    for (final p in [
      corner(Offset.zero, 1, 1),
      corner(Offset(w, 0), -1, 1),
      corner(Offset(0, h), 1, -1),
      corner(Offset(w, h), -1, -1),
    ]) {
      canvas.drawPath(p, glow);
      canvas.drawPath(p, line);
    }
  }

  @override
  bool shouldRepaint(covariant _BracketPainter old) => old.color != color;
}

/// Four silk segments + label (never colour alone).
class SilkStrengthMeter extends StatelessWidget {
  const SilkStrengthMeter({super.key, required this.strength});

  /// 0..4
  final int strength;

  @override
  Widget build(BuildContext context) {
    final label = switch (strength) {
      0 => 'Enter a password',
      1 => 'Weak',
      2 => 'Fair',
      3 => 'Good',
      _ => 'Strong',
    };
    final mood = switch (strength) {
      <= 1 => SilkMood.danger,
      2 => SilkMood.warning,
      _ => SilkMood.calm,
    };
    final c = SilkPalette.accentFor(mood);
    final d = silkMotion(context);
    return Semantics(
      label: 'Password strength: $label',
      child: ExcludeSemantics(
        child: Row(
          children: [
            for (var i = 0; i < 4; i++) ...[
              if (i > 0) const SizedBox(width: 6),
              Expanded(
                child: AnimatedContainer(
                  duration: d,
                  height: 6,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(6),
                    color: i < strength ? null : SilkPalette.track,
                    gradient: i < strength
                        ? LinearGradient(
                            colors: [Color.lerp(c, Colors.white, 0.2)!, c])
                        : null,
                    boxShadow: i < strength
                        ? [
                            BoxShadow(
                                color: c.withValues(alpha: 0.22),
                                blurRadius: 8,
                                spreadRadius: -2)
                          ]
                        : null,
                  ),
                ),
              ),
            ],
            const SizedBox(width: ProductSpacing.x3),
            Flexible(
              child: Text(label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: strength == 0
                          ? ProductColors.textMuted
                          : silkTextFor(mood))),
            ),
          ],
        ),
      ),
    );
  }
}

/// Rule checklist line with a jade check when met.
class SilkCheckRule extends StatelessWidget {
  const SilkCheckRule({super.key, required this.ok, required this.label});

  final bool ok;
  final String label;

  @override
  Widget build(BuildContext context) {
    final d = silkMotion(context);
    return Semantics(
      label: '$label, ${ok ? 'met' : 'not met'}',
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            AnimatedContainer(
              duration: d,
              width: 20,
              height: 20,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: ok ? ProductColors.brandPrimary : Colors.transparent,
                border: Border.all(
                    color: ok
                        ? ProductColors.brandPrimary
                        : const Color(0xFFB9C7BF),
                    width: 1.4),
              ),
              child: ok
                  ? const Icon(Icons.check_rounded,
                      size: 14, color: ProductColors.onBrand)
                  : null,
            ),
            const SizedBox(width: ProductSpacing.x2),
            Expanded(
              child: Text(label,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: ok
                          ? ProductColors.textPrimary
                          : ProductColors.textSecondary,
                      fontSize: 13.5)),
            ),
          ],
        ),
      ),
    );
  }
}

enum SilkStepState { done, current, pending, blocked }

class SilkStep {
  const SilkStep(
      {required this.title, required this.body, required this.state});

  final String title;
  final String body;
  final SilkStepState state;
}

/// Numbered vertical step timeline.
class SilkStepTimeline extends StatelessWidget {
  const SilkStepTimeline({super.key, required this.steps});

  final List<SilkStep> steps;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < steps.length; i++)
          Semantics(
            container: true,
            label:
                'Step ${i + 1} of ${steps.length}, ${switch (steps[i].state) {
              SilkStepState.done => 'done',
              SilkStepState.current => 'current',
              SilkStepState.pending => 'not started',
              SilkStepState.blocked => 'blocked',
            }}',
            child: IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Column(
                    children: [
                      _StepDot(index: i + 1, state: steps[i].state),
                      if (i < steps.length - 1)
                        Expanded(
                          child: Container(
                            width: 2,
                            margin: const EdgeInsets.symmetric(vertical: 4),
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(2),
                              color: steps[i].state == SilkStepState.done
                                  ? ProductColors.brandPrimary
                                      .withValues(alpha: 0.5)
                                  : SilkPalette.track,
                            ),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(width: ProductSpacing.x3),
                  Expanded(
                    child: Padding(
                      padding: EdgeInsets.only(
                          top: 4,
                          bottom: i < steps.length - 1 ? ProductSpacing.x5 : 0),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(steps[i].title,
                              style: t.titleMedium?.copyWith(
                                  fontSize: 15,
                                  color: steps[i].state == SilkStepState.pending
                                      ? ProductColors.textSecondary
                                      : ProductColors.textPrimary)),
                          const SizedBox(height: 4),
                          Text(steps[i].body,
                              style: t.bodyMedium?.copyWith(fontSize: 13.5)),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}

class _StepDot extends StatelessWidget {
  const _StepDot({required this.index, required this.state});

  final int index;
  final SilkStepState state;

  @override
  Widget build(BuildContext context) {
    final (Color bg, Color fg, Color border, Widget? icon) = switch (state) {
      SilkStepState.done => (
          ProductColors.brandPrimary,
          ProductColors.onBrand,
          ProductColors.brandPrimary,
          const Icon(Icons.check_rounded,
              size: 18, color: ProductColors.onBrand)
        ),
      SilkStepState.current => (
          ProductColors.brandPrimarySoft,
          ProductColors.brandPrimaryStrong,
          ProductColors.brandPrimary,
          null
        ),
      SilkStepState.pending => (
          Colors.white,
          ProductColors.textSecondary,
          SilkPalette.hairline,
          null
        ),
      SilkStepState.blocked => (
          SilkPalette.tint(SilkPalette.coral, 0.14),
          SilkPalette.coralText,
          SilkPalette.coral,
          const Icon(Icons.close_rounded,
              size: 18, color: SilkPalette.coralText)
        ),
    };
    return ExcludeSemantics(
      child: Container(
        width: 32,
        height: 32,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: bg,
          border: Border.all(color: border, width: 1.4),
          boxShadow: state == SilkStepState.current
              ? [
                  BoxShadow(
                      color: ProductColors.brandPrimary.withValues(alpha: 0.22),
                      blurRadius: 14,
                      spreadRadius: -2)
                ]
              : null,
        ),
        child: icon ??
            MediaQuery.withClampedTextScaling(
              maxScaleFactor: 1.2,
              child: Text('$index',
                  style: TextStyle(
                      color: fg, fontWeight: FontWeight.w700, fontSize: 14)),
            ),
      ),
    );
  }
}

/// Label/value pair for fact cards; value wraps.
class SilkFactRow extends StatelessWidget {
  const SilkFactRow(
      {super.key,
      required this.label,
      required this.value,
      this.trailing,
      this.maxLines = 4});

  final String label;
  final String value;
  final Widget? trailing;
  final int maxLines;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return MergeSemantics(
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 48),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: ProductSpacing.x2),
          child: Row(
            children: [
              Expanded(
                  flex: 2,
                  child: Text(label,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: t.bodyMedium?.copyWith(fontSize: 13.5))),
              const SizedBox(width: ProductSpacing.x3),
              Expanded(
                flex: 3,
                child: Text(value,
                    maxLines: maxLines,
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.end,
                    style: t.labelLarge?.copyWith(
                        color: ProductColors.textPrimary,
                        fontWeight: FontWeight.w600,
                        fontSize: 14)),
              ),
              if (trailing != null) trailing!,
            ],
          ),
        ),
      ),
    );
  }
}

/// Satin progress strip for an in-flight request.
class SilkBusyStrip extends StatelessWidget {
  const SilkBusyStrip({super.key, required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      liveRegion: true,
      label: label,
      excludeSemantics: true,
      child: SatinCard(
        radius: 16,
        padding: const EdgeInsets.symmetric(
            horizontal: ProductSpacing.x4, vertical: ProductSpacing.x3),
        child: Row(
          children: [
            const SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2)),
            const SizedBox(width: ProductSpacing.x3),
            Expanded(
                child: Text('$label…',
                    style: Theme.of(context)
                        .textTheme
                        .bodyMedium
                        ?.copyWith(color: ProductColors.textPrimary))),
          ],
        ),
      ),
    );
  }
}

/// Open a modal sheet in the silk style (satin top, drag handle).
Future<T?> showSilkSheet<T>(
  BuildContext context, {
  required WidgetBuilder builder,
  bool dismissible = true,
}) {
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    isDismissible: dismissible,
    enableDrag: dismissible,
    showDragHandle: dismissible,
    backgroundColor: ProductColors.surfaceElevated,
    barrierColor: const Color(0x52143A28),
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
    ),
    sheetAnimationStyle:
        (MediaQuery.maybeOf(context)?.disableAnimations ?? false)
            ? AnimationStyle.noAnimation
            : const AnimationStyle(
                duration: Duration(milliseconds: 250),
                reverseDuration: Duration(milliseconds: 200)),
    builder: builder,
  );
}

/// Standard info-sheet body: icon chip + title, paragraphs, close action.
class SilkInfoSheet extends StatelessWidget {
  const SilkInfoSheet(
      {super.key,
      required this.icon,
      required this.title,
      required this.lines,
      this.mood = SilkMood.calm,
      this.closeLabel = 'Close',
      this.extra});

  final IconData icon;
  final String title;
  final List<String> lines;
  final SilkMood mood;
  final String closeLabel;
  final Widget? extra;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
            ProductSpacing.x5, 0, ProductSpacing.x5, ProductSpacing.x5),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(children: [
                  SilkIconChip(icon: icon, mood: mood, size: 44),
                  const SizedBox(width: ProductSpacing.x3),
                  Expanded(
                    child: Semantics(
                      header: true,
                      child: Text(title,
                          maxLines: 3,
                          overflow: TextOverflow.ellipsis,
                          style: t.titleLarge
                              ?.copyWith(fontSize: 20, letterSpacing: -0.3)),
                    ),
                  ),
                ]),
                const SizedBox(height: ProductSpacing.x4),
                for (final line in lines) ...[
                  Text(line,
                      style:
                          t.bodyMedium?.copyWith(fontSize: 14.5, height: 1.5)),
                  const SizedBox(height: ProductSpacing.x3),
                ],
                if (extra != null) ...[
                  extra!,
                  const SizedBox(height: ProductSpacing.x3)
                ],
                const SizedBox(height: ProductSpacing.x2),
                JadeButton(
                    label: closeLabel,
                    onPressed: () => Navigator.of(context).maybePop()),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// [AnimatedSize] that becomes a plain child when animations are disabled
/// (AnimatedSize with a zero duration re-dirties itself during layout).
class SilkAnimatedSize extends StatelessWidget {
  const SilkAnimatedSize(
      {super.key,
      required this.child,
      this.duration = const Duration(milliseconds: 200)});

  final Widget child;
  final Duration duration;

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.maybeOf(context)?.disableAnimations ?? false) return child;
    return AnimatedSize(
      duration: duration,
      curve: Curves.easeOutCubic,
      alignment: AlignmentDirectional.topCenter
          .resolve(Directionality.maybeOf(context)),
      child: child,
    );
  }
}
