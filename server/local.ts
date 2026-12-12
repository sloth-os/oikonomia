import { resolve } from 'node:path'

export const dataDir = resolve(process.env.OIKONOMIA_DATA || '.data')
export const modelPath = resolve(dataDir, 'Qwen3-0.6B-Q8_0.gguf')
export const modelDigest = '9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031'
export const modelUrl =
  'https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/23749fefcc72300e3a2ad315e1317431b06b590a/Qwen3-0.6B-Q8_0.gguf'
