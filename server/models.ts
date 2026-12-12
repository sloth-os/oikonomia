import { existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import type { Model, Provider } from '../shared.ts'
import { modelPath } from './local.ts'

export type Request = {
  provider: Provider
  model: Model
  system: string
  prompt: string
  maxTokens: number
}
export type Inference = { text: string; tokens?: number }
export type Generate = (request: Request, signal: AbortSignal) => Promise<Inference>

export function configured() {
  return {
    local: existsSync(modelPath),
    ollama: process.env.OIKONOMIA_OLLAMA === '1',
    openai: !!process.env.OPENAI_API_KEY,
    anthropic: !!process.env.ANTHROPIC_API_KEY,
  }
}

export class ModelError extends Error {
  retryMs: number
  constructor(message: string, retryMs = 0) {
    super(message)
    this.retryMs = retryMs
  }
}

async function loadLocal() {
  const { getLlama } = await import('node-llama-cpp')
  const llama = await getLlama({ gpu: false, build: 'never' })
  return llama.loadModel({ modelPath })
}

let loaded: ReturnType<typeof loadLocal> | undefined
const onDevice: Generate = async ({ model, system, prompt, maxTokens }, signal) => {
  loaded ??= loadLocal().catch(() => {
    loaded = undefined
    throw new ModelError(
      'Local engine unavailable. Check the CPU build of node-llama-cpp and run npm run model:install.',
    )
  })
  const llm = await loaded
  signal.throwIfAborted()
  const { LlamaChatSession, QwenChatWrapper } = await import('node-llama-cpp')
  const context = await llm.createContext({
    contextSize: model.context,
    threads: Math.min(4, availableParallelism()),
  })
  try {
    const sequence = context.getSequence()
    const session = new LlamaChatSession({
      contextSequence: sequence,
      systemPrompt: system,
      chatWrapper: new QwenChatWrapper({ thoughts: 'discourage' }),
    })
    const result = await session.promptWithMeta(prompt + '\n/no_think', {
      signal,
      maxTokens,
      temperature: 0.25,
    })
    const { usedInputTokens, usedOutputTokens } = sequence.tokenMeter.getState()
    const suffix = result.stopReason === 'maxTokens' ? '\n\n[Output limit reached]' : ''
    return { text: result.responseText.trim() + suffix, tokens: usedInputTokens + usedOutputTokens }
  } finally {
    await context.dispose()
  }
}

function retryDelay(response: Response) {
  const hint = response.headers.get('retry-after')
  if (!hint) return 2000
  const ms = /^\d+(\.\d+)?$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now()
  return Number.isFinite(ms) ? Math.max(1000, ms) : 2000
}

export const generate: Generate = async (req, signal) => {
  const { provider, model, system, prompt, maxTokens } = req
  if (provider === 'local') return onDevice(req, signal)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: prompt },
  ]
  let url: string
  let body: object
  if (provider === 'openai') {
    url = 'https://api.openai.com/v1/chat/completions'
    headers.authorization = 'Bearer ' + process.env.OPENAI_API_KEY
    body = { model: model.name, messages, max_completion_tokens: maxTokens, store: false }
  } else if (provider === 'anthropic') {
    url = 'https://api.anthropic.com/v1/messages'
    headers['x-api-key'] = process.env.ANTHROPIC_API_KEY!
    headers['anthropic-version'] = '2023-06-01'
    body = { model: model.name, system, messages: messages.slice(1), max_tokens: maxTokens }
  } else {
    url = 'http://127.0.0.1:11434/api/chat'
    body = {
      model: model.name,
      messages,
      stream: false,
      options: { num_predict: maxTokens, num_ctx: model.context },
    }
  }
  const response = await fetch(url, {
    headers,
    body: JSON.stringify(body),
    method: 'POST',
    redirect: 'error',
    signal,
  })
  if (!response.ok) {
    const retry = [429, 500, 502, 503, 504, 529].includes(response.status)
    const reason = response.status === 429 ? 'Rate or spending limit' : 'Model request failed'
    throw new ModelError(
      `${reason} (HTTP ${response.status}). Check model access and usage.`,
      retry ? retryDelay(response) : 0,
    )
  }
  const data = await response.json()
  if (provider === 'anthropic') {
    return {
      text: data.content
        .filter((part: { type: string }) => part.type === 'text')
        .map((part: { text: string }) => part.text)
        .join('\n'),
      tokens: data.usage?.input_tokens + data.usage?.output_tokens,
    }
  }
  if (provider === 'ollama') {
    return { text: data.message?.content, tokens: data.prompt_eval_count + data.eval_count }
  }
  return { text: data.choices?.[0]?.message?.content, tokens: data.usage?.total_tokens }
}
