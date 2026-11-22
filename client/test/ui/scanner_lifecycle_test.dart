import 'dart:async';

import 'package:client/core/database/local_database.dart';
import 'package:client/core/security/device_crypto.dart';
import 'package:client/core/security/device_registration_service.dart';
import 'package:client/core/security/secure_device_key_store.dart';
import 'package:client/core/security/student_auth_store.dart';
import 'package:client/features/device_security/device_transfer_page.dart';
import 'package:client/features/student_scan/student_scan_page.dart';
import 'package:client/ui/product_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../support/bootstrap_fixture.dart';

class _FakeCamera extends MobileScannerPlatform {
  final torchEvents = StreamController<TorchState>.broadcast();
  int starts = 0;
  int torchRequests = 0;
  bool failNextStop = false;
  bool denyNextStart = false;

  @override
  Stream<BarcodeCapture?> get barcodesStream => const Stream.empty();

  @override
  Stream<TorchState> get torchStateStream => torchEvents.stream;

  @override
  Stream<double> get zoomScaleStateStream => const Stream.empty();

  @override
  Widget buildCameraView() => const ColoredBox(color: Colors.black);

  @override
  Future<MobileScannerViewAttributes> start(StartOptions options) async {
    starts++;
    if (denyNextStart) {
      denyNextStart = false;
      throw const MobileScannerException(
        errorCode: MobileScannerErrorCode.permissionDenied,
      );
    }
    return const MobileScannerViewAttributes(
      cameraDirection: CameraFacing.back,
      currentTorchMode: TorchState.off,
      size: Size(640, 480),
    );
  }

  @override
  Future<void> stop() async {
    if (failNextStop) {
      failNextStop = false;
      throw StateError('Synthetic camera stop failure');
    }
  }

  @override
  Future<void> toggleTorch() async => torchRequests++;

  @override
  Future<void> dispose() async {}
}

void main() {
  late _FakeCamera camera;
  late LocalAttendanceDatabase database;

  setUp(() {
    final original = MobileScannerPlatform.instance;
    camera = _FakeCamera();
    MobileScannerPlatform.instance = camera;
    database = LocalAttendanceDatabase.inMemory()
      ..applyBootstrap(sampleBootstrapPayload());
    addTearDown(() async {
      MobileScannerPlatform.instance = original;
      await camera.torchEvents.close();
      database.close();
    });
  });

  testWidgets('activation scanner recovers from denied access and failed stop',
      (tester) async {
    final keyStore = SecureStorageDeviceKeyStore();
    var activationRequests = 0;
    camera.denyNextStart = true;
    await tester.pumpWidget(MaterialApp(
      theme: buildProductTheme(),
      home: DeviceTransferPage(
        database: database,
        keyStore: keyStore,
        service: DeviceRegistrationService(
          database: database,
          keyStore: keyStore,
          baseUri: Uri.parse('https://example.invalid'),
          authStore: StudentAuthStore(),
          client: MockClient((_) async {
            activationRequests++;
            throw StateError('Unexpected activation request');
          }),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    final open = find.text('Scan ICT activation QR');
    await tester.scrollUntilVisible(open, 180);
    await tester.pumpAndSettle();
    await tester.tap(open);
    await tester.pumpAndSettle();

    expect(find.text('Camera access needed'), findsOneWidget);
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Point at the ICT QR'), findsOneWidget);
    expect(camera.starts, 2);

    camera.failNextStop = true;
    tester.widget<MobileScanner>(find.byType(MobileScanner)).onDetect!(
      const BarcodeCapture(barcodes: [Barcode(rawValue: 'synthetic-qr')]),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(camera.starts, 3);
    expect(activationRequests, 0);
    expect(find.text('Activating'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('attendance torch shows the state reported by the camera',
      (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: buildProductTheme(),
      home: StudentScanPage(
        database: database,
        keyStore: InMemoryDeviceKeyStore(),
      ),
    ));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Scan attendance QR'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    expect(tester.takeException(), isNull);

    await tester.tap(find.byTooltip('Turn torch on'));
    await tester.pump();
    expect(camera.torchRequests, 1);
    expect(find.byTooltip('Turn torch on'), findsOneWidget);
    camera.torchEvents.add(TorchState.on);
    await tester.pump();
    expect(find.byTooltip('Turn torch off'), findsOneWidget);
    camera.torchEvents.add(TorchState.off);
    await tester.pump();
    expect(find.byTooltip('Turn torch on'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
