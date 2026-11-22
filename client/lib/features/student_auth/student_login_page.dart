import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/database/local_database.dart';
import '../../core/network/api_config.dart';
import '../../core/security/student_auth_service.dart';
import '../../core/security/student_auth_store.dart';
import '../../core/sync/bootstrap_sync_service.dart';
import '../../ui/dark_kit_extra_b.dart';
import '../../ui/product_theme.dart';
import '../../ui/responsive.dart';
import '../../ui/silk/silk.dart';
import '../../ui/silk/silk_extra_b.dart';

class StudentLoginPage extends StatefulWidget {
  const StudentLoginPage({
    super.key,
    required this.database,
    required this.onLoginComplete,
    required this.authStore,
  });

  final LocalAttendanceDatabase database;
  final VoidCallback onLoginComplete;
  final StudentAuthStore authStore;

  @override
  State<StudentLoginPage> createState() => _StudentLoginPageState();
}

class _StudentLoginPageState extends State<StudentLoginPage> {
  final rollController = TextEditingController();
  final passwordController = TextEditingController();
  bool obscurePassword = true;
  bool loading = false;
  String? error;
  String? rollError;
  String? passwordError;

  @override
  void dispose() {
    rollController.dispose();
    passwordController.dispose();
    super.dispose();
  }

  Future<void> login() async {
    if (loading) return;
    final roll = rollController.text.trim();
    final password = passwordController.text;
    final rollProblem = LoginValidation.rollProblem(roll);
    final passwordProblem = LoginValidation.passwordProblem(password);
    if (rollProblem != null || passwordProblem != null) {
      setState(() {
        rollError = rollProblem;
        passwordError = passwordProblem;
        error = null;
      });
      return;
    }
    setState(() {
      loading = true;
      error = null;
      rollError = null;
      passwordError = null;
    });
    try {
      final auth =
          StudentAuthService(baseUri: apiBaseUri(), store: widget.authStore);
      final result = await auth.login(
        rollNumber: roll,
        password: password,
      );
      if (!mounted) return;
      if (result.mustChangePassword) {
        final changed = await _requirePasswordChange(auth, password);
        if (!changed) return;
        throw StateError(
            'Password changed. Sign in again with your new password.');
      }
      await BootstrapSyncService(
        database: widget.database,
        baseUri: apiBaseUri(),
        authStore: widget.authStore,
      ).sync();
      if (mounted) widget.onLoginComplete();
    } catch (exception) {
      if (mounted) {
        setState(
            () => error = exception.toString().replaceFirst('Bad state: ', ''));
      }
    } finally {
      if (mounted) {
        setState(() => loading = false);
      }
    }
  }

  Future<bool> _requirePasswordChange(
      StudentAuthService auth, String currentPassword) async {
    final result = await showSilkSheet<bool>(
      context,
      dismissible: false,
      builder: (context) => _CreatePasswordSheet(
        auth: auth,
        currentPassword: currentPassword,
      ),
    );
    return result ?? false;
  }

  @override
  Widget build(BuildContext context) {
    return StudentLoginView(
      rollController: rollController,
      passwordController: passwordController,
      obscurePassword: obscurePassword,
      onToggleObscure: () => setState(() => obscurePassword = !obscurePassword),
      submitting: loading,
      rollError: rollError,
      passwordError: passwordError,
      problem: error == null ? null : LoginProblem.classify(error!),
      onChanged: () {
        if (rollError != null || passwordError != null) {
          setState(() {
            rollError = null;
            passwordError = null;
          });
        }
      },
      onSubmit: login,
    );
  }
}

/// Inline validation shared by the page and tests.
class LoginValidation {
  const LoginValidation._();

  static String? rollProblem(String roll) {
    if (roll.trim().isEmpty) return 'Enter your roll number.';
    if (!RegExp(r'^[0-9]{5,12}$').hasMatch(roll.trim())) {
      return 'Roll numbers are 5 to 12 digits.';
    }
    return null;
  }

  static String? passwordProblem(String password) =>
      password.isEmpty ? 'Enter your password.' : null;
}

enum LoginIssue {
  passwordChanged,
  wrongPassword,
  lockedOut,
  offline,
  server,
  other
}

/// A sign-in failure translated into something the screen can explain.
/// Built from the error text only; attempts/minutes are shown if present.
class LoginProblem {
  const LoginProblem({
    required this.issue,
    required this.message,
    this.attemptsLeft,
    this.lockMinutes,
  });

  final LoginIssue issue;
  final String message;
  final int? attemptsLeft;
  final int? lockMinutes;

