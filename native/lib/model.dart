import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:llamadart/llamadart.dart';

const modelFile = 'Qwen3-0.6B-Q8_0.gguf';
const modelBytes = 639446688;
const modelUrl =
    'https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/23749fefcc72300e3a2ad315e1317431b06b590a/$modelFile';
const modelDigest =
    '9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031';

Future<bool> verified(File file) async {
  if (!await file.exists() || await file.length() != modelBytes) return false;
  return Isolate.run(
    () async =>
        (await sha256.bind(file.openRead()).first).toString() == modelDigest,
  );
}

Future<void> download(File model, void Function(int bytes) progress) async {
  final part = File(
    '${model.path}.${DateTime.now().microsecondsSinceEpoch}.part',
  );
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 30);
  try {
    final request = await client.getUrl(Uri.parse(modelUrl));
    final response = await request.close().timeout(const Duration(seconds: 60));
    if (response.statusCode != 200) {
      throw const HttpException('Model download failed.');
    }
    final sink = part.openWrite();
    var bytes = 0;
    try {
      await sink.addStream(
        response.timeout(const Duration(seconds: 60)).map((chunk) {
          bytes += chunk.length;
          if (bytes > modelBytes) {
            throw const FormatException('Unexpected model length.');
          }
          progress(bytes);
          return chunk;
        }),
      );
    } finally {
      await sink.close();
    }
    if (!await verified(part)) {
      throw const FormatException('Model checksum failed.');
    }
    await part.rename(model.path);
  } finally {
    client.close(force: true);
    if (await part.exists()) await part.delete();
  }
}

// The server can supply text and limits only. The model path and CPU backend
// are selected here, and no tools or network providers are registered.
Future<String> infer(File file, Map<String, dynamic> job) async {
  final context = job['context'] as int;
  final limit = job['maxTokens'] as int;
  if (context < 512 || context > 8192 || limit < 1 || limit >= context) {
    throw const FormatException('Unsupported model limits.');
  }
  final engine = await LlamaEngine.load(
    LlamaModel(ModelSource.path(file.path)),
    params: ModelParams(
      contextSize: context,
      preferredBackend: GpuBackend.cpu,
      gpuLayers: 0,
      numberOfThreads: min(4, Platform.numberOfProcessors),
    ),
  );
  try {
    final text = await engine
        .create(
          [
            LlamaChatMessage.fromText(
              role: LlamaChatRole.system,
              text: job['system'] as String,
            ),
            LlamaChatMessage.fromText(
              role: LlamaChatRole.user,
              text: '${job['prompt']}\n/no_think',
            ),
          ],
          enableThinking: false,
          params: GenerationParams(maxTokens: limit, temp: 0.25),
        )
        .text()
        .timeout(
          const Duration(minutes: 9),
          onTimeout: () {
            engine.cancelGeneration();
            throw TimeoutException('Local generation timed out.');
          },
        );
    if (text.trim().isEmpty) throw const FormatException('Empty response.');
    return text.trim();
  } finally {
    await engine.dispose();
  }
}
