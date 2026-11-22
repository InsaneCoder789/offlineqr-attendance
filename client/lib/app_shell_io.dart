import 'dart:async';

import 'package:flutter/material.dart';

import 'core/database/local_database.dart';
import 'core/network/api_config.dart';
import 'core/security/secure_device_key_store.dart';
import 'core/security/student_auth_store.dart';
import 'core/sync/attendance_proof_sync_service.dart';
import 'core/sync/bootstrap_sync_service.dart';
import 'core/sync/connection_monitor.dart';
import 'features/student_auth/student_login_page.dart';
import 'features/student_shell/student_home.dart';
import 'ui/product_theme.dart';
import 'ui/silk/silk.dart';
import 'ui/silk/system_screens.dart';
import 'ui/state_views.dart';

class AttendanceApp extends StatefulWidget {
  const AttendanceApp({super.key});

  @override
  State<AttendanceApp> createState() => _AttendanceAppState();
}

class _AttendanceAppState extends State<AttendanceApp> {
  late Future<LocalAttendanceDatabase> _databaseFuture;
  late final StudentAuthStore _authStore;
  LocalAttendanceDatabase? _database;

  @override
  void initState() {
    super.initState();
    _authStore = StudentAuthStore();
    _databaseFuture = _openDatabase();
  }

  Future<LocalAttendanceDatabase> _openDatabase() {
    return LocalAttendanceDatabase.openDefault().then((database) {
      _database = database;
      return database;
    });
  }

  void _retryOpen() {
    setState(() => _databaseFuture = _openDatabase());
  }

  @override
  void dispose() {
    _database?.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'OfflineQR',
      debugShowCheckedModeBanner: false,
      theme: buildProductTheme(),
      onGenerateRoute: (settings) =>
          settings.name == null || settings.name == Navigator.defaultRouteName
              ? null
              : MaterialPageRoute<void>(
                  settings: settings,
                  builder: (_) => const NotFoundScreen(),
                ),
      onUnknownRoute: (settings) => MaterialPageRoute<void>(
        settings: settings,
        builder: (_) => const NotFoundScreen(),
      ),
      home: FutureBuilder<LocalAttendanceDatabase>(
        future: _databaseFuture,
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return StorageUnavailableScreen(onRetry: _retryOpen);
          }
          if (snapshot.connectionState != ConnectionState.done ||
              !snapshot.hasData) {
            return const AppLaunchScreen();
          }
          return StudentAppShell(
            database: snapshot.data!,
            keyStore: SecureStorageDeviceKeyStore(),
            authStore: _authStore,
          );
        },
      ),
    );
  }
}

class StudentAppShell extends StatefulWidget {
  const StudentAppShell({
    super.key,
    required this.database,
    required this.keyStore,
    required this.authStore,
  });

  final LocalAttendanceDatabase database;
  final SecureStorageDeviceKeyStore keyStore;
  final StudentAuthStore authStore;

  @override
  State<StudentAppShell> createState() => _StudentAppShellState();
}

