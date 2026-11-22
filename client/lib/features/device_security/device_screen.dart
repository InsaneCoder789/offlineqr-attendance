import 'dart:io';

import 'package:flutter/material.dart';

import '../../core/database/local_database.dart';
import '../../core/network/api_config.dart';
import '../../core/security/attendance_device_guard.dart';
import '../../core/security/device_registration_service.dart';
import '../../core/security/device_profile.dart';
import '../../core/security/secure_device_key_store.dart';
import '../../core/security/student_auth_store.dart';
import '../../ui/dark_kit_extra_b.dart';
import '../../ui/product_components.dart';
import '../../ui/product_theme.dart';
import '../../ui/responsive.dart';
import '../../ui/silk/silk.dart';
import '../../ui/silk/silk_extra_b.dart';
import 'device_transfer_page.dart';

class DeviceScreen extends StatefulWidget {
  const DeviceScreen({super.key, required this.database});

  final LocalAttendanceDatabase database;

  @override
  State<DeviceScreen> createState() => _DeviceScreenState();
}

class _DeviceScreenState extends State<DeviceScreen> {
  late final SecureStorageDeviceKeyStore keyStore;
  late final DeviceRegistrationService service;
  DeviceRegistrationProjection? projection;
  AttendanceDeviceGuardOutcome? guardOutcome;
  String? message;
  String? failure;
  bool loaded = false;
  bool busy = false;
  String? activity;
  VoidCallback? _lastAction;
  final DeviceProfileCollector _profileCollector =
      const DeviceProfileCollector();

  @override
  void initState() {
    super.initState();
    keyStore = SecureStorageDeviceKeyStore();
    service = DeviceRegistrationService(
      database: widget.database,
      keyStore: keyStore,
      baseUri: apiBaseUri(),
      authStore: StudentAuthStore(),
    );
    _refresh();
  }

  Future<void> _refresh() async {
    try {
      final student = widget.database.getCurrentStudent();
      final outcome = student == null
          ? AttendanceDeviceGuardOutcome.notRegistered
          : await AttendanceDeviceGuard(
              database: widget.database,
              keyStore: keyStore,
            ).check(studentId: student.id);
      if (!mounted) return;
      setState(() {
        projection = widget.database.getDeviceProjection();
        guardOutcome = outcome;
        loaded = true;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        loaded = true;
        _lastAction = null;
        failure = 'Could not read this phone’s registration. Try again.';
      });
    }
  }

  Future<void> _register() async {
    final student = widget.database.getCurrentStudent();
    if (student == null) {
      setState(
          () => message = 'Sync academic data before registering a device.');
      return;
    }
    await _run('Registering this phone', _register, () async {
      await service.enroll(
        studentId: student.id,
        platform: Platform.isAndroid ? 'Android' : Platform.operatingSystem,
        displayLabel:
            Platform.isAndroid ? 'Android Device' : 'Development Device',
        deviceProfile: await _profileCollector.collect(),
      );
      message = 'Device registered.';
    });
  }

  Future<void> _verify() async {
    final student = widget.database.getCurrentStudent();
    final current = projection;
    if (student == null || current == null) {
      return;
    }
    await _run('Verifying this phone', _verify, () async {
      await service.verify(
        studentId: student.id,
        deviceRegistrationId: current.deviceRegistrationId,
      );
      message = 'Device verified.';
    });
  }

