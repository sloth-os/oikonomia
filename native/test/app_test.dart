import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:oikonomia/inbox.dart';
import 'package:oikonomia/main.dart';
import 'package:oikonomia/workspace.dart';

class TestWorkspace extends Workspace {
  TestWorkspace(String kind)
    : super(Uri.parse('https://tasks.test'), '', 'key', 'My $kind', kind) {
    id = 23;
  }

  int? lastDevice;
  String? lastAction;
  Json? created;

  @override
  Future<Json> tasks(int? device, String status, int page) async {
    lastDevice = device;
    return {
      'total': 1,
      'items': [
        {
          'id': 1,
          'version': 2,
          'status': 'review',
          'title': 'Plan groceries',
          'priority': 'High',
          'deviceName': name,
          'agentName': 'Scout',
          'scenario': 'Plan',
          'target': 'Checklist',
          'notes': 'For Tuesday',
          'due': '',
          'reason': '',
          'avatar': 1,
          'resultModel': 'Qwen',
          'result': 'Buy fruit.',
        },
      ],
    };
  }

  @override
  Future<Json> summary() async => {
    'devices': [
      {'name': name, 'id': id, 'kind': kind},
    ],
    'spaces': [
      {'name': 'Home', 'id': 1},
    ],
    'settings': {'localTargets': []},
  };

  @override
  Future<Json> request(String route, [Json? body]) async {
    if (route == 'tasks') {
      created = body;
      return body!;
    }
    lastAction = body?['action'];
    return {};
  }
}

void main() {
  test('only HTTPS origins and HTTP loopback are allowed', () {
    for (final invalid in [
      'http://tasks.test',
      'https://user:pass@task.test',
      'file:///tmp',
      'https://tasks.test/folder',
      'https://tasks.test?token=1',
    ]) {
      expect(() => workspaceOrigin(invalid), throwsA(isA<WorkspaceError>()));
    }
    expect(
      workspaceOrigin('http://127.0.0.1:3000/').origin,
      'http://127.0.0.1:3000',
    );
    expect(workspaceOrigin('https://tasks.test').origin, 'https://tasks.test');
  });
  test('installation keys are stable per workspace', () async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final origin = workspaceOrigin('https://one.test');
    final first = await installationKey(dir, origin);
    expect(first, matches(RegExp(r'^[a-f0-9]{64}$')));
    expect(await installationKey(dir, origin), first);
    expect(
      await installationKey(dir, workspaceOrigin('https://two.test')),
      isNot(first),
    );
  });

  testWidgets('connect rejects plain HTTP before sending a token', (
    tester,
  ) async {
    await tester.pumpWidget(const Oikonomia());
    await tester.enterText(
      find.byType(TextField).first,
      'http://tasks.example.com',
    );
    await tester.ensureVisible(find.text('Connect device'));
    await tester.tap(find.text('Connect device'));
    await tester.pumpAndSettle();
    expect(find.textContaining('HTTPS origin'), findsOneWidget);
  });

  for (final kind in ['phone', 'desktop']) {
    testWidgets('$kind inbox supports review, routing and creation', (
      tester,
    ) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = kind == 'phone'
          ? const Size(360, 760)
          : const Size(1280, 820);
      addTearDown(tester.view.reset);
      final api = TestWorkspace(kind);
      await tester.pumpWidget(
        MaterialApp(
          home: Inbox(api: api, model: File('unused'), installed: false),
        ),
      );
      await tester.pumpAndSettle();
      expect(api.lastDevice, 23);
      expect(find.text('Download model'), findsOneWidget);
      await tester.tap(find.text('Plan groceries'));
      await tester.pumpAndSettle();
      expect(find.text('Buy fruit.'), findsOneWidget);
      await tester.tap(find.text('Approve & complete'));
      await tester.pumpAndSettle();
      expect(api.lastAction, 'approve');
      await tester.tap(find.text('Server'));
      await tester.pumpAndSettle();
      expect(api.lastDevice, 0);
      await tester.tap(find.text('Here'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('New task'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, 'Walk the dog');
      await tester.scrollUntilVisible(
        find.text('Save task'),
        180,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Save task'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Save task'));
      await tester.pumpAndSettle();
      expect(api.created?['deviceId'], 23);
      expect(api.created?['title'], 'Walk the dog');
      expect(api.created?['cloud'], 0);
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
}