class _StudentAppShellState extends State<StudentAppShell>
    with WidgetsBindingObserver {
  int refreshToken = 0;
  bool syncing = false;
  String? syncError;
  late bool loggedIn;
  bool checkingSession = true;
  Timer? syncPoller;
  Duration _pollInterval = const Duration(seconds: 15);
  final ConnectionMonitor _monitor = ConnectionMonitor();
  int _consecutiveFailures = 0;

  /// Presentation only: the last bootstrap failure, kept to pick the right
  /// banner / system screen. Networking behaviour is unchanged.
  Object? _lastSyncFailure;
  bool _bootstrapSucceeded = false;
  bool _dismissedBlockingIssue = false;
  int _initialHomeTab = 0;

  @override
  void initState() {
    super.initState();
    loggedIn = false;
    WidgetsBinding.instance.addObserver(this);
    _monitor.addListener(() {
      if (mounted) setState(() {});
    });
    _restoreAuthenticatedSession();
  }

  Future<void> _restoreAuthenticatedSession() async {
    final session = await widget.authStore.read();
    if (!mounted) return;
    setState(() {
      loggedIn = session != null &&
          !session.isExpiredAt(DateTime.now()) &&
          widget.database.getCurrentStudent()?.id == session.studentId;
      checkingSession = false;
    });
    if (loggedIn) {
      await sync();
      _startSyncPolling();
    }
  }

  @override
  void dispose() {
    syncPoller?.cancel();
    _monitor.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !syncing) {
      sync();
      _startSyncPolling();
    }
    if (state == AppLifecycleState.paused) {
      syncPoller?.cancel();
      syncPoller = null;
    }
  }

  Future<void> sync() async {
    await _syncInternal(forceProofSync: true);
  }

  Future<bool> _syncInternal({
    bool refreshViews = true,
    bool forceProofSync = false,
  }) async {
    if (syncing || !mounted) return false;
    setState(() => syncing = true);
    _monitor.requestStarted();
    try {
      final baseUri = apiBaseUri();
      final proofSync = await AttendanceProofSyncService(
        database: widget.database,
        baseUri: baseUri,
        keyStore: widget.keyStore,
      ).syncPendingProofs(force: forceProofSync);
      var bootstrapOk = true;
      try {
        await BootstrapSyncService(
          database: widget.database,
          baseUri: baseUri,
          authStore: widget.authStore,
        ).sync();
      } catch (error) {
        bootstrapOk = false;
        _lastSyncFailure = error;
      }
      if (bootstrapOk) {
        _lastSyncFailure = null;
        _bootstrapSucceeded = true;
      }
      // The outcome of the two requests IS the connectivity signal. A 5xx or
      // 401 still proves the network works, so only transport failures count.
      final unreachable = proofSync.networkUnavailable ||
          (!bootstrapOk &&
              classifySyncError(_lastSyncFailure) == SystemIssue.offline);
      if (unreachable) {
        _monitor.requestFailed();
        _consecutiveFailures++;
      } else {
        _monitor.requestSucceeded();
        _consecutiveFailures = 0;
        final serverTime = widget.database.lastSuccessfulSyncAt();
        if (bootstrapOk && serverTime != null) {
          _monitor.reportServerTime(serverTime);
        }
      }
      if (!mounted) return false;
      if (proofSync.rejected > 0) {
        setState(() {
          if (refreshViews) {
            refreshToken++;
          }
          syncError = 'Review needed';
        });
        return false;
      }
      setState(() {
        if (refreshViews) {
          refreshToken++;
        }
        syncError =
            !bootstrapOk || proofSync.retryPending > 0 ? 'Sync pending' : null;
      });
      _pollInterval = _nextPollInterval(
        pending: proofSync.retryPending > 0,
        retryAfter: proofSync.retryAfter,
      );
      return bootstrapOk && proofSync.retryPending == 0;
    } catch (error) {
      _lastSyncFailure = error;
      _monitor.requestFailed();
      _consecutiveFailures++;
      if (mounted) {
        setState(() => syncError = 'Sync failed');
      }
      _pollInterval = _nextPollInterval(pending: true);
      return false;
    } finally {
      if (mounted) {
        setState(() => syncing = false);
      }
    }
  }

  /// Exponential backoff (5 s doubling to 2 min) while requests fail, never
  /// shorter than a server Retry-After; relaxed once everything is uploaded.
  Duration _nextPollInterval({required bool pending, Duration? retryAfter}) {
    var next = _consecutiveFailures > 0
        ? Duration(
            seconds: (5 * (1 << (_consecutiveFailures - 1).clamp(0, 5)))
                .clamp(5, 120))
        : pending
            ? const Duration(seconds: 5)
            : const Duration(seconds: 30);
    if (retryAfter != null && retryAfter > next) next = retryAfter;
    return next;
  }

  void _startSyncPolling() {
    if (syncPoller != null || !loggedIn) return;
    // Foreground polling makes captured proofs the first work attempted as
    // soon as the backend becomes reachable again. The outbox backoff still
    // protects the server during a real outage.
    void scheduleNext() {
      syncPoller = Timer(_pollInterval, () async {
        if (!mounted || syncing || !loggedIn) return;
        await _syncInternal(forceProofSync: true);
        if (mounted && loggedIn) scheduleNext();
      });
    }

    scheduleNext();
  }

  @override
  Widget build(BuildContext context) {
    if (checkingSession) {
      return const AppLaunchScreen();
    }
    if (!loggedIn) {
      return StudentLoginPage(
        database: widget.database,
        onLoginComplete: () {
          setState(() {
            loggedIn = true;
            refreshToken++;
            syncError = null;
          });
          _startSyncPolling();
        },
        authStore: widget.authStore,
      );
    }
    final issue =
        syncError == null ? null : classifySyncError(_lastSyncFailure);
    if (issue != null &&
        !_bootstrapSucceeded &&
        !_dismissedBlockingIssue &&
        !_hasLocalData()) {
      // Give a flaky connection a few seconds before the blocking offline
      // screen: show the launch screen with a calm "Reconnecting" message.
      if (issue == SystemIssue.offline &&
          _monitor.phase == ConnectionPhase.checking) {
        return const AppLaunchScreen(message: 'Reconnecting');
      }
      final blocking = _blockingScreen(issue);
      if (blocking != null) return blocking;
    }
    return StudentHome(
      connection: _monitor,
      initialTab: _initialHomeTab,
      database: widget.database,
      syncIssue: issue,
      keyStore: widget.keyStore,
      refreshToken: refreshToken,
      onSync: sync,
      onAttendanceRecorded: () => _syncInternal(forceProofSync: true),
      syncing: syncing,
      syncError: syncError,
    );
  }

  bool _hasLocalData() {
    try {
      if (widget.database.getCourseSummaries().isNotEmpty) return true;
      for (var day = 1; day <= 7; day++) {
        if (widget.database.getTimetableForDay(day).isNotEmpty) return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  int _pendingScans() {
    try {
      return widget.database
          .pendingProofOutboxEntries(
              limit: 99,
              now: DateTime.now().toUtc().toIso8601String(),
              force: true)
          .length;
    } catch (_) {
      return 0;
    }
  }

  void _continueWithoutData({int tab = 0}) {
    setState(() {
      _initialHomeTab = tab;
      _dismissedBlockingIssue = true;
    });
  }

  Widget? _blockingScreen(SystemIssue issue) {
    final retry = syncing ? null : () => sync();
    return switch (issue) {
      SystemIssue.offline => OfflineScreen(
          pendingScans: _pendingScans(),
          busy: syncing,
          onTryAgain: retry,
          onScanOffline: () => _continueWithoutData(tab: 2),
        ),
      SystemIssue.server => ServerErrorScreen(
          retryIn: syncing ? null : _pollInterval,
          reference: _referenceFor(_lastSyncFailure),
          onTryAgain: retry,
          onBackToToday: _continueWithoutData,
        ),
      SystemIssue.sessionExpired => SessionExpiredScreen(
          pendingScans: _pendingScans(),
          onSignIn: () => setState(() {
            loggedIn = false;
            syncError = null;
            _lastSyncFailure = null;
          }),
          onNotNow: _continueWithoutData,
        ),
      SystemIssue.unknown => null,
    };
  }

  static String? _referenceFor(Object? error) {
    if (error == null) return null;
    final code = RegExp(r'\b(5\d\d)\b').firstMatch(error.toString())?.group(1);
    if (code == null) return null;
    final hash = error
        .toString()
        .hashCode
        .toUnsigned(16)
        .toRadixString(16)
        .toUpperCase()
        .padLeft(4, '0');
    return '$code-$hash';
  }
}

/// Branded splash shown while the local records open / the session restores.
class AppLaunchScreen extends StatelessWidget {
  const AppLaunchScreen({super.key, this.message = 'Opening your records'});

  final String message;

  @override
  Widget build(BuildContext context) {
    final reduced = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    return SilkScaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(ProductSpacing.x5),
            child: Semantics(
              liveRegion: true,
              label: 'Loading. $message',
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const _LaunchMark(),
                  const SizedBox(height: ProductSpacing.x8),
                  Text(
                    'OfflineQR',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.displaySmall?.copyWith(
                          fontWeight: FontWeight.w700,
                          letterSpacing: -0.8,
                        ),
                  ),
                  const SizedBox(height: ProductSpacing.x5),
                  SizedBox(
                    width: 24,
                    height: 24,
                    child: reduced
                        ? const Icon(Icons.hourglass_empty_rounded,
                            size: 20, color: ProductColors.brandPrimaryStrong)
                        : const CircularProgressIndicator(strokeWidth: 2.4),
                  ),
                  const SizedBox(height: ProductSpacing.x3),
                  Text(
                    '$message...',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodyMedium,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Shown when the protected local database cannot be opened.
class StorageUnavailableScreen extends StatelessWidget {
  const StorageUnavailableScreen({super.key, this.onRetry});

  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    return SilkScaffold(
      mood: SilkMood.danger,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(ProductSpacing.x5),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 480),
              child: StateView.error(
                title: 'Attendance storage unavailable',
                message:
                    'The app could not open its protected local records. Try again, or restart the app before attempting attendance.',
                actionLabel: 'Try again',
                onAction: onRetry,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _LaunchMark extends StatelessWidget {
  const _LaunchMark();

  @override
  Widget build(BuildContext context) {
    return ExcludeSemantics(
      child: Container(
        width: 112,
        height: 112,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(36),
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
                color: ProductColors.brandPrimary.withValues(alpha: 0.10),
                spreadRadius: 14),
            BoxShadow(
                color: ProductColors.brandPrimary.withValues(alpha: 0.55),
                blurRadius: 70,
                spreadRadius: -6),
          ],
        ),
        child: const Icon(Icons.qr_code_2_rounded,
            size: 60, color: ProductColors.onBrand),
      ),
    );
  }
}
