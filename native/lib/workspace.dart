import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as path;

typedef Json = Map<String, dynamic>;

class WorkspaceError implements Exception {
  final String message;
  const WorkspaceError(this.message);
  @override
  String toString() => message;
}

Uri workspaceOrigin(String address) {
  final uri = Uri.tryParse(address.trim());
  const loopback = {'127.0.0.1', 'localhost', '::1'};
  if (uri == null ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty ||
      uri.hasQuery ||
      uri.hasFragment ||
      (uri.path.isNotEmpty && uri.path != '/') ||
      !(uri.scheme == 'https' ||
          (uri.scheme == 'http' && loopback.contains(uri.host)))) {
    throw const WorkspaceError(
      'Enter the HTTPS origin of your workspace or a loopback URL.',
    );
  }
  return Uri.parse(uri.origin);
}

// Each installation has a distinct random ID for every workspace. The owner
// token is kept only in the signed-in session, never in the device file.
Future<String> installationKey(Directory directory, Uri origin) async {
  final hash = sha256.convert(utf8.encode(origin.origin));
  final file = File(path.join(directory.path, 'device-$hash'));
  if (!await file.exists()) {
    final random = Random.secure();
    final key = List.generate(
      32,
      (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
    await file.writeAsString(key, flush: true);
  }
  return file.readAsString();
}

class Workspace {
  final Uri origin;
  final String _token;
  final String _key;
  final String name;
  final String kind;
  late int id;
  Workspace(this.origin, this._token, this._key, this.name, this.kind);

  Future<Json> request(String route, [Json? body]) async {
    final client = HttpClient()
      ..connectionTimeout = const Duration(seconds: 10);
    try {
      final uri = origin.resolve('/api/$route');
      if (uri.origin != origin.origin) {
        throw const WorkspaceError('Invalid workspace request.');
      }
      final req = await client.openUrl(body == null ? 'GET' : 'POST', uri);
      req.followRedirects = false;
      if (_token.isNotEmpty) {
        req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $_token');
      }
      if (body != null) {
        req.headers.contentType = ContentType.json;
        req.add(utf8.encode(jsonEncode(body)));
      }
      final res = await req.close().timeout(const Duration(seconds: 20));
      if (res.isRedirect) {
        throw const WorkspaceError('Use the final HTTPS workspace URL.');
      }
      final decoded = jsonDecode(
        await utf8.decoder
            .bind(res)
            .join()
            .timeout(const Duration(seconds: 20)),
      ) as Json;
      if (res.statusCode >= 400) {
        throw WorkspaceError(
          decoded['error'] as String? ?? 'Workspace request failed.',
        );
      }
      return decoded;
    } finally {
      client.close(force: true);
    }
  }

  Future<void> register(bool installed) async {
    final response = await request('devices', {
      'key': _key,
      'kind': kind,
      'name': name,
      'installed': installed,
    });
    id = response['id'] as int;
  }

  Future<Json> summary() =>
      request('state?day=${DateTime.now().toIso8601String().substring(0, 10)}');

  Future<Json> tasks(int? device, String status, int page) => request(
    'tasks?status=$status&page=$page&limit=20&sort=priority${device == null ? '' : '&device=$device'}',
  );

  Future<Json> action(Json task, String action) => request('actions', {
    'action': action,
    'tasks': [
      {'id': task['id'], 'version': task['version']},
    ],
  });

  Future<bool> runNext(Future<String> Function(Json job) execute) async {
    final job = (await request('devices/claim', {'key': _key}))['job'] as Json?;
    if (job == null) return false;
    String? text;
    try {
      text = await execute(job);
    } finally {
      await request('devices/finish', {
        'key': _key,
        'runId': job['runId'],
        'text': text,
      });
    }
    return true;
  }
}