  Future<void> _relinkDevice() async {
    final student = widget.database.getCurrentStudent();
    if (student == null) {
      setState(() => message = 'Sync academic data before relinking a device.');
      return;
    }
    await _run('Sending replacement request', _relinkDevice, () async {
      final current = await service.currentDevice(studentId: student.id);
      if (current == null) {
        await service.enroll(
          studentId: student.id,
          platform: Platform.isAndroid ? 'Android' : Platform.operatingSystem,
          displayLabel:
              Platform.isAndroid ? 'Android Device' : 'Development Device',
          deviceProfile: await _profileCollector.collect(),
        );
        message = 'Device registered for this account.';
        return;
      }
      await service.requestReplacement(
        studentId: student.id,
        platform: Platform.isAndroid ? 'Android' : Platform.operatingSystem,
        reason: 'Primary phone unavailable, lost, or app reinstalled',
        displayLabel:
            Platform.isAndroid ? 'Android Device' : 'Development Device',
        deviceProfile: await _profileCollector.collect(),
      );
      message =
          'Replacement request sent to ICT. This phone remains blocked until approved.';
    });
  }

  Future<void> _run(
    String label,
    VoidCallback retry,
    Future<void> Function() action,
  ) async {
    setState(() {
      busy = true;
      activity = label;
      message = null;
      failure = null;
      _lastAction = retry;
    });
    try {
      await action();
    } catch (error) {
      failure = error.toString();
    } finally {
      await _refresh();
      if (mounted) {
        setState(() {
          busy = false;
          activity = null;
        });
      }
    }
  }

  DeviceViewKind get _kind {
    if (!loaded) return DeviceViewKind.loading;
    if (failure != null) {
      return DeviceViewStatus.looksOffline(failure!)
          ? DeviceViewKind.offline
          : DeviceViewKind.verificationFailed;
    }
    return switch (guardOutcome) {
      AttendanceDeviceGuardOutcome.ready => DeviceViewKind.active,
      AttendanceDeviceGuardOutcome.keyMissing ||
      AttendanceDeviceGuardOutcome.serverCheckRequired =>
        DeviceViewKind.pendingVerification,
      AttendanceDeviceGuardOutcome.revoked => DeviceViewKind.revoked,
      AttendanceDeviceGuardOutcome.bindingConflict => DeviceViewKind.blocked,
      AttendanceDeviceGuardOutcome.replacementPending =>
        DeviceViewKind.relinkInProgress,
      AttendanceDeviceGuardOutcome.notRegistered ||
      null =>
        DeviceViewKind.notRegistered,
    };
  }

  @override
  Widget build(BuildContext context) {
    return SilkScaffold(
      mood: DeviceViewStatus.mood(_kind),
      intensity: 0.7,
      appBar: silkAppBar('Attendance Device'),
      body: SafeArea(
        top: false,
        child: DeviceStatusView(
          kind: _kind,
          projection: projection,
          notice: message,
          error: failure,
          busy: busy,
          activity: activity,
          onRegister: _register,
          onVerify: _verify,
          onRelink: _relinkDevice,
          onRetry: () {
            final retry = _lastAction;
            if (retry == null) {
              setState(() => failure = null);
              _refresh();
            } else {
              retry();
            }
          },
          onTransfer: () async {
            await Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => DeviceTransferPage(
                  database: widget.database,
                  keyStore: keyStore,
                  service: service,
                ),
              ),
            );
            await _refresh();
          },
        ),
      ),
    );
  }
}

/// Every distinct situation the device screen can be in.
enum DeviceViewKind {
  loading,
  notRegistered,
  pendingVerification,
  active,
  revoked,
  blocked,
  verificationFailed,
  offline,
  relinkInProgress,
}

class DeviceViewStatus {
  const DeviceViewStatus._();

  /// Best-effort: does this error text describe a connectivity problem?
  static bool looksOffline(String message) {
    final m = message.toLowerCase();
    return m.contains('socket') ||
        m.contains('connection') ||
        m.contains('network') ||
        m.contains('timeout') ||
        m.contains('timed out') ||
        m.contains('unreachable') ||
        m.contains('offline');
  }

