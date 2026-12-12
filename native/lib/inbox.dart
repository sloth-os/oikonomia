import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';

import 'model.dart';
import 'tasks.dart';
import 'workspace.dart';

class Inbox extends StatefulWidget {
  final Workspace api;
  final File model;
  final bool installed;
  const Inbox({
    super.key,
    required this.api,
    required this.model,
    required this.installed,
  });
  @override
  State<Inbox> createState() => _InboxState();
}

class _InboxState extends State<Inbox> {
  Workspace get api => widget.api;
  late bool installed = widget.installed;
  late int? destination = api.id;
  late final AppLifecycleListener lifecycle;
  late final Timer timer;
  bool foreground = true;
  bool enabled = false;
  bool claiming = false;
  String? generating;
  int? downloaded;
  String? error;
  String status = 'open';
  int total = 0, page = 1, revision = 0;
  List<Json>? items;

  @override
  void initState() {
    super.initState();
    lifecycle = AppLifecycleListener(
      onStateChange: (state) {
        foreground =
            state == AppLifecycleState.resumed ||
            (api.kind == 'desktop' && state == AppLifecycleState.inactive);
        if (foreground) refresh();
      },
    );
    timer = Timer.periodic(const Duration(seconds: 5), (t) {
      if (!foreground) return;
      if (enabled) work();
      if (t.tick % 4 == 0) refresh(heartbeat: true);
    });
    refresh();
  }

  @override
  void dispose() {
    timer.cancel();
    lifecycle.dispose();
    super.dispose();
  }

