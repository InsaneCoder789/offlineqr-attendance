import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../ui/dark_kit_extra_b.dart';
import '../../ui/product_theme.dart';
import '../../ui/responsive.dart';
import '../../ui/silk/silk.dart';
import '../../ui/silk/silk_extra_b.dart';

/// Opens [uri] outside the app. Returns false when it could not be opened.
typedef PortalLauncher = Future<bool> Function(Uri uri);

Future<bool> _defaultLauncher(Uri uri) =>
    launchUrl(uri, mode: LaunchMode.externalApplication);

class StudentPortalsPage extends StatelessWidget {
  const StudentPortalsPage({
    super.key,
    this.academicPortalUri,
    this.learningPortalUri,
    this.launcher = _defaultLauncher,
  });

  static const academicUrl = String.fromEnvironment('ACADEMIC_PORTAL_URL');
  static const learningUrl = String.fromEnvironment('LEARNING_PORTAL_URL');

  /// Overrides the build-time portal addresses (used by tests and previews).
  final Uri? academicPortalUri;
  final Uri? learningPortalUri;
  final PortalLauncher launcher;

  static Uri? configuredPortal(String value) {
    final uri = Uri.tryParse(value);
    return uri != null && uri.scheme == 'https' && uri.host.isNotEmpty
        ? uri
        : null;
  }