  factory LoginProblem.classify(String raw) {
    final text = raw.trim();
    final m = text.toLowerCase();
    int? firstInt(RegExp re) {
      final hit = re.firstMatch(m);
      return hit == null ? null : int.tryParse(hit.group(1)!);
    }

    if (m.startsWith('password changed')) {
      return LoginProblem(issue: LoginIssue.passwordChanged, message: text);
    }
    if (m.contains('socket') ||
        m.contains('connection') ||
        m.contains('network') ||
        m.contains('timeout') ||
        m.contains('timed out') ||
        m.contains('host lookup') ||
        m.contains('unreachable') ||
        m.contains('clientexception')) {
      return const LoginProblem(
        issue: LoginIssue.offline,
        message:
            'The attendance service is currently unreachable. Check your connection and try again.',
      );
    }
    if (m.contains('locked') ||
        m.contains('too many') ||
        m.contains('temporarily')) {
      return LoginProblem(
        issue: LoginIssue.lockedOut,
        message: text,
        lockMinutes: firstInt(RegExp(r'(\d+)\s*(?:min|m\b)')),
      );
    }
    if (m.contains('401') ||
        m.contains('credential') ||
        m.contains('invalid roll') ||
        m.contains('incorrect') ||
        m.contains('password')) {
      return LoginProblem(
        issue: LoginIssue.wrongPassword,
        message: 'The roll number or password is incorrect.',
        attemptsLeft: firstInt(RegExp(r'(\d+)\s*(?:attempt|try|tries)')),
      );
    }
    if (RegExp(r'\b5\d\d\b').hasMatch(m) ||
        m.contains('server') ||
        m.contains('internal')) {
      return LoginProblem(
          issue: LoginIssue.server,
          message: text.replaceAll(RegExp(r'_+'), ' '));
    }
    return LoginProblem(
        issue: LoginIssue.other, message: text.replaceAll(RegExp(r'_+'), ' '));
  }
}

/// Pure presentation of the sign-in screen.
class StudentLoginView extends StatelessWidget {
  const StudentLoginView({
    super.key,
    required this.rollController,
    required this.passwordController,
    required this.obscurePassword,
    required this.onToggleObscure,
    required this.submitting,
    required this.onSubmit,
    this.rollError,
    this.passwordError,
    this.problem,
    this.onChanged,
  });

  final TextEditingController rollController;
  final TextEditingController passwordController;
  final bool obscurePassword;
  final VoidCallback onToggleObscure;
  final bool submitting;
  final VoidCallback onSubmit;
  final String? rollError;
  final String? passwordError;
  final LoginProblem? problem;
  final VoidCallback? onChanged;

  Widget _notice(LoginProblem p) {
    switch (p.issue) {
      case LoginIssue.passwordChanged:
        return SilkNotice(
          title: 'Password updated',
          message: p.message,
          mood: SilkMood.calm,
        );
      case LoginIssue.wrongPassword:
        final left = p.attemptsLeft;
        return SilkNotice(
          title: 'Sign in unsuccessful',
          message: left == null
              ? p.message
              : '${p.message} $left ${left == 1 ? 'attempt' : 'attempts'} left before a temporary lock.',
        );
      case LoginIssue.lockedOut:
        return _LockoutNotice(key: ValueKey(p.message), minutes: p.lockMinutes);
      case LoginIssue.offline:
        return SilkNotice(
          title: 'You are offline',
          message: p.message,
          mood: SilkMood.warning,
          icon: Icons.wifi_off_rounded,
          action: submitting
              ? null
              : SilkTextAction(
                  label: 'Try again',
                  color: SilkPalette.amberText,
                  onPressed: onSubmit),
        );
      case LoginIssue.server:
        return SilkNotice(
          title: 'Server problem',
          message:
              '${p.message}\nThis is not your fault. Try again in a moment.',
        );
      case LoginIssue.other:
        return SilkNotice(
          title: 'Sign in unsuccessful',
          message: p.message,
        );
    }
  }

