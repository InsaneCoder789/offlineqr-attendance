import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../../core/database/local_database.dart';
import '../../core/security/device_registration_service.dart';
import '../../core/security/secure_device_key_store.dart';
import '../../ui/dark_kit_extra_b.dart';
import '../../ui/product_theme.dart';
import '../../ui/responsive.dart';
import '../../ui/silk/silk.dart';
import '../../ui/silk/silk_extra_a.dart' show SilkOnMedia;
import '../../ui/silk/silk_extra_b.dart';

/// Where the switch stands, derived from the local device projection.
enum TransferStage { start, awaitingIct, blocked, complete }

TransferStage transferStageFor(DeviceRegistrationProjection? projection) {
  if (projection == null) return TransferStage.start;
  final status = projection.status.toUpperCase();
  if (status.contains('REVOK') || status.contains('BLOCK')) {
    return TransferStage.blocked;
  }
  if (status == 'ACTIVE') return TransferStage.complete;
  return TransferStage.awaitingIct;
}

/// A device-bound private key must never be exported through a QR code.
/// Switching devices is created by the new phone and approved by ICT.
class DeviceTransferPage extends StatelessWidget {
  const DeviceTransferPage({
    super.key,
    required this.database,
    required this.keyStore,
    required this.service,
  });

  final LocalAttendanceDatabase database;
  final SecureStorageDeviceKeyStore keyStore;
  final DeviceRegistrationService service;

  @override
  Widget build(BuildContext context) {
    final stage = transferStageFor(database.getDeviceProjection());
    return SilkScaffold(
      mood: stage == TransferStage.blocked ? SilkMood.danger : SilkMood.calm,
      intensity: 0.7,
      appBar: silkAppBar('Switch Attendance Device'),
      body: SafeArea(
        top: false,
        child: DeviceTransferView(
          stage: stage,
          onScan: () async {
            final student = database.getCurrentStudent();
            if (student == null) return;
            final completed = await Navigator.of(context).push<bool>(
              MaterialPageRoute(
                fullscreenDialog: true,
                builder: (_) => _DeviceActivationScanner(
                  studentId: student.id,
                  service: service,
                ),
              ),
            );
            if (completed == true && context.mounted) {
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(
                    content: Text(
                        'This phone is now your active attendance device.')),
              );
              Navigator.of(context).pop();
            }
          },
          onBack: () => Navigator.of(context).pop(),
        ),
      ),
    );
  }
}

/// Presentation of the transfer page for a given [TransferStage].
class DeviceTransferView extends StatelessWidget {
  const DeviceTransferView({
    super.key,
    required this.stage,
    this.onScan,
    this.onBack,
  });

  final TransferStage stage;
  final VoidCallback? onScan;
  final VoidCallback? onBack;

