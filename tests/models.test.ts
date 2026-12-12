import assert from 'node:assert/strict'
import test from 'node:test'
import { defaults, type Provider } from '../shared.ts'
import { generate, ModelError } from '../server/models.ts'

const call = (provider: Provider) =>
  generate(
    {
      provider,
      model: defaults.models[provider],
      system: 'Summarize the meeting.',
      prompt: 'Discussed schedules.',
      maxTokens: 160,
    },
    new AbortController().signal,
  )

test('provider adapters send the chosen model and cap, then normalize text and usage', async (t) => {
  const samples = [
    {
      provider: 'openai',
      url: 'https://api.openai.com/v1/chat/completions',
      reply: { choices: [{ message: { content: 'Summary' } }], usage: { total_tokens: 50 } },
    },
    {
      provider: 'anthropic',
      url: 'https://api.anthropic.com/v1/messages',
      reply: { content: [{ type: 'text', text: 'Summary' }], usage: { input_tokens: 30, output_tokens: 20 } },
    },
    {
      provider: 'ollama',
      url: 'http://127.0.0.1:11434/api/chat',
      reply: { message: { content: 'Summary' }, prompt_eval_count: 30, eval_count: 20 },
    },
  ] as const
  for (const { provider, url, reply } of samples) {
    const mock = t.mock.method(globalThis, 'fetch', async (endpoint: string, options: RequestInit) => {
      assert.equal(endpoint, url)
      assert.equal(options.redirect, 'error')
      const body = JSON.parse(String(options.body))
      assert.equal(body.model, defaults.models[provider].name)
      assert.equal(body.max_completion_tokens ?? body.max_tokens ?? body.options?.num_predict, 160)
      assert.equal(body.messages.at(-1).content, 'Discussed schedules.')
      assert.equal(body.system ?? body.messages[0].content, 'Summarize the meeting.')
      return Response.json(reply)
    })
    assert.deepEqual(await call(provider), { text: 'Summary', tokens: 50 })
    assert.equal(mock.mock.callCount(), 1)
    mock.mock.restore()
  }
})

test('429 preserves Retry-After while invalid credentials do not automatically retry', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('', { status: 429, headers: { 'retry-after': '120' } }),
  )
  await assert.rejects(call('openai'), (e) => e instanceof ModelError && e.retryMs === 120000)
  t.mock.restoreAll()
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 401 }))
  await assert.rejects(call('anthropic'), (e) => e instanceof ModelError && e.retryMs === 0)
})
