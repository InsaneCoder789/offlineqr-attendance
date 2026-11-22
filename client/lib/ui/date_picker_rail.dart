import 'package:flutter/gestures.dart' show PointerDeviceKind;
import 'package:flutter/material.dart';

import 'dark_kit_extra_a.dart';
import 'date_picker_common.dart';
import 'product_theme.dart';
import 'responsive.dart';
import 'silk/silk.dart';

/// Horizontally scrolling rail of large day chips. The selected day is always
/// centred and the rail snaps chip by chip. Chips grow with the text scale so
/// nothing ever clips.
class DayRail extends StatefulWidget {
  const DayRail({
    super.key,
    required this.selected,
    required this.today,
    required this.onSelected,
    required this.classCountOf,
    this.daysBefore = 14,
    this.daysAfter = 28,
  });

  final DateTime selected;
  final DateTime today;
  final ValueChanged<DateTime> onSelected;
  final ClassCountOf classCountOf;
  final int daysBefore;
  final int daysAfter;

  @override
  State<DayRail> createState() => _DayRailState();
}

const double _kGap = 10;
const double _kChipMinW = 54;
const double _kChipMinH = 76;

class _DayRailState extends State<DayRail> {
  late DateTime _first;
  late DateTime _last;
  ScrollController? _controller;
  double _extent = _kChipMinW + _kGap;

  @override
  void initState() {
    super.initState();
    _computeRange();
  }

  void _computeRange() {
    final today = dayOnly(widget.today);
    final sel = dayOnly(widget.selected);
    final a = addDays(today, -widget.daysBefore);
    final b = addDays(today, widget.daysAfter);
    final selA = addDays(sel, -widget.daysBefore ~/ 2);
    final selB = addDays(sel, widget.daysAfter ~/ 2);
    _first = a.isBefore(selA) ? a : selA;
    _last = b.isAfter(selB) ? b : selB;
  }

  int get _count => daysBetween(_first, _last) + 1;

  int _indexOf(DateTime d) =>
      daysBetween(_first, dayOnly(d)).clamp(0, _count - 1);

  double _scale(BuildContext context) =>
      MediaQuery.textScalerOf(context).scale(14) / 14;

  ({double w, double h}) _chipSize(double s) {
    final c = s.clamp(1.0, 1.6);
    return (
      w: _kChipMinW * (1 + (c - 1) * 0.45),
      h: _kChipMinH * (1 + (c - 1) * 0.6)
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final size = _chipSize(_scale(context));
    final extent = size.w + _kGap;
    if (_controller == null) {
      _extent = extent;
      _controller = ScrollController(
          initialScrollOffset: _indexOf(widget.selected) * extent);
    } else if (extent != _extent) {
      _extent = extent;
      _jumpAfterFrame();
    }
  }

  @override
  void didUpdateWidget(DayRail old) {
    super.didUpdateWidget(old);
    final sel = dayOnly(widget.selected);
    final outside = sel.isBefore(_first) || sel.isAfter(_last);
    if (outside ||
        !sameDay(old.today, widget.today) ||
        old.daysBefore != widget.daysBefore ||
        old.daysAfter != widget.daysAfter) {
      final before = _first;
      _computeRange();
      if (!sameDay(before, _first) || outside) {
        _jumpAfterFrame();
        return;
      }
    }
    if (!sameDay(old.selected, widget.selected)) _centre(widget.selected);
  }

  void _jumpAfterFrame() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final c = _controller;
      if (!mounted || c == null || !c.hasClients) return;
      c.jumpTo(_clamp(c, _indexOf(widget.selected) * _extent));
    });
  }

  double _clamp(ScrollController c, double v) =>
      v.clamp(c.position.minScrollExtent, c.position.maxScrollExtent);

  void _centre(DateTime d) {
    final c = _controller;
    if (c == null || !c.hasClients) return;
    final target = _clamp(c, _indexOf(d) * _extent);
    if (MediaQuery.disableAnimationsOf(context)) {
      c.jumpTo(target);
    } else {
      c.animateTo(target,
          duration: const Duration(milliseconds: 260),
          curve: Curves.easeOutCubic);
    }
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return CappedTextScale(
      max: 1.6,
      child: Builder(builder: (context) {
        final size = _chipSize(_scale(context));
        final reduced = MediaQuery.disableAnimationsOf(context);
        final today = dayOnly(widget.today);
        final sel = dayOnly(widget.selected);
        return Semantics(
          container: true,
          label: 'Day selector',
          child: SizedBox(
            height: size.h + 12,
            child: LayoutBuilder(builder: (context, box) {
              final pad =
                  ((box.maxWidth - _extent) / 2).clamp(0.0, double.infinity);
              return ShaderMask(
                blendMode: BlendMode.dstIn,
                shaderCallback: (rect) => const LinearGradient(
                  colors: [
                    Color(0x00FFFFFF),
                    Color(0xFFFFFFFF),
                    Color(0xFFFFFFFF),
                    Color(0x00FFFFFF)
                  ],
                  stops: [0, 0.05, 0.95, 1],
                ).createShader(rect),
                child: ScrollConfiguration(
                  behavior: ScrollConfiguration.of(context).copyWith(
                    scrollbars: false,
                    dragDevices: {
                      PointerDeviceKind.touch,
                      PointerDeviceKind.mouse,
                      PointerDeviceKind.stylus,
                      PointerDeviceKind.trackpad,
                    },
                  ),
                  child: ListView.builder(
                    controller: _controller,
                    scrollDirection: Axis.horizontal,
                    physics: _SnapPhysics(extent: _extent),
                    itemExtent: _extent,
                    padding: EdgeInsets.symmetric(horizontal: pad, vertical: 6),
                    itemCount: _count,
                    itemBuilder: (context, i) {
                      final date = addDays(_first, i);
                      return Padding(
                        padding:
                            const EdgeInsets.symmetric(horizontal: _kGap / 2),
                        child: _DayChip(
                          date: date,
                          selected: sameDay(date, sel),
                          isToday: sameDay(date, today),
                          classes: widget.classCountOf(date),
                          reduced: reduced,
                          onTap: () => widget.onSelected(date),
                          onFocus: () => _centre(date),
                        ),
                      );
                    },
                  ),
                ),
              );
            }),
          ),
        );
      }),
    );
  }
}

