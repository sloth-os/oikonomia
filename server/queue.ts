import { isRemote, providers, type AgentInput, type Provider, type Settings, type Task } from '../shared.ts'
import { configured, generate, ModelError, type Generate, type Request } from './models.ts'
import { dueOrder, priorityOrder, Problem, Store } from './store.ts'

export const deviceTimeout = 10 * 60_000

type Job = {
  task: Task & { attempts: number }
  runId: number
  request: Request
  reserved: number
  controller: AbortController
}
type Totals = { spend: number; inFlight: number; rpm: number; tpm: number; retryAt: number }

const instructions = {
  Plan: 'Create a practical plan with specific next steps.',
  Analyze: 'Analyze the supplied evidence. Flag uncertainty, risks and missing data.',
  Summarize: 'Summarize the supplied material faithfully. Preserve facts and action items.',
  Write: 'Write a polished draft for the intended reader.',
  Brainstorm: 'Propose distinct, specific ideas with pros and cons.',
}
export function utcStart(now = Date.now()) {
  return Math.floor(now / 86400000) * 86400000
}

export class Queue {
  store: Store
  generate: Generate
  ready: typeof configured
  controllers = new Map<number, AbortController>()
  constructor(store: Store, inference = generate, ready = configured) {
    this.store = store
    this.generate = inference
    this.ready = ready
  }

  recover() {
    // This app runs one scheduler per database. Never silently repeat an interrupted call.
    this.store.transaction(() => {
      this.store.run("UPDATE runs SET state='interrupted', used=reserved WHERE state='running'")
      this.store.run(`UPDATE tasks SET status='blocked', version=version+1,
        reason='The server stopped during this run. Review before retrying.' WHERE status='running'`)
    })
  }

  // Online devices pull only their own work. No prompt is sent to a fallback executor.
  pull(deviceId: number) {
    const { store } = this
    return store.transaction(() => {
      if (store.one("SELECT 1 FROM tasks WHERE deviceId=? AND status='running'", deviceId)) return null
      for (let i = 0; i < 16; i++) {
        const job = this.claim(deviceId)
        if (!job) break
        if (job !== 'blocked') {
          const { system, prompt, model, maxTokens } = job.request
          return {
            runId: job.runId,
            title: job.task.title,
            system,
            prompt,
            context: model.context,
            maxTokens,
          }
        }
      }
      return null
    })
  }

  finishDevice(deviceId: number, runId: number, text: string | null) {
    const { store } = this
    store.transaction(() => {
      const run = store.one<{ taskId: number; reserved: number; started: number }>(
        `SELECT r.taskId,r.reserved,r.started
        FROM runs r JOIN tasks t ON r.taskId=t.id
        WHERE r.id=? AND r.state='running' AND t.status='running' AND t.deviceId=?`,
        runId,
        deviceId,
      )
      if (!run || run.started <= Date.now() - deviceTimeout)
        throw new Problem('This run expired or was stopped. Refresh the inbox.', 409)
      const task = store.task(run.taskId)
      // Meter a device run at its full reservation. A client cannot discount its own spend.
      this.finish(
        task,
        runId,
        store.settings().models.local.name,
        run.reserved,
        text ?? '',
        text ? '' : 'Device inference failed. Check the model, memory and output limit.',
        0,
      )
    })
  }

  private expireDevices() {
    const { store } = this
    const expired = store.all<{ id: number; taskId: number; reserved: number }>(
      `SELECT r.id,r.taskId,r.reserved
      FROM runs r JOIN tasks t ON t.id=r.taskId WHERE r.state='running'
      AND t.deviceId IS NOT NULL AND r.started<=?`,
      Date.now() - deviceTimeout,
    )
    if (expired.length)
      store.transaction(() => {
        for (const r of expired)
          this.finish(
            store.task(r.taskId),
            r.id,
            '',
            r.reserved,
            '',
            'Device timed out. Check the device before retrying.',
            0,
          )
      })
  }