  void message(String text) {
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
    }
  }

  Future<void> refresh({bool heartbeat = false}) async {
    final current = ++revision;
    try {
      if (heartbeat) await api.register(installed);
      final result = await api.tasks(destination, status, page);
      if (!mounted || current != revision) return;
      setState(() {
        items = (result['items'] as List).cast<Json>();
        total = result['total'] as int;
        error = null;
      });
      if (items!.isEmpty && page > 1) changePage(page - 1);
    } catch (e) {
      if (mounted && current == revision) {
        setState(() => error = describeError(e));
      }
    }
  }

  void changePage(int n) {
    setState(() {
      page = n;
      items = null;
    });
    refresh();
  }

  Future<void> install() async {
    setState(() => downloaded = 0);
    try {
      await download(widget.model, (n) {
        if (mounted && n - downloaded! >= 1000000) {
          setState(() => downloaded = n);
        }
      });
      await api.register(true);
      if (mounted) setState(() => installed = true);
    } catch (e) {
      message(
        'Could not install Qwen. Check the connection and free space, then try again.',
      );
    } finally {
      if (mounted) setState(() => downloaded = null);
    }
  }

  Future<void> work() async {
    if (claiming || !enabled || !foreground || !installed) return;
    setState(() => claiming = true);
    try {
      final ran = await api.runNext((job) async {
        if (mounted) {
          setState(() => generating = job['title'] as String);
          refresh();
        }
        return infer(widget.model, job);
      });
      if (ran) {
        message('Draft ready for review.');
        await refresh();
      }
    } catch (e) {
      if (mounted) setState(() => enabled = false);
      message(
        e is WorkspaceError
            ? e.message
            : 'Worker paused. Check the connection and available memory.',
      );
      if (mounted) await refresh();
    } finally {
      if (mounted) {
        setState(() {
          generating = null;
          claiming = false;
        });
      }
    }
  }

  Future<void> addTask() async {
    try {
      final summary = await api.summary();
      if (!mounted) return;
      final saved = await Navigator.of(context).push<Json>(
        MaterialPageRoute(
          builder: (_) => NewTask(
            api: api,
            summary: summary,
            initialDestination: destination ?? api.id,
          ),
        ),
      );
      if (!mounted || saved == null) return;
      destination = saved['deviceId'] as int? ?? 0;
      status = 'open';
      changePage(1);
      if (enabled) work();
    } catch (e) {
      message(describeError(e));
    }
  }

  Future<void> open(Json task) async {
    final action = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => TaskDetails(task: task),
    );
    if (action == null || !mounted) return;
    try {
      await api.action(task, action);
      if (enabled && action == 'run') work();
    } catch (e) {
      message(describeError(e));
    }
    if (mounted) await refresh();
  }

  Widget worker(BuildContext context) {
    final working = generating != null;
    final label = working
        ? 'Running · $generating'
        : downloaded != null
        ? 'Installing Qwen · ${downloaded! ~/ 1000000} MB'
        : enabled
        ? 'Worker on · Keep this app open'
        : installed
        ? 'Qwen installed · Worker off'
        : 'Local Qwen · 639 MB';
    return Card(
      color: const Color(0xffe8efff),
      elevation: 0,
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          spacing: 10,
          children: [
            Row(
              children: [
                Icon(
                  api.kind == 'phone' ? Icons.smartphone : Icons.computer,
                  color: Theme.of(context).colorScheme.primary,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    api.name,
                    style: Theme.of(context).textTheme.titleMedium
                        ?.copyWith(fontWeight: FontWeight.bold),
                  ),
                ),
              ],
            ),
            Text(label, maxLines: 2, overflow: TextOverflow.ellipsis),
            if (working || downloaded != null)
              LinearProgressIndicator(
                value: downloaded == null ? null : downloaded! / modelBytes,
              ),
            if (downloaded == null)
              FilledButton.icon(
                icon: Icon(
                  !installed
                      ? Icons.download
                      : enabled
                      ? Icons.pause
                      : Icons.play_arrow,
                ),
                onPressed: !installed
                    ? install
                    : () {
                        setState(() => enabled = !enabled);
                        if (enabled) work();
                      },
                label: Text(
                  !installed
                      ? 'Download model'
                      : !enabled
                      ? 'Start worker'
                      : working
                      ? 'Pause after task'
                      : 'Pause worker',
                ),
              ),
            if (!enabled && !working && downloaded == null)
              Text(
                'Run queued tasks on this device, one at a time. Drafts sync for review.',
                style: Theme.of(context).textTheme.bodySmall,
              ),
          ],
        ),
      ),
    );
  }

  Widget filters() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      spacing: 10,
      children: [
        SegmentedButton<int>(
          showSelectedIcon: false,
          segments: [
            ButtonSegment(value: api.id, label: const Text('Here')),
            const ButtonSegment(value: 0, label: Text('Server')),
            const ButtonSegment(value: -1, label: Text('All tasks')),
          ],
          selected: {destination ?? -1},
          onSelectionChanged: (selection) {
            destination = selection.first < 0 ? null : selection.first;
            changePage(1);
          },
        ),
        Row(
          children: [
            Expanded(
              child: DropdownButton<String>(
                isExpanded: true,
                underline: const SizedBox(),
                value: status,
                items: [
                  for (final s in [
                    'open',
                    'queued',
                    'review',
                    'blocked',
                    'done',
                  ])
                    DropdownMenuItem(
                      value: s,
                      child: Text(
                        '${statuses[s]}${status == s && items != null ? ' ($total)' : ''}',
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                    ),
                ],
                onChanged: (s) {
                  status = s!;
                  changePage(1);
                },
              ),
            ),
            if (page > 1 || page * 20 < total) ...[
              IconButton(
                tooltip: 'Previous page',
                onPressed: page > 1 ? () => changePage(page - 1) : null,
                icon: const Icon(Icons.chevron_left),
              ),
              Text('$page'),
              IconButton(
                tooltip: 'Next page',
                onPressed: page * 20 < total
                    ? () => changePage(page + 1)
                    : null,
                icon: const Icon(Icons.chevron_right),
              ),
            ],
          ],
        ),
        if (error != null)
          Text(
            error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final wide = MediaQuery.sizeOf(context).width >= 840;
    final busy = claiming || downloaded != null;
    return PopScope(
      canPop: !busy,
      child: Scaffold(
        appBar: AppBar(
          automaticallyImplyLeading: false,
          title: Row(
            children: [
              Image.asset('assets/app-192.png', width: 32),
              const SizedBox(width: 10),
              const Flexible(
                child: Text(
                  'Oikonomia',
                  style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
          actions: [
            IconButton(
              tooltip: 'Refresh',
              onPressed: () => refresh(heartbeat: true),
              icon: const Icon(Icons.refresh),
            ),
            IconButton(
              tooltip: 'Disconnect',
              onPressed: busy ? null : () => Navigator.of(context).pop(),
              icon: const Icon(Icons.logout),
            ),
          ],
        ),
        floatingActionButton: FloatingActionButton.extended(
          onPressed: addTask,
          icon: const Icon(Icons.add),
          label: const Text('New task'),
        ),
        body: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 1100),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (wide)
                    SizedBox(
                      width: 330,
                      child: ListView(
                        padding: const EdgeInsets.all(24),
                        children: [
                          ClipRRect(
                            borderRadius: BorderRadius.circular(16),
                            child: Image.asset(
                              'assets/coast.png',
                              height: 140,
                              fit: BoxFit.cover,
                              alignment: Alignment.centerRight,
                            ),
                          ),
                          const SizedBox(height: 16),
                          worker(context),
                        ],
                      ),
                    ),
                  Expanded(
                    child: RefreshIndicator(
                      onRefresh: refresh,
                      child: ListView(
                        physics: const AlwaysScrollableScrollPhysics(),
                        padding: const EdgeInsets.fromLTRB(16, 20, 16, 100),
                        children: [
                          if (!wide) ...[
                            worker(context),
                            const SizedBox(height: 16),
                          ],
                          filters(),
                          if (items == null && error == null)
                            const LinearProgressIndicator(),
                          if (items?.isEmpty == true)
                            const Padding(
                              padding: EdgeInsets.symmetric(vertical: 48),
                              child: Column(
                                spacing: 12,
                                children: [
                                  Icon(
                                    Icons.task_alt,
                                    size: 36,
                                    color: Color(0xff315de7),
                                  ),
                                  Text('No tasks in this view.'),
                                ],
                              ),
                            ),
                          for (final task in items ?? <Json>[])
                            TaskTile(task: task, open: () => open(task)),
                        ],
                      ),
                    ),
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