class _DayChip extends StatelessWidget {
  const _DayChip({
    required this.date,
    required this.selected,
    required this.isToday,
    required this.classes,
    required this.reduced,
    required this.onTap,
    required this.onFocus,
  });

  final DateTime date;
  final bool selected;
  final bool isToday;
  final int classes;
  final bool reduced;
  final VoidCallback onTap;
  final VoidCallback onFocus;

  @override
  Widget build(BuildContext context) {
    final fg = selected ? ProductColors.onBrand : ProductColors.textPrimary;
    final sub = selected ? ProductColors.onBrand : ProductColors.textSecondary;
    final radius = BorderRadius.circular(ProductRadius.large);
    final duration =
        reduced ? Duration.zero : const Duration(milliseconds: 220);
    return Semantics(
      button: true,
      selected: selected,
      excludeSemantics: true,
      label: dayLabel(date, classes: classes, today: isToday),
      onTap: onTap,
      child: AnimatedContainer(
        duration: duration,
        curve: Curves.easeOutCubic,
        foregroundDecoration: BoxDecoration(
          borderRadius: radius,
          border: Border.all(
            color: selected
                ? Colors.transparent
                : isToday
                    ? ProductColors.brandPrimary
                    : SilkPalette.hairline,
            width: isToday && !selected ? 1.6 : 1,
          ),
        ),
        decoration: BoxDecoration(
          borderRadius: radius,
          gradient: selected
              ? const LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [
                    SilkPalette.jadeLight,
                    SilkPalette.jade,
                    SilkPalette.jadeDeep
                  ],
                  stops: [0, 0.55, 1],
                )
              : LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [
                    Colors.white,
                    Colors.white,
                    SilkPalette.tint(ProductColors.brandPrimary, 0.035),
                  ],
                  stops: const [0, 0.45, 1],
                ),
          boxShadow: selected
              ? [
                  BoxShadow(
                      color: ProductColors.brandPrimary.withValues(alpha: 0.30),
                      blurRadius: 22,
                      offset: const Offset(0, 10),
                      spreadRadius: -8)
                ]
              : const [
                  BoxShadow(
                      color: Color(0x0F143A28),
                      blurRadius: 14,
                      offset: Offset(0, 5),
                      spreadRadius: -4),
                ],
        ),
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            borderRadius: radius,
            onTap: onTap,
            splashColor: ProductColors.brandPrimary.withValues(alpha: 0.12),
            onFocusChange: (focused) {
              if (focused) onFocus();
            },
            child: Padding(
              padding: const EdgeInsets.symmetric(
                  vertical: ProductSpacing.x2, horizontal: 4),
              child: Center(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        kWeekdayNames[date.weekday - 1]
                            .substring(0, 3)
                            .toUpperCase(),
                        maxLines: 1,
                        style: TextStyle(
                            fontSize: 12,
                            fontWeight:
                                selected ? FontWeight.w700 : FontWeight.w500,
                            letterSpacing: 0.6,
                            color: sub),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${date.day}',
                        maxLines: 1,
                        style: TextStyle(
                          fontSize: 21,
                          height: 1.15,
                          fontWeight: FontWeight.w700,
                          letterSpacing: -0.3,
                          color: fg,
                          fontFeatures: tabularFigures,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Container(
                        width: 5,
                        height: 5,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: classes > 0
                              ? (selected
                                  ? ProductColors.onBrand
                                  : ProductColors.brandPrimary)
                              : Colors.transparent,
                          boxShadow: classes > 0 && !selected
                              ? [
                                  BoxShadow(
                                      color: ProductColors.brandPrimary
                                          .withValues(alpha: 0.25),
                                      blurRadius: 4,
                                      spreadRadius: 1)
                                ]
                              : null,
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
  }
}

/// Snaps the rail to whole chips; flings carry to the neighbouring chip.
class _SnapPhysics extends ScrollPhysics {
  const _SnapPhysics({required this.extent, super.parent});

  final double extent;

  @override
  _SnapPhysics applyTo(ScrollPhysics? ancestor) =>
      _SnapPhysics(extent: extent, parent: buildParent(ancestor));

  double _target(ScrollMetrics m, double velocity) {
    var item = m.pixels / extent;
    if (velocity < -toleranceFor(m).velocity) {
      item -= 0.5;
    } else if (velocity > toleranceFor(m).velocity) {
      item += 0.5;
    }
    return (item.roundToDouble() * extent)
        .clamp(m.minScrollExtent, m.maxScrollExtent);
  }

  @override
  Simulation? createBallisticSimulation(
      ScrollMetrics position, double velocity) {
    if ((velocity <= 0 && position.pixels <= position.minScrollExtent) ||
        (velocity >= 0 && position.pixels >= position.maxScrollExtent)) {
      return super.createBallisticSimulation(position, velocity);
    }
    final target = _target(position, velocity);
    if (target == position.pixels) return null;
    return ScrollSpringSimulation(spring, position.pixels, target, velocity,
        tolerance: toleranceFor(position));
  }

  @override
  bool get allowImplicitScrolling => false;
}
