// Midnight Silk system screens + banners: size x text scale x direction
// matrix (no overflow / exceptions), classification, and unknown routes.
import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:client/ui/product_theme.dart';
import 'package:client/ui/silk/system_screens.dart';

const _sizes = <String, Size>{
  '280x653': Size(280, 653),
  '320x568': Size(320, 568),
  '360x640': Size(360, 640),
  '390x844': Size(390, 844),
  '430x932': Size(430, 932),
  '768x1024': Size(768, 1024),
  '844x390': Size(844, 390),
};
const _scales = <double>[0.85, 1.0, 1.3, 2.0];

void _noop() {}

final _screens = <String, Widget Function()>{
  'not found': () =>
      const NotFoundScreen(onBackToToday: _noop, onOpenScanner: _noop),
  'offline': () => const OfflineScreen(
      pendingScans: 2,
      lastSynced: '18 min ago',
      onTryAgain: _noop,
      onScanOffline: _noop),
  'offline never synced': () => const OfflineScreen(onTryAgain: _noop),
  'server error': () => const ServerErrorScreen(
      retryIn: Duration(seconds: 12),
      reference: '5XX-7F2A',
      onTryAgain: _noop,
      onBackToToday: _noop),
  'session expired': () => const SessionExpiredScreen(
      pendingScans: 3, onSignIn: _noop, onNotNow: _noop),
  'maintenance': () => const MaintenanceScreen(
      expectedBack: '11:30 AM', onTryAgain: _noop, onScanOffline: _noop),
  'update required': () =>
      const UpdateRequiredScreen(onUpdate: _noop, onLater: _noop),
  'permission': () =>
      const PermissionNeededScreen(onTryAgain: _noop, onOpenSettings: _noop),
  'device not registered': () =>
      const DeviceNotRegisteredScreen(onRegister: _noop, onLearnMore: _noop),
  'banners': () => Scaffold(
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: const [
            OfflineBanner(pendingScans: 4, onRetry: _noop),
            SizedBox(height: 8),
            OfflineBanner(),
            SizedBox(height: 8),
            ServerErrorBanner(reference: '503-ABCD', onRetry: _noop),
          ],
        ),
      ),
};

Widget _app(Widget child,
    {required double scale, required bool rtl, bool reduced = false}) {
  return MaterialApp(
    theme: buildProductTheme(),
    home: Builder(
      builder: (context) => MediaQuery(
        data: MediaQuery.of(context).copyWith(
          textScaler: TextScaler.linear(scale),
          disableAnimations: reduced,
        ),
        child: Directionality(
          textDirection: rtl ? TextDirection.rtl : TextDirection.ltr,
          child: child,
        ),
      ),
    ),
  );
}

Future<void> _setSize(WidgetTester tester, Size size) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
}