  @override
  Widget build(BuildContext context) {
    final academic = academicPortalUri ?? configuredPortal(academicUrl);
    final learning = learningPortalUri ?? configuredPortal(learningUrl);
    final theme = Theme.of(context);
    return SilkScaffold(
      intensity: 0.8,
      body: SafeArea(
        child: AdaptivePage(
          children: [
            const SizedBox(height: ProductSpacing.x6),
            FadeSlideIn(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Semantics(
                      header: true,
                      child: Text('Institution services',
                          style: theme.textTheme.headlineMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                              fontSize: 30,
                              letterSpacing: -0.6)),
                    ),
                  ),
                  const SizedBox(width: ProductSpacing.x2),
                  IconButton(
                    tooltip: 'About services',
                    constraints:
                        const BoxConstraints(minWidth: 48, minHeight: 48),
                    color: ProductColors.textSecondary,
                    onPressed: () => showSilkSheet<void>(
                      context,
                      builder: (_) => const SilkInfoSheet(
                        icon: Icons.apps_rounded,
                        title: 'About institution services',
                        lines: [
                          'These tiles open your institution\'s own websites in your browser. OfflineQR does not sign you in to them or see what you do there.',
                          'A tile marked Not set up has not been linked by your institution yet. Tap it to see who to contact.',
                          'Attendance and scanning work without any of these services.',
                        ],
                        closeLabel: 'Got it',
                      ),
                    ),
                    icon: const Icon(Icons.help_outline_rounded),
                  ),
                ],
              ),
            ),
            const SizedBox(height: ProductSpacing.x2),
            FadeSlideIn(
              index: 1,
              child: Text(
                'Open the university services connected to your academic life.',
                style: theme.textTheme.bodyLarge?.copyWith(
                    color: ProductColors.textSecondary, fontSize: 15),
              ),
            ),
            const SizedBox(height: ProductSpacing.x6),
            _PortalTile(
              key: ValueKey(('academic', academic)),
              index: 2,
              title: 'Academic portal',
              subtitle: 'Academic profile, examinations, fees and records',
              url: academic,
              icon: Icons.account_balance_rounded,
              accent: ProductColors.brandPrimary,
              launcher: launcher,
            ),
            const SizedBox(height: ProductSpacing.x4),
            _PortalTile(
              key: ValueKey(('learning', learning)),
              index: 3,
              title: 'Learning portal',
              subtitle: 'Course resources and classroom learning tools',
              url: learning,
              icon: Icons.school_outlined,
              accent: ProductColors.info,
              launcher: launcher,
            ),
            if (academic == null || learning == null) ...[
              const SizedBox(height: ProductSpacing.x5),
              const SilkNotice(
                title: 'Some services are not linked',
                message:
                    'Services appear here once your institution configures them.',
                mood: SilkMood.warning,
                liveRegion: false,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _PortalTile extends StatefulWidget {
  const _PortalTile({
    super.key,
    required this.title,
    required this.subtitle,
    required this.url,
    required this.icon,
    required this.accent,
    required this.launcher,
    this.index = 0,
  });

  final String title;
  final String subtitle;
  final Uri? url;
  final IconData icon;
  final Color accent;
  final PortalLauncher launcher;
  final int index;

  @override
  State<_PortalTile> createState() => _PortalTileState();
}

class _PortalTileState extends State<_PortalTile> {
  bool _opening = false;
  bool _failed = false;

  Future<void> _open() async {
    final url = widget.url;
    if (url == null || _opening) return;
    setState(() {
      _opening = true;
      _failed = false;
    });
    var opened = false;
    try {
      opened = await widget.launcher(url);
    } catch (_) {
      opened = false;
    }
    if (!mounted) return;
    setState(() {
      _opening = false;
      _failed = !opened;
    });
  }

  void _showNotSetUp() {
    showSilkSheet<void>(
      context,
      builder: (_) => PortalNotSetUpSheet(portalName: widget.title),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final configured = widget.url != null;
    final c = widget.accent;
    return FadeSlideIn(
      index: widget.index,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          MergeSemantics(
            child: Semantics(
              button: true,
              hint:
                  configured ? 'Opens in your browser' : 'Shows who to contact',
              child: SatinCard(
                radius: 28,
                glow: c,
                padding: EdgeInsets.zero,
                onTap: configured ? _open : _showNotSetUp,
                child: Padding(
                  padding: const EdgeInsets.all(ProductSpacing.x5),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          SilkIconChip(icon: widget.icon, color: c, size: 56),
                          const SizedBox(width: ProductSpacing.x3),
                          Expanded(
                            child: Align(
                              alignment: AlignmentDirectional.centerStart,
                              child: configured
                                  ? const SilkPill(
                                      label: 'Ready', icon: Icons.link_rounded)
                                  : const SilkPill(
                                      label: 'Not set up',
                                      color: SilkPalette.amber,
                                      icon: Icons.settings_suggest_outlined,
                                    ),
                            ),
                          ),
                          const SizedBox(width: ProductSpacing.x3),
                          Container(
                            width: 44,
                            height: 44,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: Colors.white,
                              border: Border.all(color: SilkPalette.hairline),
                              boxShadow: SilkPalette.floatShadow,
                            ),
                            child: _opening
                                ? Padding(
                                    padding: const EdgeInsets.all(12),
                                    child: CircularProgressIndicator(
                                        strokeWidth: 2, color: c),
                                  )
                                : Icon(
                                    configured
                                        ? Icons.north_east_rounded
                                        : Icons.info_outline_rounded,
                                    color: ProductColors.textPrimary,
                                    size: 20,
                                  ),
                          ),
                        ],
                      ),
                      const SizedBox(height: ProductSpacing.x5),
                      Text(widget.title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.headlineSmall?.copyWith(
                              fontSize: 22,
                              fontWeight: FontWeight.w700,
                              letterSpacing: -0.4)),
                      const SizedBox(height: ProductSpacing.x1),
                      Text(
                        configured
                            ? widget.subtitle
                            : 'Your institution has not set this up yet. Tap to see who to contact.',
                        maxLines: 4,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodyMedium,
                      ),
                      if (configured) ...[
                        const SizedBox(height: ProductSpacing.x3),
                        Text(
                          widget.url!.host,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.labelMedium?.copyWith(
                              color: SilkPalette.inkOn(c,
                                  background: Colors.white),
                              fontWeight: FontWeight.w600,
                              letterSpacing: 0.2),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
          SilkAnimatedSize(
            child: _failed
                ? Padding(
                    padding: const EdgeInsets.only(top: ProductSpacing.x3),
                    child: SilkNotice(
                      message:
                          '${widget.title} could not be opened. Check your connection or browser, then try again.',
                      action: SilkTextAction(
                          label: 'Try again',
                          color: SilkPalette.coralText,
                          onPressed: _open),
                    ),
                  )
                : const SizedBox(width: double.infinity),
          ),
        ],
      ),
    );
  }
}

/// Bottom sheet explaining that a portal is not configured and who to ask.
class PortalNotSetUpSheet extends StatelessWidget {
  const PortalNotSetUpSheet({super.key, required this.portalName});

  final String portalName;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
            ProductSpacing.x5, 0, ProductSpacing.x5, ProductSpacing.x5),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Align(
              alignment: AlignmentDirectional.centerStart,
              child: SilkIconChip(
                  icon: Icons.settings_suggest_outlined,
                  mood: SilkMood.warning,
                  size: 48),
            ),
            const SizedBox(height: ProductSpacing.x3),
            Text('$portalName is not set up',
                style: text.headlineSmall?.copyWith(
                    fontWeight: FontWeight.w700, letterSpacing: -0.4)),
            const SizedBox(height: ProductSpacing.x2),
            Text(
              'This app has not been linked to your institution\'s $portalName yet, so there is nothing to open. '
              'Your attendance and scanning are not affected.',
              style: text.bodyMedium,
            ),
            const SizedBox(height: ProductSpacing.x4),
            Semantics(
              header: true,
              child: Text('Who to contact',
                  style: text.titleMedium
                      ?.copyWith(color: ProductColors.textPrimary)),
            ),
            const SizedBox(height: ProductSpacing.x3),
            const _ContactLine(
                icon: Icons.apartment_rounded,
                text: 'Your department or academic office'),
            const _ContactLine(
                icon: Icons.support_agent_rounded,
                text: 'The university IT helpdesk'),
            const _ContactLine(
                icon: Icons.person_outline_rounded,
                text: 'Your class coordinator or faculty advisor'),
            const SizedBox(height: ProductSpacing.x2),
            Text(
                'Ask them to enable this service for the OfflineQR app. It appears here automatically after an update.',
                style: text.bodySmall),
            const SizedBox(height: ProductSpacing.x4),
            JadeButton(
                label: 'Got it',
                onPressed: () => Navigator.of(context).maybePop()),
          ],
        ),
      ),
    );
  }
}

class _ContactLine extends StatelessWidget {
  const _ContactLine({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: ProductSpacing.x3),
      child: Row(
        children: [
          SilkIconChip(icon: icon, size: 32),
          const SizedBox(width: ProductSpacing.x3),
          Expanded(
              child: Text(text,
                  style: Theme.of(context)
                      .textTheme
                      .bodyMedium
                      ?.copyWith(color: ProductColors.textPrimary))),
        ],
      ),
    );
  }
}