  pump() {
    const { store } = this
    this.expireDevices()
    if (
      !store.one(
        "SELECT 1 FROM tasks WHERE deviceId IS NULL AND status='queued' AND retryAt<=? LIMIT 1",
        Date.now(),
      )
    )
      return
    // Bound the work per tick even if a large import exhausted its daily allowance.
    for (let i = 0; i < 16; i++) {
      const job = store.transaction(() => this.claim())
      if (!job) break
      if (job === 'blocked') continue
      this.controllers.set(job.runId, job.controller)
      void this.execute(job)
    }
  }

  private totals(provider: Provider, now: number) {
    return this.store.one<Totals>(
      `SELECT
      coalesce(sum(CASE WHEN state='running' THEN reserved WHEN started>=? THEN used ELSE 0 END),0) spend,
      count(*) FILTER(WHERE state='running') inFlight,
      count(*) FILTER(WHERE started>?) rpm,
      coalesce(sum(reserved) FILTER(WHERE started>?),0) tpm,
      coalesce(max(retryAt),0) retryAt FROM runs WHERE model=? AND (started>=? OR state='running' OR retryAt>?)`,
      utcStart(now),
      now - 60000,
      now - 60000,
      provider,
      Math.min(utcStart(now), now - 60000),
      now,
    )!
  }

  private claim(deviceId: number | null = null): Job | 'blocked' | undefined {
    const store = this.store
    const settings = store.settings()
    if (settings.paused) return
    const waiting = store.one<{ n: number }>(
      "SELECT count(*) n FROM tasks WHERE status IN ('running','review')",
    )!
    if (waiting.n >= settings.reviewLimit) return
    const now = Date.now()
    const totals = new Map(providers.map((p) => [p, this.totals(p, now)]))
    const rows = [...totals.values()]
    if (rows.reduce((n, r) => n + r.inFlight, 0) >= settings.parallel) return
    const available = providers.filter((p) => {
      const total = totals.get(p)!
      const model = settings.models[p]
      return total.inFlight < model.parallel && total.rpm < model.rpm && total.retryAt <= now
    })
    if (!available.length) return
    const candidate = store.one<{ id: number }>(
      `SELECT t.id FROM tasks t JOIN agents a ON a.id=t.agentId
      WHERE t.deviceId IS ? AND t.status='queued' AND t.retryAt<=? AND a.model IN (${available.map(() => '?').join(',')})
      AND NOT EXISTS (SELECT 1 FROM tasks b WHERE b.agentId=t.agentId AND b.status='running')
      ORDER BY ${priorityOrder}, ${dueOrder}, t.updated,t.id LIMIT 1`,
      deviceId,
      now,
      ...available,
    )
    if (!candidate) return
    const task = store.task(candidate.id)
    const agent = store.one<AgentInput>('SELECT * FROM agents WHERE id=?', task.agentId)!
    const provider = agent.model
    const model = settings.models[provider]
    const block = (reason: string) => {
      store.update('tasks', task.id, { status: 'blocked', reason, updated: now, version: task.version + 1 })
      store.log(task.id, task.agentId, `Blocked “${task.title}” · ${reason}`)
      return 'blocked' as const
    }
    if (!agent.enabled) return block('Agent is paused.')
    if (isRemote(provider) && settings.localTargets.includes(task.target)) {
      return block('This deliverable requires a local agent. Check Usage & limits.')
    }
    if (isRemote(provider) && !task.cloud) return block('Allow cloud processing for this task first.')
    if (deviceId && provider !== 'local') return block('Device runs require a Local Qwen agent.')
    if (!deviceId && !this.ready()[provider]) return block('Model unavailable. Check Usage & limits.')
    const used = store.one<{ n: number }>(
      'SELECT count(*) n FROM runs WHERE agentId=? AND started>=?',
      task.agentId,
      utcStart(now),
    )!
    if (used.n >= agent.dailyLimit) return block('Agent daily run limit reached. Resets at 00:00 UTC.')
    const request = this.request(task, agent, settings)
    // A byte per input token plus wrapper allowance is deliberately conservative.
    const reserved = Buffer.byteLength(request.prompt + request.system) + 128 + request.maxTokens
    const total = totals.get(provider)!
    if (reserved > model.context) return block('Context limit exceeded. Shorten the task or change model.')
    if (reserved > model.tpm) return block('Request exceeds the per-minute token limit.')
    if (
      total.spend + reserved > model.daily ||
      rows.reduce((n, r) => n + r.spend, 0) + reserved > settings.daily
    ) {
      return block('Daily token budget too low for this request. Check Usage & limits.')
    }
    if (total.tpm + reserved > model.tpm) {
      store.update('tasks', task.id, { retryAt: now + 10000, reason: 'Waiting for token capacity.' })
      return 'blocked'
    }
    const runId = store.insert('runs', {
      agentId: task.agentId,
      taskId: task.id,
      model: provider,
      reserved,
      started: now,
      state: 'running',
    })
    store.update('tasks', task.id, {
      status: 'running',
      version: task.version + 1,
      attempts: task.attempts + 1,
      reason: '',
      updated: now,
    })
    store.log(task.id, task.agentId, `Started “${task.title}”`)
    return { task, runId, request, reserved, controller: new AbortController() }
  }

