import { z } from 'zod'
import {
  priorities,
  repeats,
  scenarios,
  shiftDay,
  targets,
  type Action,
  type Task,
  type TaskInput,
} from '../shared.ts'
import { dueOrder, priorityOrder, Problem, Store, taskSelect } from './store.ts'

const id = z.number().int().positive()
export const taskInput = z
  .object({
    deviceId: id.nullable().default(null),
    title: z.string().trim().min(1).max(180),
    notes: z.string().max(50000).default(''),
    priority: z.enum(priorities).default('Medium'),
    spaceId: id,
    goalId: id.nullable().default(null),
    due: z
      .union([z.iso.datetime({ local: true, precision: -1 }).refine((x) => x.length === 16), z.literal('')])
      .default(''),
    repeat: z.enum(repeats).default('Never'),
    agentId: id.nullable().default(null),
    scenario: z.enum(scenarios).default('Plan'),
    target: z.enum(targets).default('Checklist'),
    cloud: z.literal([0, 1]).default(0),
  })
  .refine((t) => t.repeat === 'Never' || t.due, { message: 'Repeating tasks require a due date.' })

export const listOptions = z.object({
  q: z.string().max(180).default(''),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
})

const filters = listOptions.extend({
  status: z.string().optional(),
  space: z.coerce.number().optional(),
  device: z.coerce.number().int().min(0).optional(),
  goal: z.coerce.number().optional(),
  agent: z.coerce.number().optional(),
  day: z.iso.date().optional(),
  sort: z.enum(['priority', 'due', 'updated']).default('due'),
  priority: z.enum(priorities).optional(),
  overdue: z.iso.date().optional(),
})

export function taskScope(query: unknown) {
  const options = filters.parse(query)
  const terms = ['1']
  const values: (string | number)[] = []
  function add(term: string, ...params: (string | number)[]) {
    terms.push(term)
    values.push(...params)
  }
  if (options.q) add("instr(lower(t.title||' '||t.notes||' '||coalesce(a.name,'')),lower(?))", options.q)
  if (options.space) add('t.spaceId=?', options.space)
  if (options.device === 0) add('t.deviceId IS NULL')
  if (options.device) add('t.deviceId=?', options.device)
  if (options.goal) add('t.goalId=?', options.goal)
  if (options.agent) add('t.agentId=?', options.agent)
  if (options.agent === 0) add('t.agentId IS NULL')
  if (options.priority) add('t.priority=?', options.priority)
  if (options.day) add('t.due BETWEEN ? AND ?', options.day, options.day + 'T23:59')
  if (options.overdue) add("t.due!='' AND t.due<? AND t.status!='done'", options.overdue)
  if (options.status === 'open') add("t.status!='done'")
  else if (options.status) add('t.status=?', options.status)
  const sort = {
    due: dueOrder + ', ' + priorityOrder,
    priority: priorityOrder + ', ' + dueOrder,
    updated: 't.updated DESC',
  }[options.sort]
  const where = ' WHERE ' + terms.join(' AND ')
  return { where, values, sort, options }
}

export function taskList(store: Store, query: unknown) {
  const { where, values, options, sort } = taskScope(query)
  const total = store.one<{ n: number }>(
    'SELECT COUNT(*) n FROM tasks t LEFT JOIN agents a ON a.id=t.agentId' + where,
    ...values,
  )!.n
  const items = store.all<Task>(
    taskSelect + where + " ORDER BY t.status='done', " + sort + ', t.id LIMIT ? OFFSET ?',
    ...values,
    options.limit,
    (options.page - 1) * options.limit,
  )
  return { items, total }
}

export function validateRoute(db: Store, task: Pick<TaskInput, 'deviceId' | 'agentId' | 'cloud'>) {
  if (!task.deviceId) return
  if (
    task.cloud ||
    (task.agentId && !db.one("SELECT 1 FROM agents WHERE id=? AND model='local'", task.agentId))
  )
    throw new Problem('Choose a Local Qwen agent or work manually on this device.')
}

export function createTask(db: Store, input: TaskInput, previous: number | null = null) {
  validateRoute(db, input)
  const now = Date.now()
  const id = db.insert('tasks', { ...input, previous, created: now, updated: now })
  db.log(id, null, 'Created “' + input.title + '”')
  return id
}

