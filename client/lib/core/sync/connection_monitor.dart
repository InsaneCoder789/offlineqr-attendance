import 'dart:async';

import 'package:flutter/foundation.dart';

/// How reachable the attendance service looks right now.
///
/// * [online]   the last request worked.
/// * [checking] a request failed or is slow; we keep showing saved data and a
///   slim "Reconnecting" strip instead of jumping to an offline screen.
/// * [offline]  checking did not recover within [ConnectionMonitor.settleAfter].
enum ConnectionPhase { online, checking, offline }

/// Small state machine driven by sync outcomes (no platform connectivity
/// plugin: a failed or successful request IS the signal).
class ConnectionMonitor extends ChangeNotifier {
  ConnectionMonitor({
    this.settleAfter = const Duration(seconds: 6),
    this.slowAfter = const Duration(seconds: 3),
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now;

  /// How long to stay in [ConnectionPhase.checking] before settling offline.
  final Duration settleAfter;

  /// A request still in flight after this long is treated as "slow".
  final Duration slowAfter;
  final DateTime Function() _clock;

  ConnectionPhase _phase = ConnectionPhase.online;
  DateTime? _lastSuccessAt;
  DateTime? _lastFailureAt;
  Duration? _clockSkew;
  Timer? _settleTimer;
  Timer? _slowTimer;
  bool _disposed = false;

  ConnectionPhase get phase => _phase;
  DateTime? get lastSuccessAt => _lastSuccessAt;
  DateTime? get lastFailureAt => _lastFailureAt;

  /// Server time minus phone time, from the last response that carried it.
  Duration? get clockSkew => _clockSkew;

  /// True when the phone clock is far enough off that signatures may fail.
  bool get clockSkewWarning =>
      _clockSkew != null && _clockSkew!.abs() > const Duration(minutes: 5);

  /// A request started. If it is still running after [slowAfter] we enter
  /// [ConnectionPhase.checking] so the UI can show the skeleton + strip.
  void requestStarted() {
    _slowTimer?.cancel();
    _slowTimer = Timer(slowAfter, () {
      if (_phase == ConnectionPhase.online) _enterChecking();
    });
  }

  void requestSucceeded() {
    _slowTimer?.cancel();
    _settleTimer?.cancel();
    _lastSuccessAt = _clock();
    _set(ConnectionPhase.online);
  }

  void requestFailed() {
    _slowTimer?.cancel();
    _lastFailureAt = _clock();
    if (_phase == ConnectionPhase.online) {
      _enterChecking();
    } else if (_phase == ConnectionPhase.checking && _settleTimer == null) {
      _startSettle();
    }
  }

  /// Records a server timestamp (for the clock-skew warning).
  void reportServerTime(DateTime serverTime) {
    final skew = serverTime.toUtc().difference(_clock().toUtc());
    if (_clockSkew == null || (_clockSkew! - skew).abs().inSeconds > 30) {
      _clockSkew = skew;
      _notify();
    } else {
      _clockSkew = skew;
    }
  }

  void _enterChecking() {
    _set(ConnectionPhase.checking);
    _startSettle();
  }

  void _startSettle() {
    _settleTimer?.cancel();
    _settleTimer = Timer(settleAfter, () {
      _settleTimer = null;
      if (_phase == ConnectionPhase.checking) {
        _set(ConnectionPhase.offline);
      }
    });
  }

  void _set(ConnectionPhase next) {
    if (_phase == next) return;
    _phase = next;
    _notify();
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _settleTimer?.cancel();
    _slowTimer?.cancel();
    super.dispose();
  }
}
