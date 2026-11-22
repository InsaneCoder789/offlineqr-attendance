import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/database/local_database.dart';
import '../../core/sync/upload_queue.dart';
import '../../ui/product_theme.dart';
import '../../ui/responsive.dart';
import '../../ui/silk/network_skeleton.dart';
import '../../ui/silk/silk.dart';
import '../../ui/state_views.dart';

/// Every scan that has not reached the server yet, with a plain-language
/// state, a "Sync now" button and the last successful sync time.
class UploadQueuePage extends StatefulWidget {
  const UploadQueuePage({super.key, required this.database, this.onSyncNow});

  final LocalAttendanceDatabase database;

  /// Runs a full sync. The button is hidden when null.
  final Future<void> Function()? onSyncNow;

  @override
  State<UploadQueuePage> createState() => _UploadQueuePageState();
}

class _UploadQueuePageState extends State<UploadQueuePage> {
  List<AttendanceLogEntry> _entries = const [];
  DateTime? _lastSynced;
  Object? _error;
  bool _syncing = false;
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  void _load() {
    try {
      _entries = widget.database.getUploadQueue();
      _lastSynced = widget.database.lastSuccessfulSyncAt();
      _error = null;
    } catch (error) {
      _error = error;
    }
    _armTick();
  }

  /// Re-render once a second only while a "retry in N s" countdown is shown.
  void _armTick() {
    _tick?.cancel();
    _tick = null;
    final now = DateTime.now();
    final counting = _entries.any((e) =>
        describeQueueEntry(e, now: now).state == QueueItemState.retrying);
    if (!counting) return;
    _tick = Timer(const Duration(seconds: 1), () {
      if (!mounted) return;
      setState(_load);
    });
  }

  Future<void> _syncNow() async {
    final run = widget.onSyncNow;
    if (run == null || _syncing) return;
    setState(() => _syncing = true);
    try {
      await run();
    } catch (_) {
      // The shell already surfaces the failure; the list shows the outcome.
    }
    if (!mounted) return;
    setState(() {
      _syncing = false;
      _load();
    });
  }

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final items = [
      for (final e in _entries) describeQueueEntry(e, now: now),
    ];
    final attention = items.where((i) => i.needsAttention).length;
    final phase = ConnectionScope.phaseOf(context);
    final text = Theme.of(context).textTheme;
    return SilkScaffold(
      intensity: 0.7,
      appBar: AppBar(
          backgroundColor: Colors.transparent,
          title: const Text('Upload queue')),
      body: SafeArea(
        child: ConnectionBoundary(
          updatedAt: _lastSynced,
          child: LayoutBuilder(builder: (context, c) {
            final base = c.maxWidth >= Breakpoints.medium
                ? ProductSpacing.x6
                : ProductSpacing.x4;
            final side = ((c.maxWidth - 640) / 2).clamp(base, double.infinity);
            return CustomScrollView(
              physics: const AlwaysScrollableScrollPhysics(),
              slivers: [
                SliverPadding(
                  padding:
                      EdgeInsets.fromLTRB(side, ProductSpacing.x4, side, 0),
                  sliver: SliverList(
                    delegate: SliverChildListDelegate([
                      _Summary(
                        lastSynced: _lastSynced,
                        waiting: items.length - attention,
                        attention: attention,
                        offline: phase == ConnectionPhase.offline,
                      ),
                      if (widget.onSyncNow != null) ...[
                        const SizedBox(height: ProductSpacing.x3),
                        JadeButton(
                          label: _syncing ? 'Syncing…' : 'Sync now',
                          icon: Icons.sync_rounded,
                          busy: _syncing,
                          onPressed: _syncing ? null : _syncNow,
                        ),
                      ],
                      const SizedBox(height: ProductSpacing.x4),
                      if (_error != null)
                        StateView.error(
                          compact: true,
                          title: 'Could not read the queue',
                          message: 'Your saved scans are safe on this phone.',
                          onAction: () => setState(_load),
                        )
                      else if (items.isEmpty)
                        const StateView.empty(
                          compact: true,
                          icon: Icons.cloud_done_outlined,
                          title: 'Nothing waiting',
                          message:
                              'Every scan on this phone has reached the server.',
                        )
                      else
                        Text(
                            '${items.length} ${items.length == 1 ? 'scan' : 'scans'}',
                            style: text.labelMedium),
                      const SizedBox(height: ProductSpacing.x2),
                    ]),
                  ),
                ),
                if (_error == null && items.isNotEmpty)
                  SliverPadding(
                    padding:
                        EdgeInsets.fromLTRB(side, 0, side, ProductSpacing.x8),
                    sliver: SliverList.builder(
                      itemCount: items.length,
                      itemBuilder: (context, i) => Padding(
                        padding:
                            const EdgeInsets.only(bottom: ProductSpacing.x3),
                        child: _QueueRow(item: items[i]),
                      ),
                    ),
                  ),
              ],
            );
          }),
        ),
      ),
    );
  }
}