void main() {
  testWidgets('offline retry stays visible in place while busy',
      (tester) async {
    Widget banner(OfflineBanner child) =>
        _app(Scaffold(body: child), scale: 1, rtl: false);

    await tester.pumpWidget(banner(const OfflineBanner(onRetry: _noop)));
    final retry = find.text('Retry');
    final initial = tester.getRect(retry);
    await tester.pumpWidget(banner(const OfflineBanner(busy: true)));
    expect(retry, findsOneWidget);
    expect(tester.getRect(retry), initial);
  });

  for (final screen in _screens.entries) {
    for (final size in _sizes.entries) {
      for (final scale in _scales) {
        for (final rtl in [false, true]) {
          testWidgets(
              '${screen.key} ${size.key} @${scale}x ${rtl ? 'RTL' : 'LTR'}',
              (tester) async {
            await _setSize(tester, size.value);
            await tester
                .pumpWidget(_app(screen.value(), scale: scale, rtl: rtl));
            await tester.pump(const Duration(milliseconds: 300));
            expect(tester.takeException(), isNull);
            // Scroll to the end: the actions must stay reachable.
            final scroll = find.byType(Scrollable);
            if (scroll.evaluate().isNotEmpty) {
              await tester.drag(scroll.first, const Offset(0, -2000),
                  warnIfMissed: false);
              await tester.pump(const Duration(milliseconds: 300));
            }
            expect(tester.takeException(), isNull);
          });
        }
      }
    }
  }

  testWidgets('system screen buttons are 48dp and labelled', (tester) async {
    await _setSize(tester, const Size(360, 640));
    final handle = tester.ensureSemantics();
    var primary = 0;
    var secondary = 0;
    await tester.pumpWidget(_app(
      OfflineScreen(
          onTryAgain: () => primary++, onScanOffline: () => secondary++),
      scale: 1.0,
      rtl: false,
    ));
    expect(find.text("You're offline"), findsOneWidget);
    expect(find.bySemanticsLabel('Try again'), findsOneWidget);
    final button = find.ancestor(
        of: find.text('Scan offline'), matching: find.byType(TextButton));
    expect(tester.getSize(button).height, greaterThanOrEqualTo(48));
    await tester.ensureVisible(find.text('Scan offline'));
    await tester.pump();
    await tester.tap(find.text('Try again'));
    await tester.pump();
    await tester.tap(find.text('Scan offline'));
    await tester.pump();
    expect(primary, 1);
    expect(secondary, 1);
    handle.dispose();
  });

  testWidgets('server error counts down and retries', (tester) async {
    var retries = 0;
    await tester.pumpWidget(_app(
      ServerErrorScreen(
          retryIn: const Duration(seconds: 3),
          reference: '5XX-1',
          onTryAgain: () => retries++),
      scale: 1.0,
      rtl: false,
    ));
    expect(find.text('Retrying in 3 seconds'), findsOneWidget);
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('Retrying in 2 seconds'), findsOneWidget);
    await tester.pump(const Duration(seconds: 2));
    expect(retries, 1);
    expect(find.text('Reference 5XX-1'), findsOneWidget);
  });

  testWidgets('server error with reduced motion retries once without ticking',
      (tester) async {
    var retries = 0;
    await tester.pumpWidget(_app(
      ServerErrorScreen(
          retryIn: const Duration(seconds: 5), onTryAgain: () => retries++),
      scale: 1.0,
      rtl: false,
      reduced: true,
    ));
    expect(
        find.text('Retrying automatically in about 5 seconds'), findsOneWidget);
    await tester.pump(const Duration(seconds: 2));
    expect(
        find.text('Retrying automatically in about 5 seconds'), findsOneWidget);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 1);
  });

  testWidgets('unknown route shows NotFoundScreen', (tester) async {
    final key = GlobalKey<NavigatorState>();
    await tester.pumpWidget(MaterialApp(
      navigatorKey: key,
      theme: buildProductTheme(),
      home: const Scaffold(body: Text('home')),
      onUnknownRoute: (settings) =>
          MaterialPageRoute<void>(builder: (_) => const NotFoundScreen()),
    ));
    key.currentState!.pushNamed('/nowhere');
    await tester.pumpAndSettle();
    expect(find.byType(NotFoundScreen), findsOneWidget);
    expect(find.text('This page slipped away'), findsOneWidget);
    await tester.tap(find.text('Back to Today'));
    await tester.pumpAndSettle();
    expect(find.text('home'), findsOneWidget);
  });

  group('classifySyncError', () {
    test('network failures are offline', () {
      expect(classifySyncError(const SocketException('Failed host lookup')),
          SystemIssue.offline);
      expect(classifySyncError(TimeoutException('slow')), SystemIssue.offline);
      expect(classifySyncError('ClientException: Connection refused'),
          SystemIssue.offline);
    });
    test('http statuses', () {
      expect(classifySyncError(StateError('bootstrap sync failed: 503')),
          SystemIssue.server);
      expect(classifySyncError(StateError('bootstrap sync failed: 500')),
          SystemIssue.server);
      expect(classifySyncError(StateError('bootstrap sync failed: 401')),
          SystemIssue.sessionExpired);
      expect(classifySyncError(StateError('bootstrap sync failed: 404')),
          SystemIssue.unknown);
      expect(classifySyncError(null), isNull);
    });
  });
}
