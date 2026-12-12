import { strict as assert } from 'node:assert'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { dayKey, type Settings, type Task } from '../shared.ts'
import { Store } from '../server/store.ts'
import { Queue } from '../server/queue.ts'
import { ModelError, type Generate, type Inference } from '../server/models.ts'
import { actionInput, applyActions, createTask, taskInput, taskList } from '../server/tasks.ts'
import { delegate } from '../server/delegate.ts'

const ready = () => ({ local: true, ollama: true, openai: true, anthropic: true })
function configure(db: Store, modify: (settings: Settings) => void) {
  const settings = db.settings()
  modify(settings)
  db.update('preferences', 1, { data: JSON.stringify(settings) })
}

function add(db: Store, fields: Partial<Task> = {}) {
  return createTask(db, taskInput.parse({ title: 'Write an agenda', spaceId: 1, agentId: 1, ...fields }))
}
function act(db: Store, action: string, ...ids: number[]) {
  return applyActions(db, actionInput.parse({ action, tasks: ids.map((id) => db.task(id)) }))
}
function pending() {
  const calls: { prompt: string; resolve: (value: Inference) => void }[] = []
  const generate: Generate = ({ prompt }) => new Promise((resolve) => calls.push({ prompt, resolve }))
  return { calls, generate }
}

test('the first matching worker gets the highest priority task and only one slot per agent', async () => {
  const db = new Store()
  configure(db, (s) => {
    s.models.local.parallel = 3
    s.parallel = 2
  })
  const { calls, generate } = pending()
  const q = new Queue(db, generate, ready)
  const low = add(db, { title: 'Low', priority: 'Low' })
  const high = add(db, { title: 'High', priority: 'High' })
  const other = add(db, { title: 'Other', agentId: 2 })
  const last = add(db, { agentId: 3 })
  act(db, 'run', low, high, other, last)
  q.pump()
  assert.deepEqual(
    calls.map((r) => r.prompt.split('\n')[0]),
    ['High', 'Other'],
  )
  assert.equal(db.task(low).status, 'queued')
  calls[0].resolve({ text: 'A draft', tokens: 100 })
  await setImmediate()
  assert.equal(db.task(high).status, 'review')
  assert.equal(db.task(high).result, 'A draft')
  assert.throws(() => act(db, 'complete', high), /cannot accept/)
  act(db, 'approve', high)
  assert.equal(db.task(high).status, 'done')
  act(db, 'reopen', high)
  assert.equal(db.task(high).result, 'A draft')
  assert.equal(db.task(high).status, 'review')
  assert.equal(db.summary(dayKey()).usage[0].used, 100)
})

test('a run reserves the shared budget before another agent can claim it', () => {
  const db = new Store()
  configure(db, (s) => {
    s.daily = 1500
    s.models.local.parallel = 2
  })
  const first = add(db)
  const second = add(db, { agentId: 2 })
  const { generate, calls } = pending()
  const q = new Queue(db, generate, ready)
  act(db, 'run', first, second)
  q.pump()
  assert.equal(calls.length, 1)
  assert.match(db.task(second).reason, /budget/)
  assert.ok(db.summary(dayKey()).usage[0].reserved > 0)
  q.recover()
  assert.equal(db.task(first).status, 'blocked')
  assert.ok(db.summary(dayKey()).usage[0].used > 0)
})

test('approval capacity, pause, RPM and TPM all defer dispatch', async () => {
  const db = new Store()
  configure(db, (s) => {
    s.paused = true
    s.reviewLimit = 1
    s.models.local.parallel = 3
    s.models.local.rpm = 1
  })
  const first = add(db)
  const second = add(db, { agentId: 2 })
  const { generate, calls } = pending()
  const q = new Queue(db, generate, ready)
  act(db, 'run', first, second)
  q.pump()
  assert.equal(calls.length, 0)
  configure(db, (s) => {
    s.paused = false
  })
  q.pump()
  assert.equal(calls.length, 1)
  calls[0].resolve({ text: 'Ready', tokens: 30 })
  await setImmediate()
  q.pump()
  assert.equal(db.task(second).status, 'queued')
  act(db, 'approve', first)
  q.pump()
  assert.equal(calls.length, 1)
  configure(db, (s) => {
    s.models.local.rpm = 5
    s.models.local.tpm = 1500
  })
  q.pump()
  assert.match(db.task(second).reason, /capacity/)
})