  void _showHelp(BuildContext context) {
    showSilkSheet<void>(
      context,
      builder: (_) => const SilkInfoSheet(
        icon: Icons.support_agent_rounded,
        title: 'Trouble signing in?',
        lines: [
          'Use your institution roll number (digits only) and the password issued by your institution.',
          'Forgot your password or locked out? After a few wrong attempts sign in pauses for a short while. Wait, then try again, or ask the ICT help desk to reset it.',
          'New phone? Sign in here, then open Profile → Attendance device to transfer or relink.',
        ],
        closeLabel: 'Got it',
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return SilkScaffold(
      resizeToAvoidBottomInset: true,
      body: SafeArea(
        child: LayoutBuilder(
          builder: (context, constraints) {
            final narrow = constraints.maxWidth < 340;
            final wide = constraints.maxWidth >= 600;
            final landscape = constraints.maxWidth > constraints.maxHeight &&
                constraints.maxHeight < 500;
            final side = narrow ? ProductSpacing.x3 : ProductSpacing.x4;
            final hero = Padding(
              padding: EdgeInsets.fromLTRB(
                narrow ? ProductSpacing.x4 : 28 - side,
                landscape ? ProductSpacing.x5 : (narrow ? 40 : 72),
                ProductSpacing.x4,
                ProductSpacing.x6,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const FadeSlideIn(child: SilkLogoTile()),
                  const SizedBox(height: 28),
                  FadeSlideIn(
                    index: 1,
                    child: CappedTextScale(
                      max: 1.5,
                      child: Semantics(
                        header: true,
                        child: Text(
                          'Attendance that stays with you.',
                          style: theme.textTheme.displaySmall?.copyWith(
                            fontSize: narrow ? 28 : 34,
                            height: 1.1,
                            fontWeight: FontWeight.w700,
                            letterSpacing: -0.85,
                          ),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: ProductSpacing.x3),
                  FadeSlideIn(
                    index: 2,
                    child: Text(
                      'Sign in with your institution roll number.',
                      style: theme.textTheme.bodyLarge?.copyWith(
                          color: ProductColors.textSecondary, fontSize: 15),
                    ),
                  ),
                ],
              ),
            );
            final form = FadeSlideIn(
              index: 3,
              child: SatinCard(
                radius: 30,
                padding: EdgeInsets.all(narrow ? ProductSpacing.x4 : 22),
                child: AutofillGroup(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const _FieldLabel('Roll number'),
                      Semantics(
                        label: 'Roll number',
                        child: TextField(
                          controller: rollController,
                          keyboardType: TextInputType.number,
                          autofillHints: const [AutofillHints.username],
                          textInputAction: TextInputAction.next,
                          enabled: !submitting,
                          maxLines: 1,
                          scrollPadding:
                              const EdgeInsets.fromLTRB(24, 24, 24, 120),
                          onChanged: (_) => onChanged?.call(),
                          style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w500,
                              color: ProductColors.textPrimary),
                          decoration: silkInputDecoration(
                            hintText: 'e.g. 24155001',
                            errorText: rollError,
                          ),
                        ),
                      ),
                      const SizedBox(height: 14),
                      const _FieldLabel('Password'),
                      Semantics(
                        label: 'Password',
                        child: TextField(
                          controller: passwordController,
                          obscureText: obscurePassword,
                          autofillHints: const [AutofillHints.password],
                          textInputAction: TextInputAction.done,
                          enabled: !submitting,
                          maxLines: 1,
                          scrollPadding:
                              const EdgeInsets.fromLTRB(24, 24, 24, 120),
                          onChanged: (_) => onChanged?.call(),
                          onSubmitted: (_) => submitting ? null : onSubmit(),
                          style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w500,
                              color: ProductColors.textPrimary),
                          decoration: silkInputDecoration(
                            errorText: passwordError,
                            suffixIcon: Padding(
                              padding: const EdgeInsetsDirectional.only(end: 4),
                              child: IconButton(
                                tooltip: obscurePassword
                                    ? 'Show password'
                                    : 'Hide password',
                                constraints: const BoxConstraints(
                                    minWidth: 48, minHeight: 48),
                                onPressed: onToggleObscure,
                                color: ProductColors.textSecondary,
                                icon: Icon(obscurePassword
                                    ? Icons.visibility_outlined
                                    : Icons.visibility_off_outlined),
                              ),
                            ),
                          ),
                        ),
                      ),
                      SilkAnimatedSize(
                        child: problem == null
                            ? const SizedBox(width: double.infinity)
                            : Padding(
                                padding: const EdgeInsets.only(top: 14),
                                child: _notice(problem!),
                              ),
                      ),
                      const SizedBox(height: 18),
                      JadeButton(
                        label: submitting ? 'Signing in' : 'Sign in',
                        busy: submitting,
                        onPressed: submitting ? null : onSubmit,
                      ),
                      const SizedBox(height: ProductSpacing.x1),
                      Center(
                        child: SilkTextAction(
                          label: 'Trouble signing in?',
                          onPressed: () => _showHelp(context),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            );
            final gutter = constraints.maxWidth > 460 + side * 2
                ? (constraints.maxWidth - 460) / 2
                : side;
            final bottom = wide ? ProductSpacing.x8 : ProductSpacing.x4;
            return SingleChildScrollView(
              keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
              padding: EdgeInsets.fromLTRB(gutter, 0, gutter, bottom),
              child: ConstrainedBox(
                // Fill the viewport so the form card sits at the bottom;
                // taller content (keyboard, big text) simply scrolls.
                constraints: BoxConstraints(
                    minHeight: (constraints.maxHeight - bottom)
                        .clamp(0, double.infinity)),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [hero, form],
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}

class _FieldLabel extends StatelessWidget {
  const _FieldLabel(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return ExcludeSemantics(
      child: Padding(
        padding: const EdgeInsetsDirectional.only(start: 2, bottom: 6),
        child: Text(text,
            style: const TextStyle(
                color: silkLabel, fontSize: 13, fontWeight: FontWeight.w600)),
      ),
    );
  }
}

/// Lockout notice with a live minute countdown when the server named one.
class _LockoutNotice extends StatefulWidget {
  const _LockoutNotice({super.key, this.minutes});

  final int? minutes;

  @override
  State<_LockoutNotice> createState() => _LockoutNoticeState();
}

class _LockoutNoticeState extends State<_LockoutNotice> {
  Timer? _timer;
  late int? _left = widget.minutes;

  @override
  void initState() {
    super.initState();
    if (_left != null && _left! > 0) {
      _timer = Timer.periodic(const Duration(minutes: 1), (t) {
        if (!mounted) return;
        setState(() => _left = (_left! - 1).clamp(0, 1 << 20));
        if (_left == 0) t.cancel();
      });
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final min = _left;
    return SilkNotice(
      title: 'Too many attempts',
      mood: SilkMood.warning,
      icon: Icons.lock_clock_outlined,
      message: min == null
          ? 'Sign in is paused for a few minutes. Try again shortly.'
          : min == 0
              ? 'You can try signing in again now.'
              : 'Sign in is paused. Try again in $min ${min == 1 ? 'minute' : 'minutes'}.',
    );
  }
}

class _CreatePasswordSheet extends StatelessWidget {
  const _CreatePasswordSheet({
    required this.auth,
    required this.currentPassword,
  });

  final StudentAuthService auth;
  final String currentPassword;

  @override
  Widget build(BuildContext context) {
    return CreatePasswordForm(
      onSubmit: (newPassword) => auth.changePassword(
        currentPassword: currentPassword,
        newPassword: newPassword,
      ),
      onDone: () {
        FocusManager.instance.primaryFocus?.unfocus();
        Navigator.of(context).pop(true);
      },
    );
  }
}

/// Forced password change: strength meter, rule checklist, mismatch hint,
/// submit error and a short success state. [onSubmit] does the work (and
/// throws on failure); [onDone] runs after the success state was shown.
class CreatePasswordForm extends StatefulWidget {
  const CreatePasswordForm({
    super.key,
    required this.onSubmit,
    required this.onDone,
    this.successDelay = const Duration(milliseconds: 700),
  });

  final Future<void> Function(String newPassword) onSubmit;
  final VoidCallback onDone;
  final Duration successDelay;

  @override
  State<CreatePasswordForm> createState() => _CreatePasswordFormState();
}

class _CreatePasswordFormState extends State<CreatePasswordForm> {
  static const _minLength = 14;
  final newPassword = TextEditingController();
  final confirmPassword = TextEditingController();
  bool obscure = true;
  bool saving = false;
  bool done = false;
  String? sheetError;

  @override
  void dispose() {
    newPassword.dispose();
    confirmPassword.dispose();
    super.dispose();
  }

  bool get _kindsOk => passwordKinds(newPassword.text) >= 3;
  bool get _longEnough => newPassword.text.length >= _minLength;
  bool get _matches =>
      confirmPassword.text.isNotEmpty &&
      confirmPassword.text == newPassword.text;

  Future<void> _submit() async {
    if (saving) return;
    if (newPassword.text != confirmPassword.text) {
      setState(() => sheetError = 'The passwords do not match.');
      return;
    }
    setState(() {
      saving = true;
      sheetError = null;
    });
    try {
      await widget.onSubmit(newPassword.text);
      if (!mounted) return;
      setState(() => done = true);
      await Future<void>.delayed(widget.successDelay);
      if (mounted) widget.onDone();
    } catch (error) {
      if (mounted) {
        setState(() {
          saving = false;
          sheetError = error.toString().replaceFirst('Bad state: ', '');
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final inset = MediaQuery.viewInsetsOf(context).bottom;
    final theme = Theme.of(context);
    final showMismatch =
        confirmPassword.text.isNotEmpty && !_matches && !saving;
    const fieldStyle = TextStyle(
        fontSize: 16,
        fontWeight: FontWeight.w500,
        color: ProductColors.textPrimary);
    return PopScope(
      canPop: false,
      child: SingleChildScrollView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        padding: EdgeInsets.fromLTRB(
          ProductSpacing.x5,
          ProductSpacing.x6,
          ProductSpacing.x5,
          ProductSpacing.x5 + inset,
        ),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: AnimatedSwitcher(
              duration: silkMotion(context),
              child: done
                  ? Column(
                      key: const ValueKey('done'),
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const SilkIconBadge(
                            icon: Icons.check_rounded, size: 88),
                        const SizedBox(height: ProductSpacing.x5),
                        Semantics(
                          liveRegion: true,
                          child: Text('Password updated',
                              textAlign: TextAlign.center,
                              style: theme.textTheme.titleLarge
                                  ?.copyWith(fontSize: 22)),
                        ),
                        const SizedBox(height: ProductSpacing.x2),
                        Text('Sign in again with your new password.',
                            textAlign: TextAlign.center,
                            style: theme.textTheme.bodyMedium),
                      ],
                    )
                  : Column(
                      key: const ValueKey('form'),
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const Align(
                          alignment: AlignmentDirectional.centerStart,
                          child:
                              SilkIconChip(icon: Icons.key_rounded, size: 48),
                        ),
                        const SizedBox(height: ProductSpacing.x4),
                        Semantics(
                          header: true,
                          child: Text('Create your password',
                              style: theme.textTheme.headlineSmall?.copyWith(
                                  fontSize: 26,
                                  fontWeight: FontWeight.w700,
                                  letterSpacing: -0.6)),
                        ),
                        const SizedBox(height: ProductSpacing.x2),
                        Text(
                          'Your temporary password must be replaced before attendance services can be used.',
                          style: theme.textTheme.bodyMedium,
                        ),
                        const SizedBox(height: ProductSpacing.x5),
                        TextField(
                          controller: newPassword,
                          obscureText: obscure,
                          enabled: !saving,
                          maxLines: 1,
                          style: fieldStyle,
                          textInputAction: TextInputAction.next,
                          autofillHints: const [AutofillHints.newPassword],
                          scrollPadding: EdgeInsets.only(bottom: inset + 24),
                          onChanged: (_) => setState(() {}),
                          decoration: silkInputDecoration(
                            labelText: 'New password',
                            suffixIcon: IconButton(
                              tooltip:
                                  obscure ? 'Show passwords' : 'Hide passwords',
                              constraints: const BoxConstraints(
                                  minWidth: 48, minHeight: 48),
                              onPressed: () =>
                                  setState(() => obscure = !obscure),
                              icon: Icon(obscure
                                  ? Icons.visibility_outlined
                                  : Icons.visibility_off_outlined),
                            ),
                          ),
                        ),
                        const SizedBox(height: ProductSpacing.x3),
                        SilkStrengthMeter(
                            strength: passwordStrength(newPassword.text,
                                minLength: _minLength)),
                        const SizedBox(height: ProductSpacing.x4),
                        TextField(
                          controller: confirmPassword,
                          obscureText: obscure,
                          enabled: !saving,
                          maxLines: 1,
                          style: fieldStyle,
                          textInputAction: TextInputAction.done,
                          autofillHints: const [AutofillHints.newPassword],
                          scrollPadding: EdgeInsets.only(bottom: inset + 24),
                          onChanged: (_) => setState(() {}),
                          onSubmitted: (_) => saving ? null : _submit(),
                          decoration: silkInputDecoration(
                            labelText: 'Confirm new password',
                            errorText: showMismatch
                                ? 'The passwords do not match.'
                                : null,
                          ),
                        ),
                        const SizedBox(height: ProductSpacing.x3),
                        SatinCard(
                          radius: 18,
                          padding: const EdgeInsets.fromLTRB(14, 8, 14, 12),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              SilkCheckRule(
                                  ok: _longEnough,
                                  label: 'At least $_minLength characters'),
                              SilkCheckRule(
                                  ok: _kindsOk,
                                  label:
                                      'Three of: lowercase, uppercase, number, symbol'),
                              SilkCheckRule(
                                  ok: _matches, label: 'Both passwords match'),
                            ],
                          ),
                        ),
                        if (sheetError != null) ...[
                          const SizedBox(height: ProductSpacing.x3),
                          SilkNotice(
                            title: 'Could not set password',
                            message: sheetError!,
                          ),
                        ],
                        const SizedBox(height: ProductSpacing.x5),
                        JadeButton(
                          onPressed: saving ? null : _submit,
                          busy: saving,
                          icon: Icons.check_rounded,
                          label: saving ? 'Saving' : 'Set password',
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
