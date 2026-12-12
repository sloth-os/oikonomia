import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { dayKey, scenarios } from '../shared.ts'
import { api } from '../server/api.ts'
import { Store } from '../server/store.ts'
import { Queue } from '../server/queue.ts'

const folder = mkdtempSync(join(tmpdir(), 'oikonomia-bench-'))
const db = new Store(join(folder, 'test.sqlite'))
const app = express()
const queue = new Queue(
  db,
  async () => {
    throw new Error('Benchmark cannot run inference')
  },
  () => ({ local: true, ollama: false, openai: false, anthropic: false }),
)
app.use('/api', api(db, queue))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'

async function request(path: string, body?: unknown) {
  const res = await fetch(
    url + path,
    body
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {},
  )
  const result = await res.json()
  assert.ok(res.ok, result.error)
  return result
}
async function measure(path: string, check: (result: any) => void) {
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const start = performance.now()
    const result = await request(path)
    times.push(performance.now() - start)
    check(result)
  }
  times.sort((a, b) => a - b)
  console.log(`${path} · p50 ${times[9].toFixed(1)} ms · p95 ${times[18].toFixed(1)} ms`)
}

try {
  const day = dayKey()
  const phone = { key: 'a'.repeat(64), kind: 'phone', name: 'Phone', installed: true }
  const desktop = { key: 'b'.repeat(64), kind: 'desktop', name: 'Desktop', installed: true }
  const phoneId = (await request('devices', phone)).id
  const desktopId = (await request('devices', desktop)).id
  const destinations = [null, phoneId, desktopId]
  const workers = Array.from({ length: 10000 }, (_, i) => ({
    name: 'Assistant ' + i,
    role: 'Help plan daily work.',
    specialty: scenarios[i % scenarios.length],
  }))
  const start = performance.now()
  const agents = await request('import/agents', workers)
  assert.equal(agents.count, 10000)
  const rows = Array.from({ length: 10000 }, (_, i) => ({
    title: 'Task ' + i,
    deviceId: destinations[i % destinations.length],
    agentId: agents.first + i,
    spaceId: (i % 5) + 1,
    due: day + 'T10:00',
    scenario: workers[i].specialty,
    notes: 'Project context. '.repeat(20),
  }))
  const tasks = await request('import/tasks', rows)
  assert.equal(tasks.count, 10000)
  console.log(`Imported 10,000 agents and 10,000 tasks in ${Math.round(performance.now() - start)} ms`)
  await measure('state?day=' + day, (r) => {
    assert.equal(r.counts.open, 10000)
    assert.equal(r.counts.agents, 10008)
    assert.equal(r.today.length, 8)
  })
  await measure('agents?page=401', (r) => assert.equal(r.items.at(-1).name, 'Assistant 9999'))
  await measure('tasks?page=400', (r) => assert.equal(r.items.at(-1).agentName, 'Assistant 9999'))
  await measure('tasks?q=Task%209999', (r) => assert.equal(r.items[0].id, tasks.last))
  await measure('agents?q=Assistant%209999', (r) => assert.equal(r.items[0].id, agents.last))
  for (const destination of destinations) {
    await measure('tasks?device=' + (destination ?? 0), (r) => {
      assert.equal(r.total, destination === null ? 3334 : 3333)
      for (const task of r.items) assert.equal(task.deviceId, destination)
    })
  }
  const selected = await request('tasks?limit=100')
  const action = await request('actions', { tasks: selected.items, action: 'complete' })
  assert.equal(action.count, 100)
  assert.equal((await request('tasks?status=open')).total, 9900)
  console.log('Verified atomic bulk completion and the remaining open count.')
  db.run("UPDATE tasks SET agentId=NULL, status='todo', completed=NULL")
  const matchStart = performance.now()
  const plan = await request('delegate', { filter: {}, mode: 'preview', limit: 10000 })
  assert.equal(plan.count, 10000)
  const matched = await request('delegate', { filter: {}, mode: 'assign', limit: 10000, hash: plan.hash })
  assert.equal(matched.count, 10000)
  assert.equal(matched.agents, 10000)
  assert.equal((await request('tasks?agent=0')).total, 0)
  console.log(
    `Previewed and assigned ${matched.count} tasks across ${matched.agents} agents in ${Math.round(performance.now() - matchStart)} ms`,
  )
  // Queue both devices without running a model on the benchmark host.
  db.run("UPDATE tasks SET status='queued' WHERE deviceId IS NOT NULL")
  queue.pump()
  assert.equal((await request('tasks?status=running')).total, 0)
  for (const [device, title] of [
    [phone, 'Task 1'],
    [desktop, 'Task 2'],
  ] as const) {
    const { job } = await request('devices/claim', device)
    assert.equal(job.title, title)
    await request('devices/finish', { key: device.key, runId: job.runId, text: 'Benchmark result' })
  }
  assert.equal((await request('tasks?status=review')).total, 2)
  console.log('Verified separate server, phone and desktop queues, claims and results.')
} finally {
  server.close()
  db.db.close()
  rmSync(folder, { recursive: true, force: true })
}