  List<SilkStep> get _steps {
    const titles = [
      'Open OfflineQR on the new phone',
      'Create a replacement request',
      'Wait for ICT approval',
    ];
    const bodies = [
      'Sign in with the same Institution account and choose Relink Lost or Reinstalled Phone.',
      'The new device creates a fresh protected key and submits its make, model, OS, and physical-device signal for review.',
      'ICT checks the device history, approves the request, then displays a five-minute activation QR. Scan it on this new phone to complete the switch.',
    ];
    const d = SilkStepState.done;
    final states = switch (stage) {
      TransferStage.start => const [
          SilkStepState.current,
          SilkStepState.pending,
          SilkStepState.pending
        ],
      TransferStage.awaitingIct => const [d, d, SilkStepState.current],
      TransferStage.blocked => const [d, d, SilkStepState.blocked],
      TransferStage.complete => const [d, d, d],
    };
    return [
      for (var i = 0; i < 3; i++)
        SilkStep(title: titles[i], body: bodies[i], state: states[i]),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return AdaptivePage(
      children: [
        const SizedBox(height: ProductSpacing.x2),
        FadeSlideIn(
          child: SatinCard(
            radius: 28,
            glow: ProductColors.brandPrimary,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const SilkIconBadge(
                    icon: Icons.admin_panel_settings_outlined, size: 72),
                const SizedBox(height: ProductSpacing.x5),
                Semantics(
                  header: true,
                  child: Text('ICT-approved device switch',
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.headlineSmall?.copyWith(
                          fontWeight: FontWeight.w700, letterSpacing: -0.5)),
                ),
                const SizedBox(height: ProductSpacing.x2),
                Text(
                  'Attendance credentials are bound to this phone and are never copied through a QR code. A new phone creates its own key, then ICT reviews the request before the old device is revoked.',
                  style: theme.textTheme.bodyMedium?.copyWith(fontSize: 14.5),
                ),
              ],
            ),
          ),
        ),
        if (stage == TransferStage.blocked) ...[
          const SizedBox(height: ProductSpacing.x4),
          const SilkNotice(
            title: 'Switch blocked',
            message:
                'This phone is revoked or blocked. Contact ICT before trying to activate it again.',
            icon: Icons.block_rounded,
          ),
        ],
        if (stage == TransferStage.complete) ...[
          const SizedBox(height: ProductSpacing.x4),
          const SilkNotice(
            title: 'This phone is active',
            message: 'This phone is already your attendance device.',
            mood: SilkMood.calm,
          ),
        ],
        const SizedBox(height: ProductSpacing.x5),
        const SilkSectionLabel('How it works'),
        FadeSlideIn(
          index: 1,
          child: SatinCard(radius: 24, child: SilkStepTimeline(steps: _steps)),
        ),
        const SizedBox(height: ProductSpacing.x6),
        JadeButton(
          onPressed: onScan,
          icon: Icons.qr_code_scanner_rounded,
          label: 'Scan ICT activation QR',
        ),
        const SizedBox(height: ProductSpacing.x3),
        SilkOutlineButton(
          onPressed: onBack,
          icon: Directionality.of(context) == TextDirection.rtl
              ? Icons.arrow_forward_rounded
              : Icons.arrow_back_rounded,
          label: 'Back to device security',
        ),
      ],
    );
  }
}

/// What the scanner screen is doing right now.
enum ScannerPhase {
  starting,
  ready,
  processing,
  success,
  permissionDenied,
  unsupported,
  cameraError,
  invalidQr,
}

const String _scanPrompt = 'Scan the short-lived QR shown by ICT.';

/// Presentation of the activation scanner. The live camera is injected as
/// [camera] so every phase can be built without a platform camera.
class ActivationScannerView extends StatelessWidget {
  const ActivationScannerView({
    super.key,
    required this.phase,
    required this.camera,
    this.message,
    this.onClose,
    this.onRetry,
  });

  final ScannerPhase phase;
  final Widget camera;

  /// Detail for [ScannerPhase.invalidQr] / [ScannerPhase.cameraError].
  final String? message;
  final VoidCallback? onClose;
  final VoidCallback? onRetry;

  bool get _blocking =>
      phase == ScannerPhase.permissionDenied ||
      phase == ScannerPhase.unsupported ||
      phase == ScannerPhase.cameraError;

