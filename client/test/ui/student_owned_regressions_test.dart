import 'dart:async';

import 'package:client/core/database/local_database.dart';
import 'package:client/core/security/student_auth_store.dart';
import 'package:client/features/student_attendance/student_attendance_page.dart';
import 'package:client/features/student_auth/student_login_page.dart';
import 'package:client/features/student_portals/student_portals_page.dart';
import 'package:client/features/student_profile/student_profile_page.dart';
import 'package:client/ui/product_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import '../support/bootstrap_fixture.dart';

Future<void> pumpPage(WidgetTester tester, Widget page) async {
  await tester.pumpWidget(MaterialApp(theme: buildProductTheme(), home: page));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 500));
}

void main() {
  testWidgets('course details reload for a changed course code',
      (tester) async {
    final db = LocalAttendanceDatabase.inMemory()
      ..applyBootstrap(sampleBootstrapPayload());
    addTearDown(db.close);
    await pumpPage(
        tester, SubjectAttendanceDetailPage(database: db, courseCode: 'DAA'));
    expect(find.text('Attendance log'), findsOneWidget);
    await pumpPage(tester,
        SubjectAttendanceDetailPage(database: db, courseCode: 'MISSING'));
    expect(find.text('Course not found'), findsOneWidget);
    expect(find.text('Attendance log'), findsNothing);
  });

  testWidgets('old portal launch does not affect a replacement URL',
      (tester) async {
    final oldLaunch = Completer<bool>();
    final oldUrl = Uri.parse('https://old.example.test');
    final newUrl = Uri.parse('https://new.example.test');
    final calls = <Uri>[];
    Future<bool> launch(Uri uri) {
      calls.add(uri);
      return uri == oldUrl ? oldLaunch.future : Future.value(true);
    }

    await pumpPage(tester,
        StudentPortalsPage(academicPortalUri: oldUrl, launcher: launch));
    await tester.tap(find.text('Academic portal').hitTestable());
    await tester.pump();
    await pumpPage(tester,
        StudentPortalsPage(academicPortalUri: newUrl, launcher: launch));
    await tester.tap(find.text('Academic portal').hitTestable());
    await tester.pump();
    oldLaunch.complete(false);
    await tester.pump();
    expect(calls, [oldUrl, newUrl]);
    expect(find.textContaining('could not be opened'), findsNothing);
  });

  testWidgets('password form ignores a duplicate submission before rebuild',
      (tester) async {
    final pending = Completer<void>();
    var calls = 0;
    await pumpPage(
      tester,
      Scaffold(
        body: CreatePasswordForm(
          onSubmit: (_) {
            calls++;
            return pending.future;
          },
          onDone: () {},
        ),
      ),
    );
    final fields = find.byType(TextField);
    await tester.enterText(fields.first, 'Synthetic-Password9');
    await tester.enterText(fields.last, 'Synthetic-Password9');
    await tester.ensureVisible(find.text('Set password'));
    await tester.pump();
    final submit = find.text('Set password').hitTestable();
    await tester.tap(submit);
    await tester.tap(submit);
    expect(calls, 1);
    await tester.pumpWidget(const SizedBox.shrink());
    pending.complete();
    await tester.pump();
  });

  testWidgets('login ignores repeat taps and a response after unmount',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    final db = LocalAttendanceDatabase.inMemory();
    addTearDown(db.close);
    final response = Completer<http.Response>();
    var requests = 0;
    var completions = 0;
    await http.runWithClient(() async {
      await pumpPage(
        tester,
        StudentLoginPage(
          database: db,
          authStore: StudentAuthStore(),
          onLoginComplete: () => completions++,
        ),
      );
      final fields = find.byType(TextField);
      await tester.enterText(fields.first, '24155001');
      await tester.enterText(fields.last, 'Synthetic-Password9');
      final submit = find.text('Sign in');
      await tester.ensureVisible(submit);
      await tester.pump();
      await tester.tap(submit.hitTestable());
      await tester.tap(submit.hitTestable());
      await tester.pump();
      expect(requests, 1);
      await tester.pumpWidget(const SizedBox.shrink());
      response.complete(http.Response(
        '{"access_token":"synthetic","id":"student","roll_number":"24155001",'
        '"must_change_password":true}',
        200,
      ));
      await tester.pump();
      expect(completions, 0);
      expect(tester.takeException(), isNull);
    },
        () => MockClient((request) {
              expect(request.url.path, '/api/v1/student/auth/login');
              requests++;
              return response.future;
            }));
  });

  testWidgets('profile reports a rejected clipboard write', (tester) async {
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        throw PlatformException(code: 'synthetic-denial');
      }
      return null;
    });
    addTearDown(() =>
        messenger.setMockMethodCallHandler(SystemChannels.platform, null));
    final db = LocalAttendanceDatabase.inMemory()
      ..applyBootstrap(sampleBootstrapPayload());
    addTearDown(db.close);
    await pumpPage(tester, StudentProfilePage(database: db));
    await tester.tap(find.text('Account').hitTestable());
    await tester.pumpAndSettle();
    final copy = find.byTooltip('Copy Roll number');
    await tester.ensureVisible(copy);
    await tester.tap(copy.hitTestable());
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(find.text('Could not copy Roll number'), findsOneWidget);
  });

  testWidgets('profile sheet can be closed by touch at 280px and 2x text',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(280, 653);
    addTearDown(tester.view.reset);
    final db = LocalAttendanceDatabase.inMemory()
      ..applyBootstrap(sampleBootstrapPayload());
    addTearDown(db.close);
    await tester.pumpWidget(MaterialApp(
      theme: buildProductTheme(),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(
          textScaler: const TextScaler.linear(2),
        ),
        child: child!,
      ),
      home: StudentProfilePage(database: db),
    ));
    await tester.pumpAndSettle();
    final notifications = find.text('Notifications');
    await tester.ensureVisible(notifications);
    await tester.pumpAndSettle();
    await tester.tap(notifications.hitTestable());
    await tester.pumpAndSettle();
    final close = find.text('Close');
    await tester.ensureVisible(close);
    await tester.pumpAndSettle();
    await tester.tap(close.hitTestable());
    await tester.pumpAndSettle();
    expect(close, findsNothing);
    expect(tester.takeException(), isNull);
  });
}
