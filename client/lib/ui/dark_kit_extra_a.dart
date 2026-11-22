import 'package:flutter/material.dart';

/// Extra primitives for the student screens (timetable / attendance / scan).

const List<Color> _neonPalette = [
  // Pearl Silk course tints: deep jewel tones that read on white (4.5:1+
  // as text, so they can label as well as decorate).
  Color(0xFF0B7D44), // jade
  Color(0xFF1D68B8), // sky
  Color(0xFF6B4FC8), // lilac
  Color(0xFF9A6200), // amber
  Color(0xFFC0402F), // coral
  Color(0xFFB0306E), // rose
];

/// Stable accent colour for a course, derived from its code.
Color courseAccent(String code) {
  var h = 0;
  for (final u in code.trim().toUpperCase().codeUnits) {
    h = (h * 31 + u) & 0x7fffffff;
  }
  return _neonPalette[h % _neonPalette.length];
}

const List<FontFeature> tabularFigures = [FontFeature.tabularFigures()];

/// Short fade + slide-in, staggered by [index]. Skipped when animations are
/// disabled.
class Reveal extends StatelessWidget {
  const Reveal({super.key, required this.index, required this.child});

  final int index;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.of(context).disableAnimations) return child;
    final delay = (index.clamp(0, 8)) * 30;
    final total = 220 + delay;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: Duration(milliseconds: total),
      curve: Interval(delay / total, 1, curve: Curves.easeOutCubic),
      child: child,
      builder: (context, t, child) => Opacity(
        opacity: t,
        child:
            Transform.translate(offset: Offset(0, (1 - t) * 12), child: child),
      ),
    );
  }
}