  private request(task: Task, agent: AgentInput, settings: Settings): Request {
    const goal = this.store.one<{ name: string; target: string }>(
      'SELECT * FROM goals WHERE id=?',
      task.goalId,
    )
    const system = `${agent.role}\n${instructions[task.scenario]} Use only the supplied context. Never claim to have performed external actions. Return only the requested deliverable for human review.`
    const prompt = [
      task.title,
      task.notes,
      goal && 'Goal: ' + goal.name + '. ' + goal.target,
      task.due && 'Due: ' + task.due,
      'Format: ' + task.target + '. Be concise.',
    ]
      .filter(Boolean)
      .join('\n')
    return {
      provider: agent.model,
      model: settings.models[agent.model],
      system,
      prompt,
      maxTokens: settings.scenarios[task.scenario],
    }
  }

  private async execute(job: Job) {
    const { store } = this
    const { task, runId, reserved, request, controller } = job
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(150000)])
    let used = reserved
    let text = ''
    let reason = ''
    let retryAt = 0
    try {
      const result = await this.generate(request, signal)
      if (Number.isSafeInteger(result.tokens) && result.tokens! > 0) used = result.tokens!
      if (!result.text?.trim())
        throw new ModelError('Empty model output. Check the context and output limits.')
      text = result.text.trim()
    } catch (err) {
      reason = signal.aborted
        ? 'Run timed out.'
        : 'Model connection failed. Check the provider and model name.'
      if (err instanceof ModelError) {
        reason = err.message
        if (err.retryMs)
          retryAt =
            Date.now() + Math.max(err.retryMs, 2000 * 2 ** task.attempts) + Math.floor(Math.random() * 500)
      }
    }
    this.controllers.delete(runId)
    store.transaction(() => {
      if (store.one<{ state: string }>('SELECT state FROM runs WHERE id=?', runId)?.state !== 'running')
        return
      this.finish(store.task(task.id), runId, request.model.name, used, text, reason, retryAt)
    })
    setImmediate(() => this.pump())
  }

  private finish(
    task: Job['task'],
    runId: number,
    model: string,
    used: number,
    text: string,
    reason: string,
    retryAt: number,
  ) {
    const { store } = this
    const now = Date.now()
    const status = !reason ? 'review' : retryAt && task.attempts <= 2 ? 'queued' : 'blocked'
    store.update('runs', runId, { state: reason ? 'failed' : 'finished', used, retryAt })
    store.update('tasks', task.id, {
      status,
      updated: now,
      result: text,
      readyAt: text ? now : null,
      version: task.version + 1,
      resultModel: text ? model : '',
      reason,
      retryAt,
    })
    const message =
      status === 'review' ? 'Ready for review' : status === 'queued' ? 'Retry scheduled' : 'Blocked'
    store.log(task.id, task.agentId, `${message} · ${task.title}`)
  }
}
