import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app_shell_web.dart' if (dart.library.io) 'app_shell_io.dart';
import 'core/sync/background_sync.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  try {
    await initializeBackgroundAttendanceSync();
  } catch (_) {
    // Foreground synchronization remains available if OS scheduling is disabled.
  }
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: Brightness.dark,
      statusBarBrightness: Brightness.light,
      // Matches the pearl silk ground.
      systemNavigationBarColor: Color(0xFFF1F5F1),
      systemNavigationBarDividerColor: Color(0xFFF1F5F1),
      systemNavigationBarIconBrightness: Brightness.dark,
    ),
  );
  runApp(const AttendanceApp());
}