  static String title(DeviceViewKind kind) => switch (kind) {
        DeviceViewKind.loading => 'Checking',
        DeviceViewKind.notRegistered => 'Not Registered',
        DeviceViewKind.pendingVerification => 'Verification Needed',
        DeviceViewKind.active => 'Registered',
        DeviceViewKind.revoked => 'Revoked',
        DeviceViewKind.blocked => 'Check Required',
        DeviceViewKind.verificationFailed => 'Verification Failed',
        DeviceViewKind.offline => 'Offline',
        DeviceViewKind.relinkInProgress => 'Replacement Pending',
      };

  static String description(DeviceViewKind kind) => switch (kind) {
        DeviceViewKind.loading => 'Checking this phone registration.',
        DeviceViewKind.notRegistered =>
          'No attendance device registered locally.',
        DeviceViewKind.pendingVerification =>
          'This phone needs to be verified with the server before it can submit attendance.',
        DeviceViewKind.active =>
          'This phone is ready to submit attendance securely.',
        DeviceViewKind.revoked => 'Device registration is revoked.',
        DeviceViewKind.blocked =>
          'This phone appears to be linked to another student.',
        DeviceViewKind.verificationFailed =>
          'The last request did not complete.',
        DeviceViewKind.offline =>
          'The server could not be reached. Your saved data is safe.',
        DeviceViewKind.relinkInProgress =>
          'Device replacement is pending approval.',
      };

  static IconData icon(DeviceViewKind kind) => switch (kind) {
        DeviceViewKind.active => Icons.verified_user_outlined,
        DeviceViewKind.notRegistered ||
        DeviceViewKind.loading =>
          Icons.info_outline,
        DeviceViewKind.offline => Icons.cloud_off_outlined,
        DeviceViewKind.relinkInProgress => Icons.hourglass_top_rounded,
        DeviceViewKind.revoked || DeviceViewKind.blocked => Icons.block_rounded,
        _ => Icons.error_outline,
      };

  static StatusTone tone(DeviceViewKind kind) => switch (kind) {
        DeviceViewKind.active => StatusTone.success,
        DeviceViewKind.notRegistered ||
        DeviceViewKind.loading =>
          StatusTone.info,
        DeviceViewKind.revoked ||
        DeviceViewKind.blocked ||
        DeviceViewKind.verificationFailed =>
          StatusTone.error,
        _ => StatusTone.warning,
      };

  static SilkMood mood(DeviceViewKind kind) => switch (tone(kind)) {
        StatusTone.error => SilkMood.danger,
        StatusTone.warning => SilkMood.warning,
        _ => SilkMood.calm,
      };

  static Color color(DeviceViewKind kind) => switch (tone(kind)) {
        StatusTone.success => ProductColors.success,
        StatusTone.warning => ProductColors.warning,
        StatusTone.error => ProductColors.error,
        _ => ProductColors.info,
      };
}

/// Pure presentation of the device screen body: no services, no storage.
/// [DeviceScreen] feeds it; tests feed it every [DeviceViewKind].
class DeviceStatusView extends StatelessWidget {
  const DeviceStatusView({
    super.key,
    required this.kind,
    this.projection,
    this.notice,
    this.error,
    this.busy = false,
    this.activity,
    this.onRegister,
    this.onVerify,
    this.onRelink,
    this.onTransfer,
    this.onRetry,
  });

  final DeviceViewKind kind;
  final DeviceRegistrationProjection? projection;
  final String? notice;
  final String? error;
  final bool busy;

