import 'dart:io';

import 'package:image/image.dart' as image;

// Keep the platform build files in sync with the pinned Flutter SDK. Never
// overwrite an existing Xcode project or a developer's signing settings.
void main() {
  const platforms = ['android', 'ios', 'linux', 'macos', 'windows'];
  final assets = Directory('assets')..createSync();
  for (final name in ['app-192', 'coast', for (int i = 0; i < 8; i++) '$i']) {
    File('../public/$name.png').copySync('${assets.path}/$name.png');
  }
  final missing = platforms.where((os) => !Directory(os).existsSync()).toList();
  if (missing.isEmpty) return;

  final temp = Directory('build')..createSync();
  final project = temp.createTempSync('scaffold');
  final result = Process.runSync('flutter', [
    'create',
    '--no-pub',
    '--project-name',
    'oikonomia',
    '--org',
    'org.slothos',
    '--platforms',
    missing.join(','),
    project.absolute.path,
  ], runInShell: Platform.isWindows);
  if (result.exitCode != 0) {
    throw StateError('${result.stdout}\n${result.stderr}');
  }

  void patch(String path, Pattern from, String to) {
    final f = File('${project.path}/$path');
    final text = f.readAsStringSync();
    if (!text.contains(from)) {
      throw StateError('Unexpected Flutter template at $path');
    }
    f.writeAsStringSync(text.replaceAll(from, to));
  }

  if (missing.contains('android')) {
    const manifest = 'android/app/src/main/AndroidManifest.xml';
    patch(
      manifest,
      '<application',
      '<uses-permission android:name="android.permission.INTERNET" />\n    <application android:allowBackup="false"',
    );
    patch(manifest, 'android:label="oikonomia"', 'android:label="Oikonomia"');
    patch(
      'android/app/build.gradle.kts',
      'minSdk = flutter.minSdkVersion',
      'minSdk = maxOf(28, flutter.minSdkVersion)',
    );
  }
  if (missing.contains('ios')) {
    patch(
      'ios/Runner.xcodeproj/project.pbxproj',
      RegExp(r'IPHONEOS_DEPLOYMENT_TARGET = [\d.]+;'),
      'IPHONEOS_DEPLOYMENT_TARGET = 16.4;',
    );
  }
  if (missing.contains('macos')) {
    patch(
      'macos/Runner.xcodeproj/project.pbxproj',
      RegExp(r'MACOSX_DEPLOYMENT_TARGET = [\d.]+;'),
      'MACOSX_DEPLOYMENT_TARGET = 14.0;',
    );
    for (final scheme in ['DebugProfile', 'Release']) {
      patch(
        'macos/Runner/$scheme.entitlements',
        '</dict>',
        '\t<key>com.apple.security.network.client</key>\n\t<true/>\n</dict>',
      );
    }
  }
  final icon = image.decodePng(
    File('../public/app-512.png').readAsBytesSync(),
  )!;
  for (final file in project.listSync(recursive: true).whereType<File>()) {
    if (file.path.endsWith('app_icon.ico')) {
      file.writeAsBytesSync(
        image.encodeIco(image.copyResize(icon, width: 256)),
      );
    } else if (file.path.endsWith('ic_launcher.png') ||
        (file.path.contains('AppIcon.appiconset') &&
            file.path.endsWith('.png'))) {
      final size = image.decodePng(file.readAsBytesSync())!.width;
      file.writeAsBytesSync(
        image.encodePng(
          image.copyResize(icon, width: size).convert(numChannels: 3),
        ),
      );
    }
  }
  for (final os in missing) {
    Directory('${project.path}/$os').renameSync(os);
  }
  project.deleteSync(recursive: true);
}
