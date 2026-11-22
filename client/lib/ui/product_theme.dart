import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

class ProductColors {
  const ProductColors._();

  // Pearl Silk: luminous pearl canvas, white satin surfaces, deep jade accent.
  // 5.2:1 for white labels on it, 4.8:1 as text on the pearl ground.
  static const brandPrimary = Color(0xFF0B7D44);
  static const brandPrimaryStrong = Color(0xFF0A6B3A);
  static const brandPrimarySoft = Color(0xFFE2F3E9);
  static const brandPrimarySubtle = Color(0xFFF0F8F3);

  /// Text/icon colour to place on a [brandPrimary] fill.
  static const onBrand = Color(0xFFFFFFFF);
  static const background = Color(0xFFF4F7F3);
  static const surface = Color(0xFFFFFFFF);
  static const surfaceElevated = Color(0xFFFFFFFF);
  static const textPrimary = Color(0xFF0E1A14);
  static const textSecondary = Color(0xFF4A5C52);
  // 4.8:1 on the mist fill, 5.3:1 on white.
  static const textMuted = Color(0xFF5E6E65);
  static const border = Color(0xFFDCE6E0);
  static const divider = Color(0xFFE8EEEA);
  static const success = Color(0xFF0B7D44);
  static const warning = Color(0xFF9A6200);
  static const error = Color(0xFFBF3A2B);
  static const info = Color(0xFF1D68B8);
  static const present = Color(0xFF0B7D44);
  static const absent = Color(0xFFBF3A2B);
}

class ProductSpacing {
  const ProductSpacing._();

  static const x1 = 4.0;
  static const x2 = 8.0;
  static const x3 = 12.0;
  static const x4 = 16.0;
  static const x5 = 20.0;
  static const x6 = 24.0;
  static const x8 = 32.0;
  static const x10 = 40.0;
}

class ProductRadius {
  const ProductRadius._();

  static const small = 8.0;
  static const medium = 12.0;
  static const large = 18.0;
  static const hero = 22.0;
}

ThemeData buildProductTheme() {
  final scheme = ColorScheme.fromSeed(
    seedColor: ProductColors.brandPrimary,
    brightness: Brightness.light,
    primary: ProductColors.brandPrimary,
    secondary: ProductColors.brandPrimaryStrong,
    surface: ProductColors.surface,
    onPrimary: ProductColors.onBrand,
    onSurface: ProductColors.textPrimary,
    error: ProductColors.error,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: ProductColors.background,
    visualDensity: VisualDensity.standard,
    textTheme: const TextTheme(
      displaySmall: TextStyle(
        fontSize: 34,
        height: 1.08,
        fontWeight: FontWeight.w800,
        color: ProductColors.textPrimary,
      ),
      headlineMedium: TextStyle(
        fontSize: 28,
        height: 1.12,
        fontWeight: FontWeight.w800,
        color: ProductColors.textPrimary,
      ),
      headlineSmall: TextStyle(
        fontSize: 22,
        height: 1.18,
        fontWeight: FontWeight.w800,
        color: ProductColors.textPrimary,
      ),
      titleLarge: TextStyle(
        fontSize: 18,
        height: 1.2,
        fontWeight: FontWeight.w700,
        color: ProductColors.textPrimary,
      ),
      titleMedium: TextStyle(
        fontSize: 16,
        height: 1.25,
        fontWeight: FontWeight.w700,
        color: ProductColors.textPrimary,
      ),
      bodyLarge: TextStyle(
        fontSize: 16,
        height: 1.42,
        color: ProductColors.textPrimary,
      ),
      bodyMedium: TextStyle(
        fontSize: 14,
        height: 1.4,
        color: ProductColors.textSecondary,
      ),
      labelLarge: TextStyle(
        fontSize: 13,
        height: 1.2,
        fontWeight: FontWeight.w700,
        color: ProductColors.textPrimary,
      ),
      labelMedium: TextStyle(
        fontSize: 12,
        height: 1.2,
        fontWeight: FontWeight.w700,
        color: ProductColors.textSecondary,
      ),
    ),
    appBarTheme: const AppBarTheme(
      // Transparent bars over the pearl ground still need dark status icons.
      systemOverlayStyle: SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.dark,
        statusBarBrightness: Brightness.light,
        systemNavigationBarColor: Color(0xFFF1F5F1),
        systemNavigationBarIconBrightness: Brightness.dark,
      ),
      centerTitle: false,
      elevation: 0,
      scrolledUnderElevation: 0,
      backgroundColor: ProductColors.background,
      foregroundColor: ProductColors.textPrimary,
      toolbarHeight: 68,
      surfaceTintColor: Colors.transparent,
      titleTextStyle: TextStyle(
        fontSize: 19,
        fontWeight: FontWeight.w800,
        color: ProductColors.textPrimary,
      ),
    ),
    navigationBarTheme: NavigationBarThemeData(
      elevation: 0,
      height: 72,
      backgroundColor: ProductColors.surface,
      indicatorColor: ProductColors.brandPrimarySoft,
      indicatorShape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
      ),
      labelTextStyle: WidgetStateProperty.resolveWith(
        (states) => TextStyle(
          fontSize: 12,
          fontWeight: states.contains(WidgetState.selected)
              ? FontWeight.w800
              : FontWeight.w600,
          color: states.contains(WidgetState.selected)
              ? ProductColors.brandPrimaryStrong
              : ProductColors.textSecondary,
        ),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: ProductColors.brandPrimary,
        foregroundColor: ProductColors.onBrand,
        minimumSize: const Size(48, 52),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(ProductRadius.medium),
        ),
        textStyle: const TextStyle(fontWeight: FontWeight.w800),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: ProductColors.brandPrimaryStrong,
        minimumSize: const Size(48, 52),
        side: const BorderSide(color: ProductColors.border),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(ProductRadius.medium),
        ),
        textStyle: const TextStyle(fontWeight: FontWeight.w800),
      ),
    ),
    cardTheme: CardThemeData(
      color: ProductColors.surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(ProductRadius.large),
        side: const BorderSide(color: ProductColors.border),
      ),
    ),
    dividerTheme: const DividerThemeData(
      color: ProductColors.divider,
      thickness: 1,
      space: 1,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: ProductColors.surface,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      labelStyle: const TextStyle(color: ProductColors.textSecondary),
      hintStyle: const TextStyle(color: ProductColors.textMuted),
      prefixIconColor: ProductColors.textSecondary,
      suffixIconColor: ProductColors.textSecondary,
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(ProductRadius.medium),
        borderSide: const BorderSide(color: ProductColors.border),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(ProductRadius.medium),
        borderSide: const BorderSide(color: ProductColors.border),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(ProductRadius.medium),
        borderSide:
            const BorderSide(color: ProductColors.brandPrimary, width: 1.6),
      ),
      errorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(ProductRadius.medium),
        borderSide: const BorderSide(color: ProductColors.error),
      ),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: ProductColors.surfaceElevated,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(28)),
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: ProductColors.surfaceElevated,
      surfaceTintColor: Colors.transparent,
      modalBackgroundColor: ProductColors.surfaceElevated,
      modalBarrierColor: Color(0x52143A28),
      dragHandleColor: Color(0xFFCFDAD3),
      dragHandleSize: Size(40, 4),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
    ),
    progressIndicatorTheme:
        const ProgressIndicatorThemeData(color: ProductColors.brandPrimary),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: ProductColors.surfaceElevated,
      contentTextStyle: const TextStyle(
        color: ProductColors.textPrimary,
        fontWeight: FontWeight.w700,
      ),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(ProductRadius.medium),
      ),
    ),
  );
}
