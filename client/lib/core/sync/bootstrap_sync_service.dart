import 'dart:convert';

import 'package:http/http.dart' as http;

import '../database/local_database.dart';
import '../network/api_config.dart';
import '../security/student_auth_store.dart';
import 'bootstrap_models.dart';

/// The response was not the service's JSON (for example a Wi-Fi sign-in
/// page). Treated as "offline" by the UI.
class CaptivePortalException implements Exception {
  const CaptivePortalException();

  @override
  String toString() => 'Network is unreachable (captive portal response)';
}

class BootstrapSyncService {
  const BootstrapSyncService({
    required this.database,
    required this.baseUri,
    this.authStore,
    http.Client? client,
  }) : _client = client;

  final LocalAttendanceDatabase database;
  final Uri baseUri;
  final StudentAuthStore? authStore;
  final http.Client? _client;

  Future<void> sync() async {
    final client = _client ?? http.Client();
    final authHeaders = await authStore?.authorizationHeaders() ?? const {};
    final student = database.getCurrentStudent();
    final response = await client.get(
      baseUri.resolve('/api/v1/sync/bootstrap'),
      headers: {
        ...authHeaders,
        if (student != null) 'X-Student-Id': student.id,
      },
    ).timeout(apiRequestTimeout);
    final contentType = (response.headers['content-type'] ?? '').toLowerCase();
    final htmlBody = response.body.trimLeft().startsWith('<');
    if (contentType.contains('text/html') ||
        (htmlBody && !contentType.contains('json'))) {
      // A Wi-Fi sign-in page answered instead of the service: offline.
      throw const CaptivePortalException();
    }
    if (response.statusCode != 200) {
      throw StateError('bootstrap sync failed: ${response.statusCode}');
    }
    final Object? decoded;
    try {
      decoded = jsonDecode(response.body);
    } on FormatException {
      throw const CaptivePortalException();
    }
    if (decoded is! Map<String, dynamic>) {
      throw const CaptivePortalException();
    }
    final payload = BootstrapSyncPayload.fromJson(decoded);
    database.applyBootstrap(payload);
  }
}