test('cloud consent, agent availability, daily runs and context are checked before sending a task', async () => {
  const db = new Store()
  const q = new Queue(db, async () => ({ text: 'done', tokens: 20 }), ready)
  db.update('agents', 1, { model: 'openai', dailyLimit: 1 })
  const id = add(db)
  act(db, 'run', id)
  q.pump()
  assert.match(db.task(id).reason, /cloud processing/)
  db.update('tasks', id, { cloud: 1 })
  db.update('agents', 1, { enabled: 0 })
  act(db, 'run', id)
  q.pump()
  assert.match(db.task(id).reason, /paused/)
  db.update('agents', 1, { enabled: 1 })
  configure(db, (s) => {
    s.localTargets = ['Checklist']
  })
  act(db, 'run', id)
  q.pump()
  assert.match(db.task(id).reason, /local agent/)
  configure(db, (s) => {
    s.localTargets = []
  })
  act(db, 'run', id)
  q.pump()
  await setImmediate()
  assert.equal(db.task(id).status, 'review')
  const excess = add(db, { cloud: 1 })
  const long = add(db, { agentId: 2, notes: 'x'.repeat(9000) })
  act(db, 'run', excess, long)
  q.pump()
  assert.match(db.task(excess).reason, /daily run/)
  assert.match(db.task(long).reason, /Context/)
})

test('late cancelled responses cannot overwrite a newer result', async () => {
  const db = new Store()
  const { calls, generate } = pending()
  const q = new Queue(db, generate, ready)
  add(db, {title: 'Unrelated task'})
  const id = add(db)
  act(db, 'run', id)
  q.pump()
  const [run] = act(db, 'stop', id)
  assert.notEqual(run, id)
  const controller = q.controllers.get(run)
  assert.ok(controller)
  controller.abort()
  act(db, 'run', id)
  q.pump()
  calls[1].resolve({ text: 'new', tokens: 10 })
  calls[0].resolve({ text: 'discard me' })
  await setImmediate()
  assert.equal(q.controllers.size, 0)
  assert.equal(db.task(id).result, 'new')
  assert.equal(db.task(id).status, 'review')
})

test('provider backoff is shared and retries stop after three attempts', async () => {
  const db = new Store()
  const q = new Queue(
    db,
    async () => {
      throw new ModelError('Slow down', 30000)
    },
    ready,
  )
  const id = add(db)
  act(db, 'run', id)
  for (let attempt = 1; attempt <= 3; attempt++) {
    q.pump()
    await setImmediate()
    assert.equal(db.task(id).attempts, attempt)
    const retry = db.one<{ retryAt: number }>('SELECT retryAt FROM runs ORDER BY id DESC LIMIT 1')!
    assert.ok(retry.retryAt > Date.now() + 28000)
    q.pump()
    assert.equal(db.task(id).attempts, attempt)
    db.run('UPDATE runs SET retryAt=0')
    db.run('UPDATE tasks SET retryAt=0')
  }
  assert.equal(db.task(id).status, 'blocked')
})

test('invalid bulk edits roll back, stale clients conflict and recurrence is idempotent', () => {
  const db = new Store()
  const id = add(db, { due: '2028-01-31T17:30', repeat: 'Monthly' })
  const other = add(db, { agentId: null })
  const original = db.task(id)
  assert.throws(() => act(db, 'run', id, other), /Assign/)
  assert.equal(db.task(id).version, 1)
  act(db, 'complete', id)
  assert.throws(
    () => applyActions(db, actionInput.parse({ action: 'complete', tasks: [original] })),
    /changed/,
  )
  act(db, 'reopen', id)
  act(db, 'complete', id)
  assert.equal(taskList(db, { day: '2028-02-29' }).total, 1)
  assert.equal(taskList(db, { day: '2028-02-29' }).items[0].due, '2028-02-29T17:30')
})

test('delegation spans pages, preserves consent boundaries and validates the preview', () => {
  const db = new Store()
  db.update('agents', 2, { model: 'openai' })
  db.update('agents', 7, { enabled: 0 })
  db.update('agents', 1, { dailyLimit: 2 })
  for (let i = 0; i < 30; i++) add(db, { agentId: null })
  const skip = add(db, { agentId: null, scenario: 'Write' })
  const plan = delegate(db, { mode: 'preview', filter: {}, limit: 30 }, ready())
  assert.equal(plan.count, 30)
  assert.equal(plan.agents, 2)
  const input = { mode: 'assign' as const, filter: {}, limit: 30, hash: plan.hash }
  assert.throws(() => delegate(db, { ...input, hash: 'invalid' }, ready()), /changed/)
  db.transaction(() => delegate(db, input, ready()))
  assert.equal(taskList(db, { agent: 1 }).total, 2)
  assert.equal(taskList(db, { agent: 3 }).total, 28)
  assert.equal(db.task(skip).agentId, null)
})
