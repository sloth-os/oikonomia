# Oikonomia for phones and desktops

The Flutter app renders a native inbox and loads a local llama.cpp runtime using Dart FFI. You can create personal or work tasks, search agents, choose where they run, do manual tasks, review drafts and copy the results. Use the web dashboard for workspace settings, bulk delegation, scheduling and profile editing.

## Get the app

Open a successful [Actions run](https://github.com/sloth-os/oikonomia/actions/workflows/ci.yml) and download a `native-*` artifact while signed in to GitHub. Extract the outer artifact zip. Actions retains builds for 30 days. The server is published separately to GitHub Packages.

| Target | Package and requirements |
| --- | --- |
| Android | ARM64 test APK for Android 9 or newer, signed with a temporary debug key. A later build may need a fresh install. |
| iOS | Unsigned release bundle for iOS 16.4 or newer. Use Xcode with your development team to build and install on your iPhone. |
| Windows | Extract the x64 zip and run `oikonomia.exe` alongside its DLLs and data folder. |
| macOS | Extract the app on macOS 14 or newer. The CI build has no Developer ID or notarization. |
| Linux | Extract the x64 tarball and run `./oikonomia` from the bundle on a GTK 3 desktop. |

These are development builds. Use your own platform signing credentials for distribution. Reinstalling or clearing app data can remove the installation identity. In that case, choose a new name and reassign tasks from the previous installation.

## Connect and run

1. Start the [workspace server](../README.md) and make it reachable at an HTTPS origin. Use a trusted certificate. Loopback HTTP works for development on the same machine. On a phone, `localhost` refers to the phone.
2. Enter the URL, workspace token and a unique name. Only a loopback development server without authentication accepts a blank token. The token gives full access to this single-user workspace and stays in memory for this session.
3. **Here** shows this device's tasks. **Server** shows the hosted queue. **All tasks** covers every location. Choose **New task** and set **Run on**. For manual work, leave **Myself** selected. For AI, pick a compatible agent, then **Save & queue**.
4. On the chosen device, download [Qwen3 0.6B Q8_0](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) once on an unmetered connection. Allow 639 MB for the weights plus extra free memory for inference. The app verifies SHA-256 before accepting the file. Start the worker and leave the app open. You can pause after the current task. Generation uses CPU power and can drain batteries.
5. Open a draft under **In review**. Approve it or return it for revision. Copying text is a separate action. The app never sends email or operates other apps automatically.

Inference happens on the chosen device. Task notes, prompts and results still travel through the workspace. Keep the server reachable. If a device disconnects mid-run and misses the ten-minute deadline, the server blocks the task for inspection. Stopping a run in the workspace invalidates the result. Unclaimed work stays queued when the app closes.

## Build from source

Install [Flutter 3.50.3](https://docs.flutter.dev/install/archive) and the toolchain for your target, then run these commands from `native/`.

```sh
flutter pub get --enforce-lockfile
dart tool/platforms.dart
flutter run
```

The script creates missing platform projects from the pinned SDK, copies shared artwork, sets deployment targets and enables outbound network access. It preserves existing platform folders so local signing settings survive. Run it before opening `ios/Runner.xcworkspace` in Xcode. Select the Runner target, set your signing team and connect your phone. CI uses the same projects. The [workflow](../.github/workflows/ci.yml) lists exact release build commands.

## Verify

```sh
dart analyze --fatal-infos lib test tool
flutter test --no-pub
```

To test real device inference, start a separate **empty** test workspace from the repository root in a POSIX shell. The smoke test creates a device and approves a sample task. Use a fresh data directory for each test.

```sh
OIKONOMIA_DATA="$(mktemp -d)" OIKONOMIA_EMPTY=1 PORT=3381 npm start
```

In another shell, install the verified model with `npm run model:install` at the repository root. From `native/` run the following. The temporary server has no model file and the Dart client loads the file directly.

```sh
dart run tool/smoke.dart 3381 ../.data/Qwen3-0.6B-Q8_0.gguf
```
