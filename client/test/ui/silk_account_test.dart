// Midnight Silk account screens: sign in, create password, profile, device,
// transfer, activation scanner and portals. Every state at every required
// size x text scale x direction, long-string fixtures, keyboard-open checks,
// 48dp targets, semantics and reduced motion.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:client/core/database/local_database.dart';
import 'package:client/core/sync/bootstrap_models.dart';
import 'package:client/features/device_security/device_screen.dart';
import 'package:client/features/device_security/device_transfer_page.dart';
import 'package:client/features/student_auth/student_login_page.dart';
import 'package:client/features/student_portals/student_portals_page.dart';
import 'package:client/features/student_profile/student_profile_page.dart';
import 'package:client/ui/product_theme.dart';
import 'package:client/ui/silk/silk.dart';
import 'package:client/ui/silk/silk_extra_b.dart';

import '../support/bootstrap_fixture.dart';

const _sizes = <String, Size>{
  '280x653': Size(280, 653),
  '360x640': Size(360, 640),
  '390x844': Size(390, 844),
  '430x932': Size(430, 932),
  '768x1024': Size(768, 1024),
  '844x390': Size(844, 390),
  '1280x800': Size(1280, 800),
};
const _scales = <double>[0.85, 1.0, 1.3, 2.0];

const _long80 =
    'Maximilian-Alexander Bartholomew Fitzgerald-Montgomery Venkataraman Subramaniam-Iyer III';
final _error300 = List.generate(12,
        (i) => 'Request ${i + 1} failed with a very long diagnostic message.')
    .join(' ');

BootstrapSyncPayload _longPayload() {
  final b = sampleBootstrapPayload();
  return BootstrapSyncPayload(
    syncVersion: b.syncVersion,
    serverTime: b.serverTime,
    student: StudentDto(
      id: b.student.id,
      rollNumber: '123456789012',
      institutionalEmail: b.student.institutionalEmail,
      displayName: _long80,
    ),
    academicTerms: b.academicTerms,
    sections: [
      for (final s in b.sections)
        SectionDto(
            id: s.id, academicTermId: s.academicTermId, code: 'S-${'X' * 60}'),
    ],
    courses: b.courses,
    courseOfferings: b.courseOfferings,
    enrollments: b.enrollments,
    faculty: b.faculty,
    facultyAssignments: b.facultyAssignments,
    timetableEntries: b.timetableEntries,
    attendanceSessions: b.attendanceSessions,
    attendanceRecords: b.attendanceRecords,
    cursor: b.cursor,
  );
}

DeviceRegistrationProjection _projection({String status = 'ACTIVE'}) =>
    DeviceRegistrationProjection(
      deviceRegistrationId: 'reg-1',
      studentId: 's-1',
      status: status,
      keyFingerprint: 'ab' * 32,
      platform: 'Android ${'Pixel-Pro-Max-Ultra-' * 4}',
      displayLabel: _long80,
      lastVerifiedAt: '2026-08-18T10:00:00Z ${'x' * 60}',
      serverVersion: 3,
    );

Future<void> _pump(
  WidgetTester tester, {
  required Widget home,
  Size size = const Size(390, 844),
  double scale = 1,
  bool rtl = false,
  bool reduceMotion = false,
}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    theme: buildProductTheme(),
    builder: (context, child) => MediaQuery(
      data: MediaQuery.of(context).copyWith(
          textScaler: TextScaler.linear(scale),
          disableAnimations: reduceMotion),
      child: Directionality(
        textDirection: rtl ? TextDirection.rtl : TextDirection.ltr,
        child: child!,
      ),
    ),
    home: home,
  ));
  await tester.pump(const Duration(milliseconds: 300));
}

LocalAttendanceDatabase _db(WidgetTester t, {BootstrapSyncPayload? payload}) {
  final db = LocalAttendanceDatabase.inMemory();
  addTearDown(db.close);
  if (payload != null) db.applyBootstrap(payload);
  return db;
}

StudentLoginView _login({
  String roll = '',
  LoginProblem? problem,
  bool submitting = false,
  String? rollError,
}) =>
    StudentLoginView(
      rollController: TextEditingController(text: roll),
      passwordController: TextEditingController(text: 'secret'),
      obscurePassword: true,
      onToggleObscure: () {},
      submitting: submitting,
      rollError: rollError,
      problem: problem,
      onSubmit: () {},
    );

