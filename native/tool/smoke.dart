import 'dart:io';

import 'package:oikonomia/model.dart';
import 'package:oikonomia/workspace.dart';

// Run against a fresh temporary workspace, with no model installed server-side.
Future<void> main(List<String> args) async {
  final file = File(args[1]).absolute;
  if (!await verified(file)) throw StateError('Model checksum mismatch');
  final dir = await Directory.systemTemp.createTemp('oikonomia-smoke');
  try {
    final uri = workspaceOrigin('http://127.0.0.1:${int.parse(args[0])}');
    final api = Workspace(
      uri,
      '',
      await installationKey(dir, uri),
      'Test laptop',
      'desktop',
    );
    await api.register(true);
    final task = await api.request('tasks', {
      'deviceId': api.id,
      'spaceId': 1,
      'agentId': 1,
      'title': 'Write two steps for preparing a weekly planning meeting.',
    });
    await api.action(task, 'run');
    final ran = await api.runNext((job) => infer(file, job));
    final updated = (await api.request('tasks/${task['id']}'))['task'] as Json;
    if (!ran ||
        updated['status'] != 'review' ||
        (updated['result'] as String).isEmpty) {
      throw StateError('Expected a draft for review.');
    }
    await api.action(updated, 'approve');
    final done = await api.tasks(api.id, 'done', 1);
    if (done['total'] != 1) throw StateError('Approval failed.');
    stdout.writeln(updated['result']);
  } finally {
    await dir.delete(recursive: true);
  }
}