  @override
  Widget build(BuildContext context) {
    final body = Stack(
      children: [
        Positioned.fill(
          child: Visibility(
            visible: !_blocking,
            maintainState: true,
            child: camera,
          ),
        ),
        if (_blocking)
          Positioned.fill(
            child: SilkBackground(
              mood: phase == ScannerPhase.unsupported
                  ? SilkMood.warning
                  : SilkMood.danger,
              child: const SizedBox.expand(),
            ),
          ),
        if (!_blocking)
          // Soft vignette so the chrome stays legible over any camera image.
          const Positioned.fill(
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: RadialGradient(
                    radius: 1.1,
                    colors: [Color(0x00000000), Color(0x99000000)],
                  ),
                ),
              ),
            ),
          ),
        if (!_blocking)
          Positioned.fill(
            child: IgnorePointer(
              child: LayoutBuilder(
                builder: (context, c) {
                  final side =
                      (c.biggest.shortestSide * 0.62).clamp(120.0, 300.0);
                  final color = switch (phase) {
                    // Bright tones read over the live camera feed.
                    ScannerPhase.success => const Color(0xFF5CD69A),
                    ScannerPhase.invalidQr => SilkPalette.coral,
                    _ => SilkPalette.accentFor(SilkMood.calm),
                  };
                  return Align(
                    alignment: const Alignment(0, -0.35),
                    child: SilkScanFrame(size: side, color: color),
                  );
                },
              ),
            ),
          ),
        SafeArea(
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(
                    ProductSpacing.x4, ProductSpacing.x3, ProductSpacing.x4, 0),
                child: SilkOnMedia(
                  enabled: !_blocking,
                  child: Row(
                    children: [
                      SilkRoundButton(
                        icon: Icons.close_rounded,
                        tooltip: 'Close',
                        onPressed: onClose,
                      ),
                    ],
                  ),
                ),
              ),
              Expanded(
                child: _blocking
                    ? Center(
                        child: SingleChildScrollView(
                          padding: const EdgeInsets.all(ProductSpacing.x5),
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 440),
                            child: _blockingView(context),
                          ),
                        ),
                      )
                    : Align(
                        alignment: Alignment.bottomCenter,
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 560),
                          child: _StatusPanel(phase: phase, message: message),
                        ),
                      ),
              ),
            ],
          ),
        ),
      ],
    );
    return Scaffold(backgroundColor: Colors.black, body: body);
  }

  Widget _blockingView(BuildContext context) {
    final (
      IconData icon,
      SilkMood mood,
      String title,
      String text,
      bool retry
    ) = switch (phase) {
      ScannerPhase.permissionDenied => (
          Icons.no_photography_outlined,
          SilkMood.danger,
          'Camera access needed',
          'Allow camera access for OfflineQR in your phone settings, then try again.',
          true,
        ),
      ScannerPhase.unsupported => (
          Icons.videocam_off_outlined,
          SilkMood.warning,
          'Scanning not supported',
          'This device has no usable camera. Ask ICT for another way to activate this phone.',
          false,
        ),
      _ => (
          Icons.error_outline_rounded,
          SilkMood.danger,
          'Camera problem',
          message ?? 'The camera could not start.',
          true,
        ),
    };
    final t = Theme.of(context).textTheme;
    return Semantics(
      liveRegion: true,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          SilkIconBadge(icon: icon, mood: mood, size: 104),
          const SizedBox(height: ProductSpacing.x8),
          Text(title,
              textAlign: TextAlign.center,
              style: t.headlineSmall?.copyWith(fontWeight: FontWeight.w700)),
          const SizedBox(height: ProductSpacing.x3),
          Text(text,
              textAlign: TextAlign.center,
              style: t.bodyMedium?.copyWith(fontSize: 15, height: 1.5)),
          if (retry) ...[
            const SizedBox(height: ProductSpacing.x6),
            JadeButton(label: 'Try again', onPressed: onRetry),
          ],
          const SizedBox(height: ProductSpacing.x2),
          SilkTextAction(label: 'Close', onPressed: onClose),
        ],
      ),
    );
  }
}

class _StatusPanel extends StatelessWidget {
  const _StatusPanel({required this.phase, this.message});

  final ScannerPhase phase;
  final String? message;

