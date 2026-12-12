import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Check, Clipboard, Download, Pencil, Play, Search, Square, Trash2 } from 'lucide-react'
import {
  colors,
  dayKey,
  isRemote,
  priorities,
  providerNames,
  providers,
  repeats,
  scenarios,
  spaceIcons,
  targets,
  type Action,
  type Activity,
  type Agent,
  type MatchPlan,
  type Page,
  type Task,
  type TaskInput,
} from '../shared.ts'
import {
  api,
  Avatar,
  Badge,
  dateLabel,
  Empty,
  Modal,
  number,
  SpaceIcon,
  TaskRow,
  Timeline,
  timeLabel,
  useApp,
  useData,
  useDebounce,
  type Overlay,
} from './common'
import { AgentPicker } from './Lists'

function options(list: readonly string[]) {
  return list.map((v) => <option key={v}>{v}</option>)
}
function useSave() {
  const { notify, refresh, show } = useApp()
  const [saving, set] = useState(false)
  const [error, fail] = useState('')
  async function save(path: string, values: object, edit = false, done?: (response: Task) => Promise<void>) {
    if (saving) return
    set(true)
    fail('')
    try {
      const data = await api<Task>(path, values, edit ? 'PUT' : 'POST')
      refresh()
      if (done) await done(data)
      else {
        show(null)
        notify('Saved')
      }
    } catch (e) {
      fail((e as Error).message)
    } finally {
      set(false)
    }
  }
  return { save, saving, error }
}
function Footer({
  name = 'Save',
  error,
  saving,
  extra,
}: {
  name?: string
  error: string
  saving: boolean
  extra?: ReactNode
}) {
  const { show } = useApp()
  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button className="btn" type="button" onClick={() => show(null)}>
          Cancel
        </button>
        <button className="btn primary" disabled={saving} type="submit">
          {saving ? 'Saving…' : name}
        </button>
        {extra}
      </div>
    </>
  )
}
function TaskForm({ task, day, agent }: Extract<Overlay, { type: 'edit' }>) {
  const { query, state, show, notify, action } = useApp()
  const { save, saving, error } = useSave()
  const [agentId, assign] = useState<number | null>(task?.agentId || agent?.id || Number(query.agent) || null)
  const [scenario, select] = useState<TaskInput['scenario']>(
    task?.scenario || (agent?.specialty !== 'General' && agent?.specialty) || 'Plan',
  )
  const [deviceId, setDevice] = useState(task ? task.deviceId : Number(query.device) || null)
  const device = state.devices.find((d) => d.id === deviceId)
  const [cloud, allow] = useState(task?.cloud || 0)
  const { data } = useData<Page<Agent>>(agentId ? 'agents?selected=' + agentId : null)
  const selected = data?.items[0]
  const remote = selected && isRemote(selected.model)
  const [target, setTarget] = useState<TaskInput['target']>(task?.target || 'Checklist')
  const localOnly = state.settings.localTargets.includes(target)
  const runEnabled =
    selected?.enabled &&
    (deviceId ? selected.model === 'local' : state.ready[selected.model]) &&
    (!remote || (!localOnly && cloud))
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const date = form.get('date')
    const values = {
      ...Object.fromEntries(form),
      spaceId: Number(form.get('spaceId')),
      goalId: Number(form.get('goalId')) || null,
      due: date ? date + 'T' + (form.get('time') || '09:00') : '',
      scenario,
      agentId,
      deviceId,
      target,
      cloud: remote && !localOnly ? cloud : 0,
      version: task?.version,
    }
    const run = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'run'
    save(task ? 'tasks/' + task.id : 'tasks', values, !!task, async (saved) => {
      if (run) await action('run', [saved])
      else notify(task ? 'Changes saved' : 'Task created')
      show(run || task ? { type: 'task', id: saved.id } : null)
    })
  }
  const due = task ? task.due : (day || dayKey()) + 'T09:00'
  return (
    <form onSubmit={submit} className="form stack">
      <label>
        Task name
        <input
          name="title"
          required
          maxLength={180}
          defaultValue={task?.title}
          placeholder="What needs to get done?"
          autoFocus
        />
      </label>
      <label>
        Notes & instructions
        <textarea
          name="notes"
          rows={3}
          maxLength={50000}
          defaultValue={task?.notes}
          placeholder="Add context, source material or success criteria…"
        />
      </label>
      <div className="form-grid">
        <label>
          Space
          <select name="spaceId" defaultValue={task?.spaceId || query.space || state.spaces[0].id}>
            {state.spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Priority
          <select name="priority" defaultValue={task?.priority || 'Medium'}>
            {options(priorities)}
          </select>
        </label>
        <label>
          Due date
          <input type="date" name="date" defaultValue={due.slice(0, 10)} />
        </label>
        <label>
          Time
          <input type="time" name="time" defaultValue={due.slice(11, 16)} />
        </label>
        <label>
          Repeat
          <select name="repeat" defaultValue={task?.repeat}>
            {options(repeats)}
          </select>
        </label>
        <label>
          Goal
          <select name="goalId" defaultValue={task?.goalId || query.goal || ''}>
            <option value="">No goal</option>
            {state.goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Scenario
          <select
            value={scenario}
            onChange={(e) => {
              const next = e.target.value as TaskInput['scenario']
              select(next)
              setTarget(
                (
                  {
                    Plan: 'Checklist',
                    Write: 'Email draft',
                    Analyze: 'Decision memo',
                    Brainstorm: 'Brief',
                    Summarize: 'Brief',
                  } as const
                )[next],
              )
            }}
          >
            {options(scenarios)}
          </select>
        </label>
        <label>
          Deliverable
          <select value={target} onChange={(e) => setTarget(e.target.value as TaskInput['target'])}>
            {options(targets)}
          </select>
        </label>
        <label>
          Run on
          <select
            value={deviceId || ''}
            onChange={(e) => {
              const id = Number(e.target.value) || null
              setDevice(id)
              if (id && selected?.model !== 'local') assign(null)
              allow(0)
            }}
          >
            <option value="">Workspace server</option>
            {state.devices.map((d) => (
              <option value={d.id} key={d.id}>
                {d.name} · {d.kind}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          Assign to
          <AgentPicker
            id={agentId}
            scenario={scenario}
            localOnly={!!deviceId}
            set={(a) => {
              assign(a?.id ?? null)
              allow(0)
            }}
          />
        </div>
      </div>
      {!state.devices.length && (
        <small>Connect a phone or desktop with the native app to run tasks there.</small>
      )}
      {device && (
        <small>
          Open Oikonomia on {device.name} to work manually or run Local Qwen.{' '}
          {device.installed ? '' : 'Download Qwen there before running an agent.'}
        </small>
      )}
      {!deviceId && selected && !state.ready[selected.model] && (
        <p className="notice">
          Configure {providerNames[selected.model]} in Usage & limits to run this agent.
        </p>
      )}
      {remote && localOnly && <p className="notice">This deliverable requires a local agent.</p>}
      {remote && !localOnly && (
        <label className="inline">
          <input type="checkbox" checked={!!cloud} onChange={(e) => allow(+e.target.checked)} />
          Allow {providerNames[selected.model]} to process this task, instructions and linked goal.
        </label>
      )}
      <Footer
        name={task ? 'Save changes' : 'Create task'}
        error={error}
        saving={saving}
        extra={
          agentId ? (
            <button type="submit" value="run" disabled={saving || !runEnabled} className="btn">
              <Play size={14} />
              {deviceId ? 'Save & queue' : 'Save & run'}
            </button>
          ) : null
        }
      />
    </form>
  )
}
function Detail({ id }: { id: number }) {
  const { state, action, show, notify } = useApp()
  const { data, error } = useData<{ task: Task; history: Activity[] }>('tasks/' + id)
  const [confirm, set] = useState<'delete' | 'revise' | null>(null)
  const [feedback, write] = useState('')
  const [pending, wait] = useState(false)
  const [copied, copy] = useState(false)
  if (!data) return <Empty>{error || 'Loading…'}</Empty>
  const { task: t, history } = data
  const space = state.spaces.find((s) => s.id === t.spaceId)!
  const goal = state.goals.find((g) => g.id === t.goalId)
  const editable = ['todo', 'progress', 'blocked'].includes(t.status)
  const active = ['queued', 'running'].includes(t.status)
  const localOnly = t.model && isRemote(t.model) && state.settings.localTargets.includes(t.target)
  const needsPermission = t.model && isRemote(t.model) && !t.cloud && !localOnly
  async function doAction(type: Action) {
    wait(true)
    if (await action(type, [t], { feedback })) {
      if (['complete', 'approve', 'delete'].includes(type)) show(null)
      else set(null)
    }
    wait(false)
  }
  return (
    <div className="stack form detail">
      <div className="line">
        <div className="inline">
          <Badge status={t.status} />
          {!!t.sample && <small>Example task</small>}
        </div>
        <div className="inline">
          {editable && (
            <button className="btn" onClick={() => show({ type: 'edit', task: t })}>
              <Pencil size={14} />
              Edit
            </button>
          )}
          {!active && (
            <button className="icon" aria-label="Delete task" onClick={() => set('delete')}>
              <Trash2 />
            </button>
          )}
        </div>
      </div>
      <h1>{t.title}</h1>
      <div className="inline meta">
        <SpaceIcon space={space} />
        {space.name} · {t.priority} priority ·{' '}
        {t.due ? dateLabel(t.due.slice(0, 10)) + ' at ' + timeLabel(t.due) : 'No due date'}
        {t.repeat !== 'Never' ? ' · ' + t.repeat : ''}
      </div>
      {goal && (
        <p>
          <b>{goal.name}</b> · {goal.target}
        </p>
      )}
      {t.notes && <p className="notes">{t.notes}</p>}
      <div className="inline assigned">
        <Avatar id={t.avatar} size={36} name={t.agentName || undefined} />
        <div>
          <strong>{t.agentName || state.settings.owner}</strong>
          <small>
            {t.model ? state.settings.models[t.model].name + ' · ' : ''}
            {t.scenario} · {t.target} · {t.deviceName ?? 'Workspace server'}
          </small>
        </div>
      </div>
      {editable && localOnly && <div className="notice">Assign a local agent for this deliverable.</div>}
      {editable && needsPermission && (
        <div className="notice">Edit the task to allow cloud processing before running this agent.</div>
      )}
      {t.reason && <div className="notice">{t.reason}</div>}
      {t.status === 'queued' && !t.reason && (
        <p>
          {state.settings.paused
            ? 'Runs are paused in Usage & limits.'
            : state.counts.reviews + state.counts.running >= state.settings.reviewLimit
              ? 'Review limit reached. Complete pending approvals to release capacity.'
              : t.deviceName
                ? 'Waiting for ' + t.deviceName + '. Open the native app and start its worker.'
                : 'Waiting for an available agent and model capacity.'}
        </p>
      )}
      {t.result && (
        <section className="output">
          <div className="line">
            <strong>
              {t.resultModel} · {t.target}
            </strong>
            <button
              className="icon"
              aria-label="Copy result"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(t.result)
                  copy(true)
                } catch {
                  notify('Select the result text to copy it.')
                }
              }}
            >
              {copied ? <Check /> : <Clipboard />}
            </button>
          </div>
          <p>
            {t.result
              .split(/(\*\*[^*\n]+\*\*)/)
              .map((part, i) => (i % 2 ? <strong key={i}>{part.slice(2, -2)}</strong> : part))}
          </p>
        </section>
      )}
      {confirm === 'delete' ? (
        <div className="notice stack">
          <b>Delete this task and its result?</b>
          <div className="inline">
            <button className="btn" onClick={() => set(null)}>
              Cancel
            </button>
            <button className="btn danger" disabled={pending} onClick={() => doAction('delete')}>
              Delete task
            </button>
          </div>
        </div>
      ) : confirm === 'revise' ? (
        <div className="stack">
          <label>
            Revision instructions
            <textarea
              rows={3}
              value={feedback}
              maxLength={2000}
              onChange={(e) => write(e.target.value)}
              placeholder="What should change?"
            />
          </label>
          <small>
            The draft will be cleared and feedback added to the task notes. Run the agent again when ready.
          </small>
          <div className="actions">
            <button className="btn" onClick={() => set(null)}>
              Cancel
            </button>
            <button className="btn primary" disabled={pending} onClick={() => doAction('revise')}>
              Return to tasks
            </button>
          </div>
        </div>
      ) : (
        <fieldset className="actions" disabled={pending}>
          {editable && (
            <>
              {t.status === 'todo' && (
                <button className="btn" onClick={() => doAction('start')}>
                  Start
                </button>
              )}
              {t.status === 'progress' && (
                <button className="btn" onClick={() => doAction('stop')}>
                  Stop
                </button>
              )}
              <button className={'btn' + (!t.agentId ? ' primary' : '')} onClick={() => doAction('complete')}>
                <Check size={16} />
                Mark complete
              </button>
              {!!t.agentId && (
                <button
                  disabled={!!needsPermission || !!localOnly}
                  className="btn primary"
                  onClick={() => doAction('run')}
                >
                  <Play size={15} />
                  {t.deviceId ? 'Queue on device' : 'Run agent'}
                </button>
              )}
            </>
          )}
          {active && (
            <button className="btn" onClick={() => doAction('stop')}>
              <Square size={14} />
              Cancel run
            </button>
          )}
          {t.status === 'review' && (
            <>
              <button className="btn" onClick={() => set('revise')}>
                Request changes
              </button>
              <button className="btn primary" onClick={() => doAction('approve')}>
                <Check size={16} />
                Approve & complete
              </button>
            </>
          )}
          {t.status === 'done' && (
            <button className="btn" onClick={() => doAction('reopen')}>
              Reopen task
            </button>
          )}
        </fieldset>
      )}
      {!!history.length && (
        <details>
          <summary>Task history</summary>
          <Timeline detail items={history} />
        </details>
      )}
    </div>
  )
}
function AgentForm({ agent }: { agent?: Agent }) {
  const { save, saving, error } = useSave()
  const { state } = useApp()
  const [avatar, pick] = useState(agent?.avatar ?? 0)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    save(
      agent ? 'agents/' + agent.id : 'agents',
      {
        ...Object.fromEntries(data),
        dailyLimit: Number(data.get('dailyLimit')),
        enabled: +data.has('enabled'),
        avatar,
      },
      !!agent,
    )
  }
  return (
    <form className="form stack" onSubmit={submit}>
      <div className="avatar-row">
        {colors.map((_, i) => (
          <button
            type="button"
            key={i}
            aria-label={'Avatar ' + (i + 1)}
            aria-pressed={avatar === i}
            onClick={() => pick(i)}
          >
            <Avatar id={i} size={36} name={'Avatar ' + (i + 1)} />
          </button>
        ))}
      </div>
      <label>
        Agent name
        <input name="name" defaultValue={agent?.name} required maxLength={64} autoFocus />
      </label>
      <label>
        Role & instructions
        <textarea
          rows={4}
          name="role"
          maxLength={2000}
          required
          defaultValue={agent?.role}
          placeholder="How should this agent approach your tasks?"
        />
      </label>
      <div className="form-grid">
        <label>
          Specialty
          <select name="specialty" defaultValue={agent?.specialty}>
            {options(['General', ...scenarios])}
          </select>
        </label>
        <label>
          Model
          <select name="model" defaultValue={agent?.model}>
            {providers.map((p) => (
              <option key={p} value={p}>
                {providerNames[p]} · {state.settings.models[p].name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Runs per day
          <input
            name="dailyLimit"
            type="number"
            defaultValue={agent?.dailyLimit || 30}
            required
            min={1}
            max={10000}
          />
        </label>
        <label className="inline">
          <input type="checkbox" name="enabled" defaultChecked={agent ? !!agent.enabled : true} />
          Active
        </label>
      </div>
      <small>Pausing an agent stops new runs. Each agent handles one task at a time.</small>
      <Footer name={agent ? 'Save agent' : 'Create agent'} saving={saving} error={error} />
    </form>
  )
}

function Organize({ item }: { item: Extract<Overlay, { type: 'space' | 'goal' }> }) {
  const { save, saving, error } = useSave()
  const current = item.type === 'space' ? item.space : item.goal
  const [color, pick] = useState(item.type === 'space' ? item.space?.color || 'blue' : 'blue')
  const [icon, select] = useState(item.type === 'space' ? item.space?.icon || 'Star' : 'Star')
  return (
    <form
      className="form stack"
      onSubmit={(e) => {
        e.preventDefault()
        const form = Object.fromEntries(new FormData(e.currentTarget))
        save(item.type + 's' + (current ? '/' + current.id : ''), { ...form, color, icon }, !!current)
      }}
    >
      <label>
        Name
        <input name="name" required maxLength={64} defaultValue={current?.name} autoFocus />
      </label>
      {item.type === 'goal' ? (
        <label>
          Success criteria
          <textarea name="target" rows={4} required maxLength={500} defaultValue={item.goal?.target} />
        </label>
      ) : (
        <>
          <div className="avatar-row">
            {spaceIcons.map((i) => (
              <button
                type="button"
                className="icon"
                key={i}
                aria-pressed={i === icon}
                aria-label={i}
                onClick={() => select(i)}
              >
                <SpaceIcon space={{ id: 0, name: '', icon: i, color }} />
              </button>
            ))}
          </div>
          <div className="avatar-row">
            {colors.map((c) => (
              <button
                type="button"
                key={c}
                className={'icon ' + c}
                aria-label={c}
                aria-pressed={c === color}
                onClick={() => pick(c)}
              >
                <span className="swatch" />
              </button>
            ))}
          </div>
        </>
      )}
      <Footer name={'Save ' + item.type} saving={saving} error={error} />
    </form>
  )
}
function Import({ kind }: { kind: 'tasks' | 'agents' }) {
  const { state, refresh, show, notify } = useApp()
  const [error, set] = useState('')
  const [saving, wait] = useState(false)
  const sample =
    kind === 'tasks'
      ? [{ title: 'Plan the week', spaceId: state.spaces[0].id, scenario: 'Plan', target: 'Checklist' }]
      : [{ name: 'Scout', role: 'Organize research notes.', specialty: 'Summarize', model: 'local' }]
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const file = new FormData(e.currentTarget).get('file') as File
    wait(true)
    try {
      if (file.size > 16 * 1024 * 1024) throw Error('Choose a file under 16 MB.')
      const { count } = await api<{ count: number }>('import/' + kind, JSON.parse(await file.text()))
      refresh()
      show(null)
      notify(`Imported ${number(count)} ${kind}`)
    } catch (e) {
      set((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <form className="form stack" onSubmit={submit}>
      <p>
        Import up to 10,000 {kind} as a JSON array. The whole file must pass validation before records are
        added.
      </p>
      <a
        className="text-link"
        href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(sample, null, 2))}
        download={kind + '.json'}
      >
        <Download size={15} />
        Download example
      </a>
      {kind === 'tasks' && (
        <small>Space IDs · {state.spaces.map((s) => s.name + ' ' + s.id).join(' · ')}</small>
      )}
      <label>
        JSON file
        <input type="file" name="file" required accept=".json,application/json" />
      </label>
      <Footer name="Import" saving={saving} error={error} />
    </form>
  )
}

function Delegate({ filter }: { filter: Record<string, string> }) {
  const { show, refresh, notify, state } = useApp()
  const [limit, set] = useState('10')
  const [result, plan] = useState<MatchPlan>()
  const [pending, wait] = useState(false)
  const [error, fail] = useState('')
  const value = useDebounce(limit)
  useEffect(() => {
    if (!Number.isInteger(+value) || +value < 1 || +value > 10000) return
    let stale = false
    fail('')
    api<MatchPlan>('delegate', { filter, limit: +value, mode: 'preview' })
      .then((data) => {
        if (!stale) plan(data)
      })
      .catch((e) => {
        if (!stale) fail(e.message)
      })
    return () => {
      stale = true
    }
  }, [filter, value])
  async function submit(mode: 'assign' | 'queue') {
    wait(true)
    try {
      const data = await api<MatchPlan>('delegate', { filter, limit: +value, mode, hash: result?.hash })
      notify(`${number(data.count)} tasks ${mode === 'queue' ? 'queued' : 'assigned'}`)
      refresh()
      show(null)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="stack form">
      <p>
        Match unassigned to-dos across all filtered pages, highest priority first. Active local agents share
        work by specialty, workload and remaining runs.
      </p>
      <label>
        Maximum tasks
        <input
          type="number"
          min={1}
          max={10000}
          value={limit}
          onChange={(e) => {
            set(e.target.value)
            plan(undefined)
          }}
        />
      </label>
      {result && (
        <>
          <strong>
            {number(result.count)} of {number(result.eligible)} eligible tasks matched to{' '}
            {number(result.agents)} agents
          </strong>
          {result.examples.map((m, i) => (
            <div key={i} className="line match">
              <span>
                {m.title}
                <small>{m.scenario}</small>
              </span>
              <b>{m.name}</b>
            </div>
          ))}
          {result.count > result.examples.length && (
            <small>+ {number(result.count - result.examples.length)} more matches</small>
          )}
          {result.count > 0 ? (
            <small>
              Runs will wait at {number(state.settings.reviewLimit)} running or pending reviews. Each model’s
              token limits apply.
            </small>
          ) : (
            <small>Check the filters, agent availability and local model settings.</small>
          )}
        </>
      )}
      {error && <div className="error">{error}</div>}
      <fieldset disabled={pending || !!error || !result?.count || limit !== value} className="actions">
        <button className="btn" onClick={() => submit('assign')}>
          Assign only
        </button>
        <button className="btn primary" onClick={() => submit('queue')}>
          Assign & queue
        </button>
      </fieldset>
    </div>
  )
}

function SearchAll() {
  const { go, show } = useApp()
  const [q, set] = useState('')
  const term = encodeURIComponent(useDebounce(q.trim()))
  const { data: tasks } = useData<Page<Task>>('tasks?limit=5&sort=updated&q=' + term)
  const { data: agents } = useData<Page<Agent>>(term ? 'agents?limit=5&q=' + term : null)
  return (
    <div className="form stack">
      <div className="inline search">
        <Search size={16} />
        <input
          autoFocus
          placeholder="Search tasks and agents"
          value={q}
          onChange={(e) => set(e.target.value)}
        />
      </div>
      <div className="line">
        <strong>{term ? 'Tasks' : 'Recent tasks'}</strong>
        {!!tasks?.total && (
          <button className="text-link" onClick={() => go('Tasks', { q })}>
            View all {number(tasks.total)}
          </button>
        )}
      </div>
      <div>
        {tasks?.items.map((t) => (
          <TaskRow key={t.id} task={t} />
        ))}
      </div>
      {!!agents?.total && (
        <>
          <strong>Agents</strong>
          {agents.items.map((agent) => (
            <button className="inline" key={agent.id} onClick={() => show({ type: 'agent', agent })}>
              <Avatar id={agent.avatar} name={agent.name} />
              {agent.name}
            </button>
          ))}
        </>
      )}
      {!tasks?.total && !agents?.total && <Empty>No matching results.</Empty>}
    </div>
  )
}
function Notifications() {
  const { state, go } = useApp()
  const { counts } = state
  return (
    <div className="form stack">
      {!!counts.reviews && (
        <button className="btn" onClick={() => go('Approvals')}>
          {number(counts.reviews)} pending approval{counts.reviews !== 1 ? 's' : ''}
        </button>
      )}
      {!!counts.blocked && (
        <button className="btn" onClick={() => go('Tasks', { status: 'blocked' })}>
          {number(counts.blocked)} blocked
        </button>
      )}
      {!counts.blocked && !counts.reviews && <p>You’re caught up.</p>}
      <div className="line">
        <strong>Recent activity</strong>
        <button className="text-link" onClick={() => go('Activity')}>
          View all
        </button>
      </div>
      <Timeline items={state.activity.slice(0, 5)} />
    </div>
  )
}
export function Dialogs({ overlay: o, toast }: { overlay: Overlay; toast: ReactNode }) {
  const { show } = useApp()
  let title: string, content: ReactNode
  switch (o.type) {
    case 'task':
      title = 'Task details'
      content = <Detail id={o.id} />
      break
    case 'edit':
      title = o.task ? 'Edit task' : 'New task'
      content = <TaskForm {...o} />
      break
    case 'agent':
      title = o.agent ? 'Edit agent' : 'New agent'
      content = <AgentForm agent={o.agent} />
      break
    case 'space':
      title = o.space ? 'Edit space' : 'New space'
      content = <Organize item={o} />
      break
    case 'goal':
      title = o.goal ? 'Edit goal' : 'New goal'
      content = <Organize item={o} />
      break
    case 'import':
      title = 'Import ' + o.kind
      content = <Import kind={o.kind} />
      break
    case 'delegate':
      title = 'Delegate tasks'
      content = <Delegate filter={o.filter} />
      break
    case 'search':
      title = 'Search workspace'
      content = <SearchAll />
      break
    case 'notifications':
      title = 'Notifications'
      content = <Notifications />
      break
  }
  return (
    <Modal key={o.type} title={title} close={() => show(null)} large={o.type === 'task' || o.type === 'edit'}>
      {content}
      {toast}
    </Modal>
  )
}
