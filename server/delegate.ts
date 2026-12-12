import { createHash } from 'node:crypto'
import { z } from 'zod'
import { type Agent, type MatchPlan, type Provider, type Task } from '../shared.ts'
import { utcStart } from './queue.ts'
import { Store, Problem } from './store.ts'
import { taskScope } from './tasks.ts'

export const delegationInput = z.object({
  filter: z.record(z.string(), z.string()),
  limit: z.number().int().min(1).max(10000),
  mode: z.enum(['preview', 'assign', 'queue']),
  hash: z.string().optional(),
})
type Input = z.infer<typeof delegationInput>
type Candidate = Pick<Task, 'id' | 'title' | 'scenario' | 'version' | 'deviceId'>
type Member = Pick<Agent, 'name' | 'id' | 'model' | 'specialty'> & { capacity: number }

// Use one round-robin pool per specialty, starting with the least loaded member.
// Generalists handle work that has no available specialist.
function pool(ready: Record<Provider, boolean>) {
  // Keep one turn per agent across every destination. Two cursors let a device
  // skip Ollama without consuming or reordering that agent's turn on the server.
  type Turn = { agent: Member; order: number }
  const local: Turn[] = []
  const ollama: Turn[] = []
  let qwenCursor = 0,
    ollamaCursor = 0,
    order = 0
  function add(agent: Member) {
    const turns = agent.model === 'local' ? local : ollama
    turns.push({ agent, order: order++ })
  }
  return {
    add,
    take(deviceId: number | null) {
      const qwen = deviceId || ready.local ? local[qwenCursor] : undefined
      const other = !deviceId && ready.ollama ? ollama[ollamaCursor] : undefined
      if (!qwen && !other) return
      const agent =
        other && (!qwen || other.order < qwen.order)
          ? ollama[ollamaCursor++].agent
          : local[qwenCursor++].agent
      if (--agent.capacity > 0) add(agent)
      return agent
    },
  }
}

export function delegate(db: Store, input: Input, ready: Record<Provider, boolean>): MatchPlan {
  const { where, values, sort } = taskScope({ ...input.filter, sort: 'priority' })
  const tasks = db.all<Candidate>(
    `SELECT t.id,t.title,t.scenario,t.version,t.deviceId FROM tasks t
    LEFT JOIN agents a ON t.agentId=a.id ${where} AND t.status='todo' AND t.agentId IS NULL
    ORDER BY ${sort},t.id`,
    ...values,
  )
  const agents = db.all<Member>(
    `SELECT a.id,a.name,a.model,a.specialty,
    a.dailyLimit-(SELECT count(*) FROM runs WHERE agentId=a.id AND started>=?)
      -(SELECT count(*) FROM tasks WHERE agentId=a.id AND status='queued') capacity
    FROM agents a WHERE enabled=1 AND model IN ('local','ollama')
    ORDER BY (SELECT count(*) FROM tasks WHERE agentId=a.id AND status!='done'),a.id`,
    utcStart(),
  )
  const groups = new Map<string, ReturnType<typeof pool>>()
  for (const agent of agents) {
    if (agent.capacity < 1) continue
    if (!groups.has(agent.specialty)) groups.set(agent.specialty, pool(ready))
    groups.get(agent.specialty)!.add(agent)
  }

  const matches: { task: Candidate; agent: Member }[] = []
  const hash = createHash('sha256')
  for (const task of tasks) {
    const agent = groups.get(task.scenario)?.take(task.deviceId) || groups.get('General')?.take(task.deviceId)
    if (!agent) continue
    matches.push({ task, agent })
    hash.update(JSON.stringify([task.id, task.version, agent.id, agent.model, agent.name]))
    if (matches.length === input.limit) break
  }
  const digest = hash.digest('hex')
  if (input.mode !== 'preview') {
    if (digest !== input.hash) throw new Problem('Assignments changed. Preview the matches again.', 409)
    const update = db.db.prepare(`UPDATE tasks SET agentId=?,status=?,cloud=0,sample=0,attempts=0,
      version=version+1,updated=? WHERE id=?`)
    const status = input.mode === 'queue' ? 'queued' : 'todo'
    const now = Date.now()
    for (const { task, agent } of matches) {
      update.run(agent.id, status, now, task.id)
      db.log(task.id, null, `Assigned to ${agent.name} · ${task.title}`, now)
    }
  }
  return {
    count: matches.length,
    eligible: tasks.length,
    agents: new Set(matches.map((m) => m.agent.id)).size,
    hash: digest,
    examples: matches
      .slice(0, 6)
      .map(({ task, agent }) => ({ title: task.title, scenario: task.scenario, name: agent.name })),
  }
}