/// Every screen/state under test, by name.
Map<String, Widget Function(WidgetTester)> _screens() => {
      'login idle': (_) => _login(),
      'login wrong attempts': (_) => _login(
          roll: '1' * 80,
          problem:
              LoginProblem.classify('Invalid credentials. 2 attempts left')),
      'login locked': (_) => _login(
          problem: LoginProblem.classify('Account locked for 15 minutes')),
      'login offline': (_) => _login(
          problem: LoginProblem.classify('SocketException: host lookup')),
      'login server 300': (_) =>
          _login(problem: LoginProblem.classify('HTTP 503 server $_error300')),
      'login submitting': (_) => _login(roll: '90010001', submitting: true),
      'login validation': (_) =>
          _login(rollError: LoginValidation.rollProblem('abc')),
      'password form': (_) => Material(
            color: ProductColors.surfaceElevated,
            child: SafeArea(
                child:
                    CreatePasswordForm(onSubmit: (_) async {}, onDone: () {})),
          ),
      'profile': (t) => StudentProfilePage(
          database: _db(t, payload: sampleBootstrapPayload())),
      'profile long': (t) =>
          StudentProfilePage(database: _db(t, payload: _longPayload())),
      'profile empty': (t) => StudentProfilePage(database: _db(t)),
      for (final kind in DeviceViewKind.values)
        'device ${kind.name}': (_) => SilkScaffold(
              appBar: silkAppBar('Attendance Device'),
              body: DeviceStatusView(
                kind: kind,
                projection:
                    kind == DeviceViewKind.notRegistered ? null : _projection(),
                notice: _error300,
                error: _error300,
                activity: kind == DeviceViewKind.pendingVerification
                    ? 'Verifying this phone'
                    : null,
                busy: kind == DeviceViewKind.pendingVerification,
                onRegister: () {},
                onVerify: () {},
                onRelink: () {},
                onTransfer: () {},
                onRetry: () {},
              ),
            ),
      for (final stage in TransferStage.values)
        'transfer ${stage.name}': (_) => SilkScaffold(
            body:
                DeviceTransferView(stage: stage, onScan: () {}, onBack: () {})),
      for (final phase in ScannerPhase.values)
        'scanner ${phase.name}': (_) => ActivationScannerView(
              phase: phase,
              message: _error300,
              camera: const ColoredBox(color: Colors.black12),
              onClose: () {},
              onRetry: () {},
            ),
      'portals none': (_) => const StudentPortalsPage(),
      'portals ready': (_) => StudentPortalsPage(
            academicPortalUri: Uri.parse(
                'https://academic.${'very-long-host-' * 6}example.edu/portal'),
            learningPortalUri: Uri.parse('https://lms.example.edu'),
            launcher: (_) async => false,
          ),
    };