function repeatTask(db: Store, task: Task) {
  if (task.repeat === 'Never' || db.one('SELECT id FROM tasks WHERE previous=?', task.id)) return
  const [day, time] = task.due.split('T')
  let next: string
  if (task.repeat === 'Monthly') {
    const date = new Date(day + 'T00:00Z')
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 2, 0))
    last.setUTCDate(Math.min(last.getUTCDate(), date.getUTCDate()))
    next = last.toISOString().slice(0, 10)
  } else next = shiftDay(day, task.repeat === 'Daily' ? 1 : 7)
  createTask(db, taskInput.parse({ ...task, due: next + 'T' + time, cloud: 0 }), task.id)
}

const editable = ['todo', 'progress', 'blocked']
export function editableTask(db: Store, id: number, version: number) {
  const task = db.task(id)
  if (task.version !== version || !editable.includes(task.status))
    throw new Problem('Task changed. Reopen it before editing.', 409)
  return task
}

export const actionInput = z.object({
  action: z.enum(['run', 'stop', 'start', 'complete', 'reopen', 'approve', 'revise', 'delete', 'assign']),
  tasks: z
    .array(z.object({ id, version: id }))
    .min(1)
    .max(100),
  feedback: z.string().trim().max(2000).default(''),
  agentId: id.nullable().optional(),
})
type Batch = z.infer<typeof actionInput>
const allowed: Record<Action | 'assign', string[]> = {
  run: editable,
  start: ['todo'],
  complete: editable,
  stop: ['running', 'queued', 'progress'],
  approve: ['review'],
  revise: ['review'],
  reopen: ['done'],
  delete: [...editable, 'done', 'review'],
  assign: editable,
}

export function applyActions(db: Store, batch: Batch) {
  const { action, feedback } = batch
  const abort: number[] = []
  db.transaction(() => {
    for (const { id, version } of batch.tasks) {
      const task = db.task(id)
      if (task.version !== version || !allowed[action].includes(task.status)) {
        throw new Problem(`“${task.title}” changed or cannot accept this action. Refresh the selection.`, 409)
      }
      if (action === 'delete') {
        db.run('DELETE FROM tasks WHERE id=?', id)
        continue
      }
      const now = Date.now()
      const changes: Record<string, number | string | null> = {
        version: version + 1,
        updated: now,
        sample: 0,
        reason: '',
        retryAt: 0,
      }
      let event: string
      switch (action) {
        case 'run':
          if (!task.agentId) throw new Problem('Assign an agent first.')
          validateRoute(db, task)
          changes.status = 'queued'
          changes.attempts = 0
          event =
            'Queued for ' + task.agentName + (task.deviceName ? ' on ' + task.deviceName : ' on the server')
          break
        case 'start':
          changes.status = 'progress'
          event = 'Started work'
          break
        case 'stop': {
          const active = db.one<{ id: number }>("SELECT id FROM runs WHERE taskId=? AND state='running'", id)
          if (active) {
            db.run("UPDATE runs SET state='cancelled',used=reserved WHERE id=?", active.id)
            abort.push(active.id)
          }
          changes.status = 'todo'
          event = 'Stopped work'
          break
        }
        case 'assign':
          validateRoute(db, { deviceId: task.deviceId, agentId: batch.agentId ?? null, cloud: 0 })
          changes.agentId = batch.agentId ?? null
          changes.cloud = 0
          changes.status = 'todo'
          event = 'Changed assignment'
          break
        case 'complete':
        case 'approve':
          changes.status = 'done'
          changes.completed = now
          event = action === 'approve' ? 'Approved result' : 'Completed task'
          repeatTask(db, task)
          break
        case 'reopen':
          changes.status = task.result ? 'review' : 'todo'
          changes.completed = null
          event = 'Reopened task'
          break
        case 'revise':
          changes.status = 'todo'
          changes.completed = null
          changes.result = ''
          changes.resultModel = ''
          changes.readyAt = null
          changes.cloud = 0
          if (feedback) changes.notes = (task.notes + '\n\nRevision: ' + feedback).trim()
          if (String(changes.notes).length > 50000)
            throw new Problem('Shorten revision feedback or task notes.')
          event = 'Returned for revision'
          break
      }
      db.update('tasks', id, changes)
      db.log(id, null, event + ' · ' + task.title)
    }
  })
  return abort
}
