import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'workspace.dart';

const statuses = {
  'open': 'Open tasks',
  'todo': 'To do',
  'progress': 'In progress',
  'queued': 'Queued',
  'running': 'Running',
  'blocked': 'Blocked',
  'review': 'In review',
  'done': 'Completed',
};

String describeError(Object e) => e is WorkspaceError
    ? e.message
    : 'Sync failed. Check the workspace connection and refresh.';

String location(Json task) =>
    task['deviceName'] as String? ?? 'Workspace server';

class TaskTile extends StatelessWidget {
  final Json task;
  final VoidCallback open;
  const TaskTile({super.key, required this.task, required this.open});

  @override
  Widget build(BuildContext context) {
    final title = task['title'] as String;
    final state = task['status'];
    final color = switch (state) {
      'blocked' => Colors.red.shade800,
      'review' => Colors.deepPurple,
      'done' => Colors.green.shade800,
      _ => Theme.of(context).colorScheme.primary,
    };
    return Card(
      margin: const EdgeInsets.only(top: 10),
      elevation: 0,
      color: Colors.white,
      clipBehavior: Clip.antiAlias,
      child: ListTile(
        onTap: open,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        leading: task['avatar'] == null
            ? const CircleAvatar(child: Icon(Icons.person_outline))
            : ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: Image.asset(
                  'assets/${task['avatar']}.png',
                  width: 40,
                  height: 40,
                  filterQuality: FilterQuality.none,
                ),
              ),
        title: Text(
          title,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontWeight: FontWeight.w600),
        ),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              "${task['agentName'] ?? 'Myself'} · ${location(task)}",
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            Text(
              "${statuses[state]}${task['priority'] == 'High' ? '  ·  High priority' : ''}",
              style: TextStyle(color: color, fontWeight: FontWeight.w600),
            ),
          ],
        ),
        trailing: const Icon(Icons.chevron_right, size: 20),
      ),
    );
  }
}

class TaskDetails extends StatelessWidget {
  final Json task;
  const TaskDetails({super.key, required this.task});