void main() {
  group('overflow matrix', () {
    for (final screen in _screens().entries) {
      for (final size in _sizes.entries) {
        for (final scale in _scales) {
          for (final rtl in [false, true]) {
            if (rtl && scale != 1.0 && scale != 2.0) continue;
            testWidgets(
                '${screen.key} | ${size.key} @${scale}x ${rtl ? 'RTL' : 'LTR'}',
                (tester) async {
              await _pump(tester,
                  home: screen.value(tester),
                  size: size.value,
                  scale: scale,
                  rtl: rtl);
              expect(tester.takeException(), isNull);
            });
          }
        }
      }
    }
  });

  group('sign in', () {
    testWidgets('shows the approved copy and actions', (tester) async {
      await _pump(tester, home: _login());
      expect(find.text('Attendance that stays with you.'), findsOneWidget);
      expect(find.text('Roll number'), findsOneWidget);
      expect(find.text('Password'), findsOneWidget);
      expect(find.text('Sign in'), findsOneWidget);
      expect(find.text('Trouble signing in?'), findsOneWidget);
      expect(find.byType(JadeButton), findsOneWidget);
    });

    testWidgets('roll number field is numeric', (tester) async {
      await _pump(tester, home: _login());
      final field = tester.widget<TextField>(find.byType(TextField).first);
      expect(field.keyboardType, TextInputType.number);
    });

    testWidgets('show/hide toggle is a 48dp target with a label',
        (tester) async {
      await _pump(tester, home: _login());
      final toggle = find.byTooltip('Show password');
      expect(toggle, findsOneWidget);
      final size = tester.getSize(toggle);
      expect(size.width, greaterThanOrEqualTo(48));
      expect(size.height, greaterThanOrEqualTo(48));
    });

    testWidgets('attempts left and lockout appear inline', (tester) async {
      await _pump(tester,
          home: _login(
              problem: LoginProblem.classify(
                  'Invalid credentials. 3 attempts left')));
      expect(find.textContaining('3 attempts left'), findsOneWidget);
      await _pump(tester,
          home: _login(
              problem: LoginProblem.classify('Account locked for 1 minute')));
      expect(find.textContaining('Try again in 1 minute'), findsOneWidget);
      await tester.pump(const Duration(minutes: 1, seconds: 1));
      expect(find.text('You can try signing in again now.'), findsOneWidget);
    });

    testWidgets('busy state announces progress and blocks input',
        (tester) async {
      await _pump(tester, home: _login(submitting: true));
      expect(find.text('Signing in'), findsOneWidget);
      expect(find.bySemanticsLabel('Signing in, in progress'), findsOneWidget);
      expect(tester.widget<TextField>(find.byType(TextField).first).enabled,
          isFalse);
    });

    testWidgets('trouble signing in opens the help sheet', (tester) async {
      await _pump(tester, home: _login());
      await tester.tap(find.text('Trouble signing in?'));
      await tester.pumpAndSettle();
      expect(find.text('Got it'), findsOneWidget);
      await tester.tap(find.text('Got it'));
      await tester.pumpAndSettle();
      expect(find.text('Got it'), findsNothing);
    });

    for (final (size, keyboard) in [
      (const Size(280, 653), 300.0),
      (const Size(390, 844), 336.0),
      (const Size(844, 390), 200.0),
    ]) {
      testWidgets('keyboard open ${size.width}x${size.height}: card rises',
          (tester) async {
        await _pump(tester,
            home: _login(problem: LoginProblem.classify('Invalid credentials')),
            size: size,
            scale: 1.3);
        for (final i in [0, 1]) {
          await tester.ensureVisible(find.byType(TextField).at(i));
          await tester.pump();
          await tester.tap(find.byType(TextField).at(i));
          await tester.pump(const Duration(milliseconds: 200));
          tester.view.viewInsets = FakeViewPadding(bottom: keyboard * 2);
          await tester.pump(const Duration(milliseconds: 600));
          expect(tester.takeException(), isNull);
          final rect = tester.getRect(find.byType(TextField).at(i));
          expect(rect.bottom, lessThanOrEqualTo(size.height - keyboard + 1));
          tester.view.viewInsets = FakeViewPadding.zero;
          await tester.pump(const Duration(milliseconds: 300));
        }
      });
    }
  });

  group('create password', () {
    testWidgets('silk meter and jade checks follow input', (tester) async {
      await _pump(tester, home: _screens()['password form']!(tester));
      expect(find.byType(SilkStrengthMeter), findsOneWidget);
      expect(find.bySemanticsLabel('Password strength: Enter a password'),
          findsOneWidget);
      await tester.enterText(
          find.byType(TextField).first, 'CorrectHorse-Battery9!');
      await tester.enterText(
          find.byType(TextField).last, 'CorrectHorse-Battery9!');
      await tester.pump();
      expect(
          find.bySemanticsLabel('Password strength: Strong'), findsOneWidget);
      expect(
          find.bySemanticsLabel('Both passwords match, met'), findsOneWidget);
    });
  });

  group('profile', () {
    testWidgets('hero shows initials and roll · section', (tester) async {
      await _pump(tester,
          home: StudentProfilePage(
              database: _db(tester, payload: sampleBootstrapPayload())));
      expect(find.text('AM'), findsOneWidget);
      expect(find.textContaining('DEV24155001 · '), findsOneWidget);
      for (final label in ['Security', 'Data', 'Support']) {
        expect(find.text(label), findsOneWidget);
      }
    });

    testWidgets('rows expand inline and report expanded state', (tester) async {
      await _pump(tester,
          home: StudentProfilePage(
              database: _db(tester, payload: sampleBootstrapPayload())));
      await tester.tap(find.text('Account'));
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('Name'), findsOneWidget);
      await tester.tap(find.text('Account'));
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('Name'), findsNothing);
    });

    testWidgets('reduced motion still works', (tester) async {
      await _pump(tester,
          reduceMotion: true,
          home: StudentProfilePage(
              database: _db(tester, payload: sampleBootstrapPayload())));
      await tester.tap(find.text('Synchronization'));
      await tester.pump();
      expect(find.text('Waiting to upload'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('rows are at least 48dp tall', (tester) async {
      await _pump(tester,
          home: StudentProfilePage(
              database: _db(tester, payload: sampleBootstrapPayload())));
      for (final row
          in tester.widgetList<SilkListRow>(find.byType(SilkListRow))) {
        final size = tester.getSize(find.byWidget(row));
        expect(size.height, greaterThanOrEqualTo(48));
      }
    });
  });

  group('device', () {
    testWidgets('hero mood follows state', (tester) async {
      for (final (kind, mood) in [
        (DeviceViewKind.active, SilkMood.calm),
        (DeviceViewKind.pendingVerification, SilkMood.warning),
        (DeviceViewKind.revoked, SilkMood.danger),
        (DeviceViewKind.blocked, SilkMood.danger),
      ]) {
        await _pump(tester,
            home: SilkScaffold(body: DeviceStatusView(kind: kind)));
        expect(tester.widget<SilkIconBadge>(find.byType(SilkIconBadge)).mood,
            mood);
      }
    });

    testWidgets('relink is destructive and separated', (tester) async {
      await _pump(tester,
          home: SilkScaffold(
              body: DeviceStatusView(
                  kind: DeviceViewKind.active,
                  projection: _projection(),
                  onRelink: () {},
                  onTransfer: () {})));
      final relink = tester.widget<SilkOutlineButton>(find.ancestor(
          of: find.text('Relink lost or reinstalled phone'),
          matching: find.byType(SilkOutlineButton)));
      expect(relink.destructive, isTrue);
      expect(find.text('Changing phones'), findsOneWidget);
    });

    testWidgets('relink in progress shows numbered steps', (tester) async {
      await _pump(tester,
          home: SilkScaffold(
              body: DeviceStatusView(
                  kind: DeviceViewKind.relinkInProgress,
                  projection: _projection(status: 'PENDING_REPLACEMENT'))));
      expect(find.byType(SilkStepTimeline), findsOneWidget);
      expect(find.text('2'), findsOneWidget);
    });
  });

  group('transfer and scanner', () {
    testWidgets('scanner chrome: brackets, round close, help card',
        (tester) async {
      await _pump(tester,
          home: ActivationScannerView(
              phase: ScannerPhase.ready,
              camera: const ColoredBox(color: Colors.black),
              onClose: () {}));
      expect(find.byType(SilkScanFrame), findsOneWidget);
      expect(find.byType(SilkRoundButton), findsOneWidget);
      expect(find.bySemanticsLabel('Close'), findsOneWidget);
      expect(
          find.text('Scan the short-lived QR shown by ICT.'), findsOneWidget);
      expect(tester.getSize(find.byType(SilkRoundButton)).width,
          greaterThanOrEqualTo(48));
    });

    testWidgets('blocked transfer shows a blocked step', (tester) async {
      await _pump(tester,
          home: const SilkScaffold(
              body: DeviceTransferView(stage: TransferStage.blocked)));
      expect(find.text('Switch blocked'), findsOneWidget);
      expect(find.byIcon(Icons.close_rounded), findsOneWidget);
    });
  });

  group('portals', () {
    testWidgets('tiles show pill, host and help sheet', (tester) async {
      await _pump(tester,
          home: StudentPortalsPage(
              academicPortalUri: Uri.parse('https://academic.example.edu')));
      expect(find.text('Ready'), findsOneWidget);
      expect(find.text('Not set up'), findsOneWidget);
      expect(find.text('academic.example.edu'), findsOneWidget);
      await tester.tap(find.byTooltip('About services'));
      await tester.pumpAndSettle();
      expect(find.text('About institution services'), findsOneWidget);
    });
  });
}