class _Summary extends StatelessWidget {
  const _Summary(
      {required this.lastSynced,
      required this.waiting,
      required this.attention,
      required this.offline});

  final DateTime? lastSynced;
  final int waiting;
  final int attention;
  final bool offline;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final last = lastSynced == null
        ? 'Not synced yet'
        : 'Last successful sync ${timeAgo(lastSynced!, DateTime.now())}';
    return SatinCard(
      radius: 22,
      padding: const EdgeInsets.all(ProductSpacing.x4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(last,
              key: const ValueKey('queue-last-sync'),
              style: text.titleMedium?.copyWith(fontWeight: FontWeight.w600)),
          const SizedBox(height: ProductSpacing.x2),
          Wrap(
            spacing: ProductSpacing.x2,
            runSpacing: ProductSpacing.x2,
            children: [
              if (waiting > 0)
                SilkPill(
                    label: '$waiting waiting',
                    color: SilkPalette.amber,
                    icon: Icons.schedule_rounded),
              if (attention > 0)
                SilkPill(
                    label: '$attention need attention',
                    color: SilkPalette.coral,
                    icon: Icons.error_outline_rounded),
            ],
          ),
          if (offline) ...[
            const SizedBox(height: ProductSpacing.x3),
            Text(
                'You are offline. Scans stay safe on this phone and upload by themselves when you are back online.',
                style: text.bodySmall),
          ],
        ],
      ),
    );
  }
}

String _when(String iso) {
  final d = DateTime.tryParse(iso);
  if (d == null) return iso;
  final p = d.isUtc ? d.add(const Duration(hours: 5, minutes: 30)) : d;
  String two(int v) => v.toString().padLeft(2, '0');
  return '${two(p.day)}/${two(p.month)}/${p.year} ${two(p.hour)}:${two(p.minute)}';
}

class _QueueRow extends StatelessWidget {
  const _QueueRow({required this.item});

  final UploadQueueItem item;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final (color, icon) = switch (item.state) {
      QueueItemState.waiting => (SilkPalette.amber, Icons.schedule_rounded),
      QueueItemState.uploading => (ProductColors.info, Icons.sync_rounded),
      QueueItemState.retrying => (SilkPalette.amber, Icons.replay_rounded),
      QueueItemState.needsReview => (
          SilkPalette.coral,
          Icons.error_outline_rounded
        ),
      QueueItemState.tooLate => (
          SilkPalette.coral,
          Icons.hourglass_disabled_rounded
        ),
    };
    final fg = SilkPalette.inkOn(color, background: Colors.white);
    final e = item.entry;
    return SatinCard(
      radius: 20,
      padding: const EdgeInsets.all(ProductSpacing.x4),
      semanticLabel:
          '${e.courseCode} ${e.sectionCode}, ${item.label}. ${item.detail}',
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: SilkPalette.tint(color, 0.14),
              borderRadius: BorderRadius.circular(14),
            ),
            child: Icon(icon, color: fg, size: 20),
          ),
          const SizedBox(width: ProductSpacing.x3),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('${e.courseCode} · ${e.sectionCode}',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: text.titleMedium
                        ?.copyWith(fontSize: 15, fontWeight: FontWeight.w600)),
                Text(e.courseName,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: text.bodySmall),
                const SizedBox(height: 2),
                Text(item.label,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: text.bodyMedium?.copyWith(
                        color: fg, fontWeight: FontWeight.w700, fontSize: 13)),
                Text('Scanned ${_when(e.recordedAt)}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: text.bodySmall),
                const SizedBox(height: ProductSpacing.x1),
                Text(item.detail,
                    maxLines: 6,
                    overflow: TextOverflow.ellipsis,
                    style: text.bodySmall?.copyWith(height: 1.4)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