  @override
  Widget build(BuildContext context) {
    final (SilkMood mood, String title, String text) = switch (phase) {
      ScannerPhase.starting => (
          SilkMood.calm,
          'Starting the camera',
          'Starting the camera...'
        ),
      ScannerPhase.processing => (
          SilkMood.calm,
          'Activating',
          'Activating this phone securely...'
        ),
      ScannerPhase.success => (
          SilkMood.calm,
          'Done',
          'This phone is now your attendance device.'
        ),
      ScannerPhase.invalidQr => (
          SilkMood.danger,
          'Try another code',
          message ?? 'That QR code is not valid. Ask ICT to show a new one.'
        ),
      _ => (SilkMood.calm, 'Point at the ICT QR', _scanPrompt),
    };
    final busy =
        phase == ScannerPhase.processing || phase == ScannerPhase.starting;
    final dot = SilkPalette.accentFor(mood);
    final t = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.all(ProductSpacing.x4),
      child: ConstrainedBox(
        constraints:
            BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.42),
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(28),
          ),
          child: SatinCard(
            radius: 28,
            child: Semantics(
              liveRegion: true,
              container: true,
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        if (busy)
                          const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        else
                          Container(
                            width: 10,
                            height: 10,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: dot,
                              boxShadow: [
                                BoxShadow(color: dot, blurRadius: 12)
                              ],
                            ),
                          ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(title,
                              style: t.titleMedium?.copyWith(fontSize: 18)),
                        ),
                      ],
                    ),
                    const SizedBox(height: ProductSpacing.x2),
                    Text(
                      text,
                      style: t.bodyMedium?.copyWith(
                          fontSize: 14,
                          height: 1.5,
                          color: mood == SilkMood.danger
                              ? SilkPalette.coralText
                              : ProductColors.textSecondary),
                    ),
                    if (phase == ScannerPhase.ready) ...[
                      const SizedBox(height: ProductSpacing.x3),
                      const Wrap(
                        spacing: ProductSpacing.x2,
                        runSpacing: ProductSpacing.x2,
                        children: [
                          SilkPill(label: 'Valid for 5 minutes'),
                          SilkPill(
                              label: 'Key stays on this phone', subtle: true),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _DeviceActivationScanner extends StatefulWidget {
  const _DeviceActivationScanner(
      {required this.studentId, required this.service});

  final String studentId;
  final DeviceRegistrationService service;

  @override
  State<_DeviceActivationScanner> createState() =>
      _DeviceActivationScannerState();
}

class _DeviceActivationScannerState extends State<_DeviceActivationScanner> {
  final controller = MobileScannerController(
    autoStart: false,
    detectionSpeed: DetectionSpeed.noDuplicates,
    formats: const [BarcodeFormat.qrCode],
  );
  bool processing = false;
  bool succeeded = false;
  String? failure;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _restart();
    });
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  Future<void> _consume(String raw) async {
    if (!mounted || processing || ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    setState(() {
      processing = true;
      failure = null;
    });
    try {
      await controller.stop();
    } catch (_) {
      await _recover(
          'The camera was interrupted. Point it at the ICT QR again.');
      return;
    }
    if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
    try {
      await widget.service.consumeReplacementActivation(
        studentId: widget.studentId,
        qrPayload: raw,
      );
      if (!mounted) return;
      setState(() => succeeded = true);
      await Future<void>.delayed(const Duration(milliseconds: 700));
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        Navigator.of(context).pop(true);
      }
    } catch (error) {
      await _recover(error.toString());
    }
  }

  Future<void> _recover(String message) async {
    if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
    setState(() {
      processing = false;
      failure = message;
    });
    await _restart();
  }

  Future<void> _restart() async {
    if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
    try {
      await controller.start();
    } catch (_) {}
  }

  ScannerPhase _phaseFor(MobileScannerState value) {
    if (succeeded) return ScannerPhase.success;
    if (processing) return ScannerPhase.processing;
    if (value.isStarting) return ScannerPhase.starting;
    final err = value.error;
    if (err != null) {
      return switch (err.errorCode) {
        MobileScannerErrorCode.permissionDenied =>
          ScannerPhase.permissionDenied,
        MobileScannerErrorCode.unsupported => ScannerPhase.unsupported,
        _ => ScannerPhase.cameraError,
      };
    }
    if (failure != null) return ScannerPhase.invalidQr;
    return value.isRunning ? ScannerPhase.ready : ScannerPhase.starting;
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<MobileScannerState>(
      valueListenable: controller,
      builder: (context, value, _) => ActivationScannerView(
        phase: _phaseFor(value),
        message: failure ?? value.error?.errorDetails?.message,
        onClose: () => Navigator.of(context).pop(false),
        onRetry: _restart,
        camera: MobileScanner(
          controller: controller,
          errorBuilder: (context, error) => const SizedBox.shrink(),
          onDetect: (capture) {
            final raw = capture.barcodes.isEmpty
                ? null
                : capture.barcodes.first.rawValue;
            if (raw != null) _consume(raw);
          },
        ),
      ),
    );
  }
}
