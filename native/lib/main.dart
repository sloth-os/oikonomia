import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:path/path.dart' as path;
import 'package:path_provider/path_provider.dart';

import 'inbox.dart';
import 'model.dart';
import 'workspace.dart';

void main() => runApp(const Oikonomia());

class Oikonomia extends StatelessWidget {
  const Oikonomia({super.key});

  @override
  Widget build(BuildContext context) {
    const blue = Color(0xff315de7);
    final theme = ThemeData(
      colorScheme: ColorScheme.fromSeed(
        seedColor: blue,
        primary: blue,
        surface: Colors.white,
      ),
      scaffoldBackgroundColor: const Color(0xfff5f7fc),
      appBarTheme: const AppBarTheme(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
      ),
      inputDecorationTheme: InputDecorationTheme(
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(64, 46),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
        ),
      ),
    );
    return MaterialApp(
      title: 'Oikonomia',
      debugShowCheckedModeBanner: false,
      theme: theme,
      home: const Connect(),
    );
  }
}

class Connect extends StatefulWidget {
  const Connect({super.key});
  @override
  State<Connect> createState() => _ConnectState();
}

class _ConnectState extends State<Connect> {
  final address = TextEditingController();
  final name = TextEditingController();
  final token = TextEditingController();
  bool busy = false;
  String? error;
  final phone = Platform.isAndroid || Platform.isIOS;

  @override
  void initState() {
    super.initState();
    name.text = phone ? 'My phone' : 'My desktop';
  }

  @override
  void dispose() {
    for (final c in [address, token, name]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> connect() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final origin = workspaceOrigin(address.text);
      if (name.text.trim().isEmpty) {
        throw const WorkspaceError('Give this device a name.');
      }
      final directory = await getApplicationSupportDirectory();
      await directory.create(recursive: true);
      final api = Workspace(
        origin,
        token.text.trim(),
        await installationKey(directory, origin),
        name.text.trim(),
        phone ? 'phone' : 'desktop',
      );
      final model = File(path.join(directory.path, modelFile));
      final installed = await verified(model);
      await api.register(installed);
      if (!mounted) return;
      token.clear();
      await Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => Inbox(api: api, model: model, installed: installed),
        ),
      );
    } catch (e) {
      if (mounted) {
        setState(
          () => error = e is WorkspaceError ? e.message : 'Connection failed. Check the address, TLS certificate and network.',
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(18),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Card(
                color: Colors.white,
                elevation: 0,
                clipBehavior: Clip.antiAlias,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Image.asset(
                      'assets/coast.png',
                      fit: BoxFit.cover,
                      height: 122,
                      alignment: Alignment.centerRight,
                    ),
                    Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        spacing: 16,
                        children: [
                          Row(
                            children: [
                              Image.asset('assets/app-192.png', width: 36),
                              const SizedBox(width: 10),
                              Text(
                                'Oikonomia',
                                style: text.headlineSmall?.copyWith(
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ],
                          ),
                          Text(
                            'Connect this ${phone ? 'phone' : 'desktop'} to your workspace to manage tasks and run agents here.',
                            style: text.bodyLarge,
                          ),
                          TextField(
                            controller: address,
                            enabled: !busy,
                            keyboardType: TextInputType.url,
                            autocorrect: false,
                            decoration: const InputDecoration(
                              labelText: 'Workspace URL',
                              hintText: 'https://tasks.example.org',
                            ),
                          ),
                          TextField(
                            controller: token,
                            enabled: !busy,
                            obscureText: true,
                            autocorrect: false,
                            enableSuggestions: false,
                            decoration: const InputDecoration(
                              labelText: 'Workspace token',
                              helperText: 'Kept in memory for this session.',
                            ),
                          ),
                          TextField(
                            controller: name,
                            enabled: !busy,
                            maxLength: 64,
                            decoration: const InputDecoration(
                              labelText: 'Device name',
                              counterText: '',
                            ),
                            onSubmitted: (_) => connect(),
                          ),
                          if (error != null)
                            Text(
                              error!,
                              style: TextStyle(
                                color: Theme.of(context).colorScheme.error,
                              ),
                            ),
                          FilledButton.icon(
                            onPressed: busy ? null : connect,
                            icon: const Icon(Icons.link),
                            label: Text(
                              busy ? 'Connecting…' : 'Connect device',
                            ),
                          ),
                          Text(
                            'Task details and drafts sync with the server. Local AI runs on this device when you enable the worker.',
                            style: text.bodySmall,
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
