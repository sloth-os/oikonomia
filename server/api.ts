import { createHash } from 'node:crypto'
import express, { type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import {
  colors,
  defaults,
  providers,
  scenarios,
  spaceIcons,
  targets,
  type Activity,
  type Agent,
  type Device,
} from '../shared.ts'
import { activitySelect, Problem, Store } from './store.ts'
import {
  applyActions,
  actionInput,
  createTask,
  editableTask,
  listOptions,
  taskInput,
  taskList,
  validateRoute,
} from './tasks.ts'
import { delegate, delegationInput } from './delegate.ts'
import { Queue, utcStart } from './queue.ts'

const name = z.string().trim().min(1).max(64)
const identity = z.object({
  key: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .transform((key) => createHash('sha256').update(key).digest('hex')),
})
const register = identity.extend({ name, kind: z.enum(['phone', 'desktop']), installed: z.boolean() })
const report = identity.extend({
  runId: z.number().int().positive(),
  text: z.string().trim().min(1).max(100000).nullable(),
})
const number = (max = 100000000) => z.number().int().min(1).max(max)
const id = z.coerce.number().int().positive()
const agentInput = z.object({
  name,
  role: z.string().trim().min(1).max(2000),
  model: z.enum(providers).default('local'),
  specialty: z.enum([...scenarios, 'General']).default('General'),
  dailyLimit: number(10000).default(30),
  avatar: z.number().int().min(0).max(7).default(0),
  enabled: z.literal([0, 1]).default(1),
})
const space = z.object({ name, icon: z.enum(spaceIcons), color: z.enum(colors) })
const goal = z.object({ name, target: z.string().trim().min(1).max(500) })
const limits = z.object({
  name: z.string().trim().min(1).max(120),
  rpm: number(),
  tpm: number(),
  daily: number(),
  parallel: number(16),
  context: z.number().int().min(512).max(2000000),
})
const preferences = z.object({
  owner: name,
  daily: number(),
  parallel: number(16),
  reviewLimit: number(10000),
  paused: z.boolean(),
  scenarios: z.record(z.enum(scenarios), number(8192)),
  models: z.record(z.enum(providers), limits),
  localTargets: z.array(z.enum(targets)).max(targets.length),
})
function agentList(db: Store, q: unknown) {
  const query = listOptions
    .extend({
      enabled: z.enum(['0', '1']).optional(),
      model: z.enum(providers).optional(),
      specialty: z.enum(scenarios).optional(),
      selected: z.coerce.number().optional(),
    })
    .parse(q)
  const conditions = ["instr(lower(a.name||' '||a.role), lower(?))"]
  const params: (string | number)[] = [query.q]
  if (query.enabled) {
    conditions.push('a.enabled=?')
    params.push(+query.enabled)
  }
  if (query.model) {
    conditions.push('a.model=?')
    params.push(query.model)
  }
  if (query.selected) {
    conditions.push('a.id=?')
    params.push(query.selected)
  }
  const clause = ' FROM agents a WHERE ' + conditions.join(' AND ')
  const total = db.one<{ n: number }>('SELECT count(*) n' + clause, ...params)!.n
  const order = query.specialty ? "a.specialty=? DESC, a.specialty='General' DESC," : ''
  if (query.specialty) params.push(query.specialty)
  const items = db.all<Agent>(
    `SELECT a.*,
    (SELECT count(*) FROM tasks WHERE agentId=a.id AND status!='done') assignments,
    (SELECT count(*) FROM runs WHERE agentId=a.id AND started>=?) runs,
    EXISTS(SELECT 1 FROM tasks WHERE agentId=a.id AND status='running') busy
    ${clause} ORDER BY ${order} a.id LIMIT ? OFFSET ?`,
    utcStart(),
    ...params,
    query.limit,
    (query.page - 1) * query.limit,
  )
  return { items, total }
}

export function api(db: Store, queue: Queue) {
  const router = express.Router()
  router.use(express.json({ limit: '16mb' }))
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'GET' && !req.is('application/json'))
      return res.status(415).json({ error: 'Send JSON.' })
    next()
  })
  // Device keys bind jobs to an installation. All routes still require workspace authentication.
  router.post('/devices', (req, res) => {
    const { key, name, kind, installed } = register.parse(req.body)
    const device = db.one<Device>(
      `INSERT INTO devices(name,kind,installed,lastSeen,digest) VALUES(?,?,?,?,?)
      ON CONFLICT(digest) DO UPDATE SET name=excluded.name,lastSeen=excluded.lastSeen,installed=excluded.installed
      WHERE devices.kind=excluded.kind RETURNING id,name,kind,lastSeen,installed`,
      name,
      kind,
      +installed,
      Date.now(),
      key,
    )
    if (!device) throw new Problem('This installation belongs to a different device type.', 409)
    res.json(device)
  })
  function touchDevice(digest: string) {
    const device = db.one<Pick<Device, 'id' | 'installed'>>(
      'UPDATE devices SET lastSeen=? WHERE digest=? RETURNING id,installed',
      Date.now(),
      digest,
    )
    if (!device) throw new Problem('Connect this device first.', 403)
    return device
  }
  router.post('/devices/claim', (req, res) => {
    const device = touchDevice(identity.parse(req.body).key)
    if (!device.installed) throw new Problem('Download Qwen on this device first.', 409)
    res.json({ job: queue.pull(device.id) })
  })
  router.post('/devices/finish', (req, res) => {
    const { key, runId, text } = report.parse(req.body)
    const device = touchDevice(key)
    queue.finishDevice(device.id, runId, text)
    res.json({ ok: true })
    setImmediate(() => queue.pump())
  })
  router.get('/state', (req, res) => {
    res.json({ ...db.summary(z.iso.date().parse(req.query.day)), ready: queue.ready() })
  })
  router.get('/tasks', (req, res) => res.json(taskList(db, req.query)))
  router.get('/tasks/:id', (req, res) => {
    const task = db.task(id.parse(req.params.id))
    const history = db.all<Activity>(
      activitySelect + ' WHERE taskId=? ORDER BY at DESC,e.id DESC LIMIT 30',
      task.id,
    )
    res.json({ task, history })
  })
  router.get('/calendar', (req, res) => {
    const prefix = z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .parse(req.query.month)
    res.json(
      db.all(
        `SELECT substr(due,1,10) day,count(*) total,
      count(*) FILTER(WHERE status='done') done FROM tasks WHERE due BETWEEN ? AND ? GROUP BY day`,
        prefix,
        prefix + '-31T23:59',
      ),
    )
  })
  router.post('/tasks', (req, res) => {
    const task = taskInput.parse(req.body)
    const taskId = db.transaction(() => createTask(db, task))
    res.status(201).json(db.task(taskId))
  })
  router.put('/tasks/:id', (req, res) => {
    const taskId = id.parse(req.params.id)
    const input = taskInput.parse(req.body)
    db.transaction(() => {
      const current = editableTask(db, taskId, number().parse(req.body.version))
      if (req.body.deviceId === undefined) input.deviceId = current.deviceId
      validateRoute(db, input)
      db.update('tasks', taskId, {
        ...input,
        version: current.version + 1,
        sample: 0,
        updated: Date.now(),
        status: current.status === 'blocked' ? 'todo' : current.status,
        reason: '',
      })
      db.log(taskId, null, 'Updated task · ' + input.title)
    })
    res.json(db.task(taskId))
  })
  router.post('/actions', (req, res) => {
    const batch = actionInput.parse(req.body)
    const cancelled = applyActions(db, batch)
    for (const runId of cancelled) queue.controllers.get(runId)?.abort()
    res.json({ count: batch.tasks.length })
    setImmediate(() => queue.pump())
  })
  router.post('/delegate', (req, res) => {
    const input = delegationInput.parse(req.body)
    const result = db.transaction(() => delegate(db, input, queue.ready()))
    res.json(result)
    if (input.mode === 'queue') setImmediate(() => queue.pump())
  })
  router.get('/agents', (req, res) => res.json(agentList(db, req.query)))
  router.post('/agents', (req, res) =>
    res.status(201).json({ id: db.insert('agents', agentInput.parse(req.body)) }),
  )
  router.put('/agents/:id', (req, res) => {
    const agentId = id.parse(req.params.id)
    const data = agentInput.parse(req.body)
    db.transaction(() => {
      const prev = db.one<Agent>('SELECT * FROM agents WHERE id=?', agentId)
      if (prev?.model !== data.model) {
        if (db.one("SELECT 1 FROM tasks WHERE agentId=? AND status IN ('queued','running')", agentId)) {
          throw new Problem('Stop queued and running tasks before switching models.')
        }
        if (
          data.model !== 'local' &&
          db.one("SELECT 1 FROM tasks WHERE agentId=? AND deviceId IS NOT NULL AND status!='done'", agentId)
        )
          throw new Problem('Reassign this agent’s device tasks before switching models.')
        db.run('UPDATE tasks SET cloud=0,version=version+1 WHERE agentId=?', agentId)
      }
      db.update('agents', agentId, data)
    })
    res.json({ id: agentId })
  })
  router.post('/import/:kind', (req, res) => {
    const kind = z.enum(['agents', 'tasks']).parse(req.params.kind)
    const records = z.array(z.unknown()).min(1).max(10000).parse(req.body)
    const ids = db.transaction(() =>
      records.map((record) =>
        kind === 'agents'
          ? db.insert('agents', agentInput.parse(record))
          : createTask(db, { ...taskInput.parse(record), cloud: 0 }),
      ),
    )
    res.status(201).json({ count: ids.length, first: ids[0], last: ids.at(-1) })
  })
  router.get('/activity', (req, res) => {
    const { page, limit } = listOptions.parse(req.query)
    const total = db.one<{ n: number }>('SELECT count(*) n FROM activity')!.n
    res.json({
      total,
      items: db.all<Activity>(
        activitySelect + ' ORDER BY at DESC,e.id DESC LIMIT ? OFFSET ?',
        limit,
        (page - 1) * limit,
      ),
    })
  })
  router.post('/spaces', (req, res) =>
    res.status(201).json({ id: db.insert('spaces', space.parse(req.body)) }),
  )
  router.put('/spaces/:id', (req, res) => {
    db.update('spaces', id.parse(req.params.id), space.parse(req.body))
    res.json({ ok: true })
  })
  router.post('/goals', (req, res) => res.status(201).json({ id: db.insert('goals', goal.parse(req.body)) }))
  router.put('/goals/:id', (req, res) => {
    db.update('goals', id.parse(req.params.id), goal.parse(req.body))
    res.json({ ok: true })
  })
  router.put('/settings', (req, res) => {
    const settings = preferences.parse(req.body)
    settings.models.local.name = defaults.models.local.name
    settings.models.local.context = Math.min(8192, settings.models.local.context)
    db.update('preferences', 1, { data: JSON.stringify(settings) })
    res.json({ ok: true })
  })
  router.post('/clear-examples', (_req, res) => {
    db.transaction(() => {
      db.run('DELETE FROM activity WHERE sample=1')
      db.run('DELETE FROM tasks WHERE sample=1')
    })
    res.json({ ok: true })
  })
  router.use((_req, res) => res.status(404).json({ error: 'Unknown API endpoint.' }))
  const handle: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof z.ZodError) {
      const issue = error.issues[0]
      res.status(400).json({ error: [issue.path.join(' · '), issue.message].filter(Boolean).join(' · ') })
    } else if (error instanceof Problem) {
      res.status(error.status).json({ error: error.message })
    } else if (error instanceof SyntaxError || error.status === 413) {
      res.status(400).json({ error: 'Provide valid JSON up to 16 MB.' })
    } else if (error.errcode === 2067) {
      res.status(409).json({ error: 'That name is already taken.' })
    } else if (error.errcode === 787) {
      res.status(400).json({ error: 'Check the space, goal, agent and device IDs.' })
    } else {
      console.error(error)
      res.status(500).json({ error: 'Could not complete the request.' })
    }
  }
  router.use(handle)
  return router
}
