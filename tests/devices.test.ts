import { strict as assert } from 'node:assert'
import test from 'node:test'
import { once } from 'node:events'
import express from 'express'
import { api } from '../server/api.ts'
import { Queue, deviceTimeout } from '../server/queue.ts'
import { Store } from '../server/store.ts'
import { actionInput, applyActions, createTask, taskInput } from '../server/tasks.ts'
import { delegate } from '../server/delegate.ts'
import { dayKey } from '../shared.ts'

const unavailable = () => ({ local: false, ollama: false, openai: false, anthropic: false })
const phone = { key: 'a'.repeat(64), name: 'Personal', kind: 'phone', installed: true }
const desktop = { key: 'b'.repeat(64), name: 'Office', kind: 'desktop', installed: true }

test('device API isolates routes, preserves assignments and rejects cancelled or misdirected results', async (t) => {
  const db = new Store()
  const queue = new Queue(db, undefined, unavailable)
  const app = express()
  app.use('/api', api(db, queue))
  const server = app.listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
    db.db.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const { port } = address
  async function call(route: string, body?: unknown, status = 200, method = 'POST') {
    const r = await fetch(`http://127.0.0.1:${port}/api/${route}`, {
      method: body ? method : 'GET',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = await r.json()
    assert.equal(r.status, status, JSON.stringify(json))
    return json
  }
  const p = await call('devices', { ...phone, installed: false })
  const d = await call('devices', desktop)
  await call('devices/claim', phone, 409)
  await call('devices/claim', { key: 'c'.repeat(64) }, 403)
  assert.equal((await call('devices', phone)).id, p.id)
  assert.equal(p.digest, undefined)
  const summary = await call('state?day=' + dayKey())
  assert.equal(summary.devices.length, 2)
  assert(!JSON.stringify(summary.devices).includes('digest'))
  const input = { title: 'Sort receipts', spaceId: 1, agentId: 1 }
  const task = await call('tasks', { ...input, deviceId: p.id }, 201)
  assert.equal(task.deviceName, phone.name)
  const updated = await call('tasks/' + task.id, { ...input, version: 1 }, 200, 'PUT')
  assert.equal(updated.deviceId, p.id)
  await call('actions', { action: 'run', tasks: [updated] })
  queue.pump()
  assert.equal(db.task(task.id).status, 'queued')
  assert.equal((await call('tasks?device=0')).total, 0)
  assert.equal((await call('tasks?device=' + d.id)).total, 0)
  assert.equal((await call('tasks?device=' + p.id)).total, 1)
  assert.equal((await call('devices/claim', desktop)).job, null)
  const { job } = await call('devices/claim', phone)
  assert.equal(job.maxTokens, db.settings().scenarios.Plan)
  assert.match(job.prompt, /Sort receipts/)
  assert.equal((await call('devices/claim', phone)).job, null)
  const result = { runId: job.runId, text: 'Draft' }
  await call('devices/finish', { ...desktop, ...result }, 409)
  await call('actions', { action: 'stop', tasks: [db.task(task.id)] })
  await call('actions', { action: 'run', tasks: [db.task(task.id)] })
  const next = await call('devices/claim', phone)
  await call('devices/finish', { ...phone, ...result }, 409)
  await call('devices/finish', { ...phone, ...result, runId: next.job.runId })
  await call('devices/finish', { ...phone, ...result, runId: next.job.runId }, 409)
  const review = db.task(task.id)
  assert.equal(review.status, 'review')
  assert.equal(review.result, 'Draft')
  assert(db.summary(dayKey()).usage[0].used > 0)
  await call('actions', { action: 'approve', tasks: [review] })
  assert.equal(db.task(task.id).status, 'done')
})

function fixture() {
  const db = new Store()
  const deviceId = db.insert('devices', {
    name: 'Home',
    kind: 'desktop',
    digest: 'private',
    lastSeen: 0,
    installed: 1,
  })
  const queue = new Queue(db, undefined, unavailable)
  function add(agentId: number | null, destination: number | null = deviceId) {
    return createTask(db, taskInput.parse({ spaceId: 1, title: 'Work', agentId, deviceId: destination }))
  }
  function run(id: number) {
    applyActions(db, actionInput.parse({ action: 'run', tasks: [db.task(id)] }))
  }
  return { db, deviceId, queue, add, run }
}

test('expired and failed device leases block without replay and keep the original reservation', () => {
  const { db, deviceId, queue, add, run } = fixture()
  const id = add(1)
  run(id)
  const job = queue.pull(deviceId)!
  const held = db.summary(dayKey()).usage[0].reserved
  assert(held > 0)
  db.update('runs', job.runId, { started: Date.now() - deviceTimeout })
  assert.throws(() => queue.finishDevice(deviceId, job.runId, 'Late'), /expired/)
  queue.pump()
  assert.equal(db.task(id).status, 'blocked')
  assert.equal(queue.pull(deviceId), null)
  assert.equal(db.summary(dayKey()).usage[0].used, held)
  run(id)
  queue.finishDevice(deviceId, queue.pull(deviceId)!.runId, null)
  assert.match(db.task(id).reason, /Device inference failed/)
})

test('workspace limits span server and devices, and each device can run at most one job', () => {
  const { db, deviceId, queue, add, run } = fixture()
  const settings = db.settings()
  settings.models.local.parallel = 3
  settings.parallel = 1
  db.update('preferences', 1, { data: JSON.stringify(settings) })
  const id = add(1)
  run(id)
  run(add(2))
  const other = add(3, null)
  run(other)
  const job = queue.pull(deviceId)!
  queue.pump()
  assert.equal(db.task(other).status, 'queued')
  settings.parallel = 3
  db.update('preferences', 1, { data: JSON.stringify(settings) })
  assert.equal(queue.pull(deviceId), null)
  queue.finishDevice(deviceId, job.runId, 'Complete')
  settings.reviewLimit = 1
  db.update('preferences', 1, { data: JSON.stringify(settings) })
  assert.equal(queue.pull(deviceId), null)
  queue.pump()
  assert.equal(db.task(other).status, 'queued')
})

test('device delegation uses Qwen even without a server model and shares agent capacity', () => {
  const { db, add } = fixture()
  db.run('UPDATE agents SET enabled=0')
  db.update('agents', 1, { enabled: 1, specialty: 'General', dailyLimit: 1 })
  db.update('agents', 2, { enabled: 1, specialty: 'General', model: 'ollama' })
  assert.throws(() => add(2), /Local Qwen/)
  const device = add(null)
  const server = add(null, null)
  const input = { filter: {}, limit: 20, mode: 'preview' } as const
  const ready = { ...unavailable(), ollama: true }
  const result = delegate(db, input, ready)
  delegate(db, { ...input, mode: 'queue', hash: result.hash }, ready)
  assert.equal(db.task(device).agentId, 1)
  assert.equal(db.task(server).agentId, 2)
  db.run("UPDATE tasks SET status='todo',agentId=NULL")
  db.update('agents', 2, { enabled: 0 })
  assert.equal(delegate(db, input, { ...ready, local: true }).count, 1)
})