  @override
  Widget build(BuildContext context) {
    final status = task['status'];
    final editable = ['todo', 'progress', 'blocked'].contains(status);
    final remote = ['openai', 'anthropic'].contains(task['model']);
    final result = task['result'] as String;
    final text = Theme.of(context).textTheme;
    final actions = {
      if (editable &&
          task['agentId'] != null &&
          (!remote || task['cloud'] == 1))
        'run': 'Queue agent',
      if (status == 'todo') 'start': 'Start manually',
      if (editable) 'complete': 'Mark complete',
      if (status == 'progress' || status == 'running' || status == 'queued')
        'stop': 'Stop',
      if (status == 'review') 'approve': 'Approve & complete',
      if (status == 'review') 'revise': 'Return for revision',
      if (status == 'done') 'reopen': 'Reopen',
    };
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(24, 0, 24, 32),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          spacing: 14,
          children: [
            Text(task['title'], style: text.headlineSmall),
            Text(
              "${statuses[status]} · ${location(task)}\n${task['agentName'] ?? 'Myself'} · ${task['scenario']} · ${task['target']}",
            ),
            if (task['due'] != '')
              Text("Due ${(task['due'] as String).replaceFirst('T', ' ')}"),
            if (task['notes'] != '') SelectableText(task['notes']),
            if (task['reason'] != '')
              Text(
                task['reason'],
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            if (editable && remote && task['cloud'] != 1)
              const Text(
                'Enable external processing in the workspace task editor before running this agent.',
              ),
            if (result.isNotEmpty) ...[
              const Divider(),
              Text('${task['resultModel']} draft', style: text.titleMedium),
              SelectableText(result),
              TextButton.icon(
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: result));
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('Draft copied')),
                    );
                  }
                },
                icon: const Icon(Icons.copy),
                label: const Text('Copy draft'),
              ),
            ],
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final action in actions.entries)
                  FilledButton.tonal(
                    onPressed: () => Navigator.pop(context, action.key),
                    child: Text(action.value),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class NewTask extends StatefulWidget {
  final Workspace api;
  final Json summary;
  final int initialDestination;
  const NewTask({
    super.key,
    required this.api,
    required this.summary,
    required this.initialDestination,
  });
  @override
  State<NewTask> createState() => _NewTaskState();
}

class _NewTaskState extends State<NewTask> {
  final title = TextEditingController(), notes = TextEditingController();
  late int destination = widget.initialDestination;
  late final spaces = (widget.summary['spaces'] as List).cast<Json>();
  late final devices = (widget.summary['devices'] as List).cast<Json>();
  late int space = spaces.first['id'];
  String scenario = 'Plan', target = 'Checklist', priority = 'Medium';
  Json? agent;
  bool allowed = false, busy = false;
  String? error;
  bool get remote => ['openai', 'anthropic'].contains(agent?['model']);

  @override
  void dispose() {
    title.dispose();
    notes.dispose();
    super.dispose();
  }

  Future<void> save(bool queue) async {
    if (title.text.trim().isEmpty) {
      setState(() => error = 'Enter a task name.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final saved = await widget.api.request('tasks', {
        'title': title.text.trim(),
        'notes': notes.text,
        'spaceId': space,
        'deviceId': destination == 0 ? null : destination,
        'priority': priority,
        'scenario': scenario,
        'target': target,
        'agentId': agent?['id'],
        'cloud': remote && allowed ? 1 : 0,
      });
      if (queue) {
        try {
          await widget.api.action(saved, 'run');
        } catch (e) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(content: Text('Task saved. ${describeError(e)}')),
            );
          }
        }
      }
      if (mounted) Navigator.pop(context, saved);
    } catch (e) {
      if (mounted) {
        setState(() {
          error = describeError(e);
          busy = false;
        });
      }
    }
  }

  Future<void> chooseAgent() async {
    final selected = await showDialog<Json>(
      context: context,
      builder: (_) => AgentPicker(
        api: widget.api,
        localOnly: destination != 0,
        scenario: scenario,
      ),
    );
    if (!mounted || selected == null) return;
    setState(() {
      agent = selected.isEmpty ? null : selected;
      allowed = false;
    });
  }

  Widget choice<T>(
    String label,
    T value,
    Map<T, String> choices,
    ValueChanged<T> select,
  ) {
    return DropdownButtonFormField<T>(
      initialValue: value,
      isExpanded: true,
      decoration: InputDecoration(labelText: label),
      items: [
        for (final e in choices.entries)
          DropdownMenuItem(
            value: e.key,
            child: Text(e.value, overflow: TextOverflow.ellipsis),
          ),
      ],
      onChanged: (v) => setState(() => select(v as T)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final localRequired = (widget.summary['settings']['localTargets'] as List)
        .contains(target);
    return PopScope(
      canPop: !busy,
      child: Scaffold(
        appBar: AppBar(title: const Text('New task')),
        body: SafeArea(
          child: Align(
            alignment: Alignment.topCenter,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 620),
              child: ListView(
                padding: const EdgeInsets.all(20),
                children: [
                  TextField(
                    controller: title,
                    maxLength: 180,
                    autofocus: true,
                    decoration: const InputDecoration(labelText: 'Task name'),
                  ),
                  TextField(
                    controller: notes,
                    maxLength: 50000,
                    minLines: 3,
                    maxLines: 6,
                    decoration: const InputDecoration(
                      labelText: 'Notes & instructions',
                    ),
                  ),
                  choice<int>(
                    'Run on',
                    destination,
                    {
                      0: 'Workspace server',
                      for (final d in devices)
                        d['id'] as int: "${d['name']} · ${d['kind']}",
                    },
                    (v) {
                      destination = v;
                      agent = null;
                      allowed = false;
                    },
                  ),
                  const SizedBox(height: 16),
                  choice<int>('Space', space, {
                    for (final s in spaces) s['id'] as int: s['name'] as String,
                  }, (v) => space = v),
                  const SizedBox(height: 16),
                  choice<String>('Priority', priority, {
                    for (final p in ['High', 'Medium', 'Low']) p: p,
                  }, (v) => priority = v),
                  const SizedBox(height: 16),
                  choice<String>('Scenario', scenario, {
                    for (final s in [
                      'Plan',
                      'Summarize',
                      'Write',
                      'Analyze',
                      'Brainstorm',
                    ])
                      s: s,
                  }, (v) => scenario = v),
                  const SizedBox(height: 16),
                  choice<String>(
                    'Deliverable',
                    target,
                    {
                      for (final t in [
                        'Checklist',
                        'Brief',
                        'Email draft',
                        'Schedule',
                        'Decision memo',
                      ])
                        t: t,
                    },
                    (v) {
                      target = v;
                      allowed = false;
                    },
                  ),
                  const SizedBox(height: 16),
                  Card(
                    elevation: 0,
                    color: Colors.white,
                    child: ListTile(
                      title: Text(
                        agent == null
                            ? 'Myself'
                            : "${agent!['name']} · ${agent!['model']}",
                      ),
                      subtitle: const Text('Assign to'),
                      trailing: const Icon(Icons.expand_more),
                      onTap: chooseAgent,
                    ),
                  ),
                  if (remote && !localRequired)
                    CheckboxListTile(
                      title: Text(
                        "Allow ${agent!['model']} to process the task and instructions.",
                      ),
                      value: allowed,
                      onChanged: (v) => setState(() => allowed = v!),
                    ),
                  if (remote && localRequired)
                    const Text('This deliverable requires a local agent.'),
                  if (agent != null && destination != 0)
                    const Text(
                      'The selected device needs its worker running to pick up the task.',
                    ),
                  if (error != null)
                    Text(
                      error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  const SizedBox(height: 20),
                  Wrap(
                    spacing: 10,
                    runSpacing: 10,
                    children: [
                      FilledButton.tonal(
                        onPressed: busy ? null : () => save(false),
                        child: const Text('Save task'),
                      ),
                      if (agent != null)
                        FilledButton(
                          onPressed:
                              busy || (remote && (!allowed || localRequired))
                              ? null
                              : () => save(true),
                          child: const Text('Save & queue'),
                        ),
                    ],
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

class AgentPicker extends StatefulWidget {
  final Workspace api;
  final bool localOnly;
  final String scenario;
  const AgentPicker({
    super.key,
    required this.api,
    required this.localOnly,
    required this.scenario,
  });
  @override
  State<AgentPicker> createState() => _AgentPickerState();
}

class _AgentPickerState extends State<AgentPicker> {
  Future<Json> find(String text) => widget.api.request(
    'agents?enabled=1&specialty=${widget.scenario}&limit=30&q=${Uri.encodeQueryComponent(text)}${widget.localOnly ? '&model=local' : ''}',
  );
  late Future<Json> results = find('');
  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Assign to'),
      content: SizedBox(
        width: 420,
        height: 380,
        child: Column(
          children: [
            TextField(
              decoration: const InputDecoration(labelText: 'Search agents'),
              onChanged: (v) => setState(() => results = find(v)),
            ),
            ListTile(
              title: const Text('Myself'),
              onTap: () => Navigator.pop(context, <String, dynamic>{}),
            ),
            Expanded(
              child: FutureBuilder<Json>(
                future: results,
                builder: (context, snapshot) {
                  if (snapshot.hasError) {
                    return const Text('Could not load agents.');
                  }
                  if (snapshot.connectionState != ConnectionState.done) {
                    return const Center(child: CircularProgressIndicator());
                  }
                  final agents = (snapshot.data!['items'] as List).cast<Json>();
                  if (agents.isEmpty) return const Text('No matching agents.');
                  return ListView(
                    children: [
                      for (final a in agents)
                        ListTile(
                          leading: Image.asset(
                            "assets/${a['avatar']}.png",
                            width: 32,
                            filterQuality: FilterQuality.none,
                          ),
                          title: Text(a['name']),
                          subtitle: Text("${a['specialty']} · ${a['model']}"),
                          onTap: () => Navigator.pop(context, a),
                        ),
                      if (snapshot.data!['total'] > agents.length)
                        const Text('Refine the search to see more agents.'),
                    ],
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}