  /// Short label of the request in flight, e.g. "Verifying this phone".
  final String? activity;
  final VoidCallback? onRegister;
  final VoidCallback? onVerify;
  final VoidCallback? onRelink;
  final VoidCallback? onTransfer;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final current = projection;
    final loading = kind == DeviceViewKind.loading;
    final mood = DeviceViewStatus.mood(kind);
    final accent = SilkPalette.accentFor(mood);
    final locked = busy || loading;
    final canRegister = !locked && current == null;
    final canVerify = !locked && current != null;
    // The jade button goes to the one action that fits the state.
    final primaryIsVerify = current != null;
    return AdaptivePage(
      children: [
        const SizedBox(height: ProductSpacing.x2),
        FadeSlideIn(
          child: SatinCard(
            radius: 28,
            glow: accent,
            padding: const EdgeInsets.all(ProductSpacing.x5),
            child: Semantics(
              container: true,
              liveRegion: true,
              label: loading
                  ? 'Checking this phone registration'
                  : 'This phone: ${DeviceViewStatus.title(kind)}. ${DeviceViewStatus.description(kind)}',
              excludeSemantics: true,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      loading
                          ? const SizedBox(
                              width: 72,
                              height: 72,
                              child: Center(
                                child: SizedBox(
                                    width: 32,
                                    height: 32,
                                    child: CircularProgressIndicator(
                                        strokeWidth: 3)),
                              ),
                            )
                          : SilkIconBadge(
                              icon: DeviceViewStatus.icon(kind),
                              mood: mood,
                              size: 72),
                      const SizedBox(width: ProductSpacing.x5),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('This phone',
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: theme.textTheme.headlineSmall?.copyWith(
                                    fontWeight: FontWeight.w700,
                                    letterSpacing: -0.5)),
                            const SizedBox(height: ProductSpacing.x2),
                            SilkPill(
                              label: DeviceViewStatus.title(kind),
                              color: accent,
                              subtle: loading ||
                                  kind == DeviceViewKind.notRegistered,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: ProductSpacing.x4),
                  Text(DeviceViewStatus.description(kind),
                      style:
                          theme.textTheme.bodyMedium?.copyWith(fontSize: 14.5)),
                ],
              ),
            ),
          ),
        ),
        if (activity != null) ...[
          const SizedBox(height: ProductSpacing.x4),
          SilkBusyStrip(label: activity!),
        ],
        if (kind == DeviceViewKind.verificationFailed) ...[
          const SizedBox(height: ProductSpacing.x4),
          SilkNotice(
            title: 'Verification failed',
            message: error ?? 'The request did not complete.',
            action: SilkTextAction(
              label: 'Try again',
              color: SilkPalette.coralText,
              onPressed: busy ? null : onRetry,
            ),
          ),
        ],
        if (kind == DeviceViewKind.offline) ...[
          const SizedBox(height: ProductSpacing.x4),
          SilkNotice(
            title: 'You are offline',
            message:
                'Connect to the internet and try again. Your saved data is safe on this phone.',
            mood: SilkMood.warning,
            icon: Icons.wifi_off_rounded,
            action: SilkTextAction(
              label: 'Try again',
              color: SilkPalette.amberText,
              onPressed: busy ? null : onRetry,
            ),
          ),
        ],
        if (kind == DeviceViewKind.revoked ||
            kind == DeviceViewKind.blocked) ...[
          const SizedBox(height: ProductSpacing.x4),
          SilkNotice(
            title: kind == DeviceViewKind.revoked
                ? 'This phone cannot submit attendance'
                : 'Blocked until reviewed',
            message: kind == DeviceViewKind.revoked
                ? 'Ask ICT to approve a replacement, or use Relink below if this is your new phone.'
                : 'Contact ICT to resolve the link between this phone and your account.',
            icon: Icons.block_rounded,
          ),
        ],
        if (kind == DeviceViewKind.relinkInProgress) ...[
          const SizedBox(height: ProductSpacing.x4),
          const SilkNotice(
            title: 'Waiting for ICT',
            message:
                'This phone remains blocked until the replacement is approved. Scan the activation QR from ICT in Transfer device.',
            mood: SilkMood.warning,
            icon: Icons.hourglass_top_rounded,
          ),
          const SizedBox(height: ProductSpacing.x4),
          const SatinCard(
            radius: 24,
            child: SilkStepTimeline(steps: [
              SilkStep(
                  title: 'Replacement requested',
                  body: 'This phone sent its new protected key to ICT.',
                  state: SilkStepState.done),
              SilkStep(
                  title: 'ICT approval',
                  body: 'ICT checks the request and shows an activation QR.',
                  state: SilkStepState.current),
              SilkStep(
                  title: 'Scan the activation QR',
                  body: 'Open Transfer device and scan it within five minutes.',
                  state: SilkStepState.pending),
            ]),
          ),
        ],
        if (notice != null) ...[
          const SizedBox(height: ProductSpacing.x4),
          SilkNotice(title: 'Update', message: notice!, mood: SilkMood.calm),
        ],
        if (current != null) ...[
          const SizedBox(height: ProductSpacing.x5),
          const SilkSectionLabel('Registration'),
          SatinCard(
            radius: 22,
            padding: const EdgeInsets.symmetric(
                horizontal: ProductSpacing.x4, vertical: ProductSpacing.x1),
            child: Column(
              children: [
                SilkFactRow(label: 'Device', value: current.platform),
                _hairline,
                SilkFactRow(
                  label: 'Registration',
                  value: current.status == 'ACTIVE'
                      ? 'Registered'
                      : current.status,
                ),
                _hairline,
                SilkFactRow(
                  label: 'Last verified',
                  value: _friendlyTime(current.lastVerifiedAt) ??
                      'Not verified yet',
                ),
              ],
            ),
          ),
        ],
        const SizedBox(height: ProductSpacing.x5),
        if (primaryIsVerify) ...[
          JadeButton(
            label: 'Verify device',
            icon: Icons.verified_user_outlined,
            busy: busy && activity == 'Verifying this phone',
            onPressed: canVerify ? onVerify : null,
          ),
        ] else ...[
          JadeButton(
            label: busy ? 'Working' : 'Register this device',
            icon: Icons.add_moderator_outlined,
            busy: busy,
            onPressed: canRegister ? onRegister : null,
          ),
          const SizedBox(height: ProductSpacing.x2),
          SilkOutlineButton(
            label: 'Verify device',
            onPressed: canVerify ? onVerify : null,
          ),
        ],
        const SizedBox(height: ProductSpacing.x8),
        const SilkSectionLabel('Changing phones'),
        SatinCard(
          radius: 24,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                  'Use these only when you are replacing or recovering a phone.',
                  style: theme.textTheme.bodyMedium),
              const SizedBox(height: ProductSpacing.x4),
              SilkOutlineButton(
                label: 'Transfer device',
                icon: Icons.sync_alt_rounded,
                onPressed: locked ? null : onTransfer,
              ),
              const SizedBox(height: ProductSpacing.x4),
              const Divider(height: 1, color: ProductColors.divider),
              const SizedBox(height: ProductSpacing.x4),
              SilkOutlineButton(
                label: 'Relink lost or reinstalled phone',
                icon: Icons.admin_panel_settings_outlined,
                destructive: true,
                onPressed: locked ? null : onRelink,
              ),
              const SizedBox(height: ProductSpacing.x2),
              Text(
                'Relinking blocks this phone until ICT approves the replacement.',
                style: theme.textTheme.bodyMedium
                    ?.copyWith(fontSize: 12.5, color: ProductColors.textMuted),
              ),
            ],
          ),
        ),
      ],
    );
  }

  static const Widget _hairline =
      Divider(height: 1, color: ProductColors.divider);
}

/// "2026-11-22T17:54:34.78Z" -> "22 Nov 2026, 22:54" in the phone's own time zone.
String? _friendlyTime(String? iso) {
  if (iso == null) return null;
  final parsed = DateTime.tryParse(iso);
  if (parsed == null) return iso;
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec'
  ];
  final t = parsed.toLocal();
  final hh = t.hour.toString().padLeft(2, '0');
  final mm = t.minute.toString().padLeft(2, '0');
  return '${t.day} ${months[t.month - 1]} ${t.year}, $hh:$mm';
}
