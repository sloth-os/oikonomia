import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, unlink } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { dataDir, modelPath, modelUrl, modelDigest } from '../server/local.ts'

async function verify(file: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  if (hash.digest('hex') !== modelDigest) throw Error(`SHA-256 mismatch for ${file}`)
}

await mkdir(dataDir, { recursive: true, mode: 0o700 })
if (existsSync(modelPath)) {
  await verify(modelPath)
} else {
  console.log('Downloading Qwen3 0.6B (639 MB) from the official Qwen repository…')
  const response = await fetch(modelUrl, { signal: AbortSignal.timeout(600000) })
  if (!response.ok || !response.body) throw Error(`Model download failed (HTTP ${response.status})`)
  const tmp = modelPath + '.' + process.pid + '.tmp'
  try {
    await pipeline(response.body, createWriteStream(tmp, { flags: 'wx' }))
    await verify(tmp)
    await rename(tmp, modelPath)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}
console.log('Verified local model:', modelPath)
