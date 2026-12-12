import { useEffect, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Bot,
  ListChecks,
  Pencil,
  Plus,
  Search,
  Target,
  Upload,
} from 'lucide-react'
import {
  dayKey,
  priorities,
  providerNames,
  providers,
  shiftDay,
  states,
  type Activity,
  type Agent,
  type Page,
  type Scenario,
  type Task,
} from '../shared.ts'
import {
  Avatar,
  dateLabel,
  Empty,
  Link,
  number,
  PageNav,
  SpaceIcon,
  TaskRow,
  Timeline,
  useApp,
  useData,
  useDebounce,
  type Query,
} from './common'

const pageSize = 25
export function AgentPicker({
  scenario,
  id,
  localOnly = false,
  set,
}: {
  localOnly?: boolean
  scenario?: Scenario
  id: number | null
  set: (agent: Agent | null) => void
}) {
  const [search, change] = useState('')
  const [open, toggle] = useState(false)
  const text = useDebounce(search)
  const { data: agents } = useData<Page<Agent>>(
    open
      ? `agents?limit=10&enabled=1&q=${encodeURIComponent(text)}` +
          (scenario ? '&specialty=' + scenario : '') +
          (localOnly ? '&model=local' : '')
      : null,
  )
  const { data: current } = useData<Page<Agent>>(id ? 'agents?selected=' + id : null)
  const active = current?.items[0]
  function choose(a: Agent | null) {
    set(a)
    toggle(false)
    change('')
  }
  return (
    <div
      className="picker"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) toggle(false)
      }}
    >
      {open ? (
        <input
          placeholder="Search enabled agents"
          aria-label="Search enabled agents"
          value={search}
          onChange={(e) => change(e.target.value)}
          autoFocus
        />
      ) : (
        <button type="button" className="pick-trigger" onClick={() => toggle(true)}>
          <Avatar size={24} id={active?.avatar} name={active?.name} />
          {active ? active.name + ' · ' + providerNames[active.model] : id ? 'Loading…' : 'Myself'}
        </button>
      )}
      {open && (
        <div className="choices">
          <button type="button" onClick={() => choose(null)}>
            <Avatar size={26} />
            Myself
          </button>
          {agents?.items.map((a) => (
            <button type="button" key={a.id} onClick={() => choose(a)}>
              <Avatar id={a.avatar} size={26} name={a.name} />
              <span>
                {a.name}{' '}
                <small>
                  {a.specialty} · {providerNames[a.model]}
                </small>
              </span>
            </button>
          ))}
          {agents?.total === 0 && <Empty>No matching agents</Empty>}
        </div>
      )}
    </div>
  )
}

function TaskTable({ filter, limit = pageSize }: { filter: Query; limit?: number }) {
  const [page, change] = useState(1)
  const [bulk, select] = useState(false)
  const [selected, pick] = useState<Task[]>([])
  const [assigning, assign] = useState(false)
  const [agentId, choose] = useState<number | null>(null)
  const { action, view, show } = useApp()
  const { data, error } = useData<Page<Task>>(
    'tasks?' + new URLSearchParams({ ...filter, page: String(page), limit: String(limit) }),
  )
  useEffect(() => {
    if (data && page > 1 && !data.items.length) change(page - 1)
  }, [data, page])
  if (!data) return <Empty>{error || 'Loading tasks…'}</Empty>
  function toggle(task: Task) {
    pick(
      selected.some((t) => t.id === task.id) ? selected.filter((t) => t.id !== task.id) : [...selected, task],
    )
  }
  function clear() {
    select(false)
    pick([])
    assign(false)
  }
  async function run(type: 'complete' | 'run' | 'assign' | 'stop') {
    if (await action(type, selected, { agentId })) clear()
  }
  if (view === 'Approvals')
    return (
      <div className="stack">
        {data.items.map((task) => (
          <section className="panel section-card approval" key={task.id}>
            <div className="line">
              <h2>{task.title}</h2>
              <button className="btn primary" onClick={() => show({ type: 'task', id: task.id })}>
                Review
              </button>
            </div>
            <span className="inline">
              <Avatar size={26} id={task.avatar} name={task.agentName!} />
              {task.agentName} · {task.resultModel} · {task.target}
            </span>
            <p>{task.result}</p>
          </section>
        ))}
        {!data.total && <Empty>You’re caught up. Agent results will appear here for review.</Empty>}
        <PageNav total={data.total} page={page} onPage={change} limit={limit} />
      </div>
    )
  return (
    <section className="panel table">
      <div className="panel-head">
        {bulk ? (
          <label className="inline">
            <input
              type="checkbox"
              checked={selected.length === data.items.length}
              onChange={(e) => pick(e.target.checked ? data.items : [])}
            />{' '}
            {selected.length} selected
          </label>
        ) : (
          <h2>
            {number(data.total)} task{data.total === 1 ? '' : 's'}
          </h2>
        )}
        {!!data.total && (
          <button className="text-link" onClick={() => (bulk ? clear() : select(true))}>
            {bulk ? (
              'Cancel'
            ) : (
              <>
                <ListChecks size={16} />
                Select
              </>
            )}
          </button>
        )}
      </div>
      {bulk && (
        <div className="bulk toolbar">
          {assigning ? (
            <>
              <AgentPicker
                localOnly={selected.some((t) => t.deviceId)}
                id={agentId}
                set={(a) => choose(a?.id || null)}
              />
              <button className="btn" onClick={() => run('assign')}>
                Confirm assignment
              </button>
            </>
          ) : (
            <>
              <button className="btn" disabled={!selected.length} onClick={() => assign(true)}>
                Assign
              </button>
              <button className="btn" disabled={!selected.length} onClick={() => run('run')}>
                Run agents
              </button>
              <button className="btn" disabled={!selected.length} onClick={() => run('stop')}>
                Stop
              </button>
              <button className="btn" disabled={!selected.length} onClick={() => run('complete')}>
                Complete
              </button>
            </>
          )}
        </div>
      )}
      <div className="rows">
        {data.items.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            selection={selected.some((t) => t.id === task.id)}
            toggle={bulk ? () => toggle(task) : undefined}
          />
        ))}
      </div>
      {!data.total && <Empty>No tasks match this view.</Empty>}
      <PageNav
        total={data.total}
        page={page}
        limit={limit}
        onPage={(next) => {
          change(next)
          clear()
        }}
      />
    </section>
  )
}
function FilterSearch({
  value,
  set,
  placeholder,
}: {
  value: string
  set: (v: string) => void
  placeholder: string
}) {
  return (
    <div className="inline search">
      <Search size={16} />
      <input
        placeholder={placeholder}
        aria-label={placeholder}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </div>
  )
}
export function Tasks() {
  const { query, view, state, show, go } = useApp()
  const approvals = view === 'Approvals'
  const [filter, set] = useState<Query>(approvals ? { status: 'review', sort: 'updated' } : { ...query })
  const [text, search] = useState(query.q || '')
  const q = useDebounce(text)
  const space = state.spaces.find((s) => s.id === Number(query.space))
  const setField = (key: string, value: string) => {
    const next = { ...filter, [key]: value }
    if (!value) delete next[key]
    set(next)
  }
  const params = { ...filter, q }
  return (
    <div className="stack">
      <div className="page-head">
        {approvals ? (
          <h1>Pending approvals</h1>
        ) : space ? (
          <h1>
            <SpaceIcon space={space} size={24} />
            {space.name}
            <button className="icon" aria-label="Edit space" onClick={() => show({ type: 'space', space })}>
              <Pencil />
            </button>
          </h1>
        ) : (
          <h1>
            {filter.day
              ? dateLabel(filter.day)
              : filter.overdue
                ? 'Overdue'
                : filter.agent
                  ? 'Assigned tasks'
                  : 'All tasks'}
          </h1>
        )}
        {!approvals && (
          <div className="inline">
            <button className="btn" onClick={() => show({ type: 'import', kind: 'tasks' })}>
              <Upload size={16} />
              Import
            </button>
            <button
              className="btn primary"
              onClick={() => show({ type: 'delegate', filter: { ...params, q: text } })}
            >
              <Bot size={16} />
              Delegate
            </button>
          </div>
        )}
      </div>
      <div className="toolbar">
        <FilterSearch value={text} set={search} placeholder="Search tasks" />
        {!approvals && (
          <select
            aria-label="Status"
            value={filter.status || ''}
            onChange={(e) => setField('status', e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="open">Open</option>
            {Object.entries(states).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        )}
        {state.devices.length > 0 && (
          <select
            aria-label="Run on"
            value={filter.device || ''}
            onChange={(e) => setField('device', e.target.value)}
          >
            <option value="">All destinations</option>
            <option value="0">Workspace server</option>
            {state.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}
        {!space && (
          <select
            value={filter.space || ''}
            aria-label="Space"
            onChange={(e) => setField('space', e.target.value)}
          >
            <option value="">All spaces</option>
            {state.spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Priority"
          value={filter.priority || ''}
          onChange={(e) => setField('priority', e.target.value)}
        >
          <option value="">All priorities</option>
          {priorities.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        {!approvals && (
          <>
            <select
              aria-label="Goal"
              value={filter.goal || ''}
              onChange={(e) => setField('goal', e.target.value)}
            >
              <option value="">All goals</option>
              {state.goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Sort"
              value={filter.sort || 'due'}
              onChange={(e) => setField('sort', e.target.value)}
            >
              <option value="due">Due date</option>
              <option value="priority">Priority first</option>
              <option value="updated">Recently updated</option>
            </select>
            <button
              className={'btn' + (filter.overdue ? ' active' : '')}
              onClick={() => setField('overdue', filter.overdue ? '' : dayKey())}
            >
              Overdue
            </button>
            {(Object.keys(filter).length > 0 || text) && (
              <button
                className="text-link"
                onClick={() => {
                  set({})
                  search('')
                  go('Tasks')
                }}
              >
                Clear
              </button>
            )}
          </>
        )}
      </div>
      <TaskTable key={JSON.stringify(params)} filter={params} />
    </div>
  )
}

export function Agents() {
  const { state, query, show, go } = useApp()
  const [text, search] = useState('')
  const [model, setModel] = useState('')
  const [enabled, setEnabled] = useState(query.enabled || '')
  const [page, change] = useState(1)
  const q = useDebounce(text)
  const params = new URLSearchParams({ page: String(page), limit: '24', q })
  if (model) params.set('model', model)
  if (enabled) params.set('enabled', enabled)
  const { data, error } = useData<Page<Agent>>('agents?' + params)
  return (
    <div className="stack">
      <div className="page-head">
        <h1>
          Agents <span className="count">{number(state.counts.agents)}</span>
        </h1>
        <div className="inline">
          <button className="btn" onClick={() => show({ type: 'import', kind: 'agents' })}>
            <Upload size={16} />
            Import
          </button>
          <button className="btn primary" onClick={() => show({ type: 'agent' })}>
            <Plus size={16} />
            New agent
          </button>
        </div>
      </div>
      <div className="toolbar">
        <FilterSearch
          value={text}
          set={(v) => {
            search(v)
            change(1)
          }}
          placeholder="Search agents"
        />
        <select
          aria-label="Provider"
          value={model}
          onChange={(e) => {
            setModel(e.target.value)
            change(1)
          }}
        >
          <option value="">All providers</option>
          {providers.map((p) => (
            <option key={p} value={p}>
              {providerNames[p]}
            </option>
          ))}
        </select>
        <select
          aria-label="Availability"
          value={enabled}
          onChange={(e) => {
            setEnabled(e.target.value)
            change(1)
          }}
        >
          <option value="">All agents</option>
          <option value="1">Active</option>
          <option value="0">Paused</option>
        </select>
      </div>
      <div className="cards">
        {data?.items.map((agent) => (
          <article key={agent.id} className="panel section-card agent">
            <div className="inline">
              <Avatar id={agent.avatar} size={42} name={agent.name} />
              <div className="grow">
                <h2>{agent.name}</h2>
                <small>
                  {agent.specialty} · {state.settings.models[agent.model].name}
                </small>
              </div>
              <button
                className="icon"
                onClick={() => show({ type: 'agent', agent })}
                aria-label={'Edit ' + agent.name}
              >
                <Pencil />
              </button>
            </div>
            <p>{agent.role}</p>
            <div className="line">
              <span className={'badge ' + (agent.enabled ? (agent.busy ? 'progress' : 'done') : 'todo')}>
                <i />
                {agent.enabled ? (agent.busy ? 'Running' : 'Active') : 'Paused'}
              </span>
              <small>
                {number(agent.runs)} / {number(agent.dailyLimit)} runs today
              </small>
            </div>
            <div className="line">
              <Link onClick={() => go('Tasks', { agent: String(agent.id), status: 'open' })}>
                {number(agent.assignments)} open tasks
              </Link>
              <button disabled={!agent.enabled} className="btn" onClick={() => show({ type: 'edit', agent })}>
                Assign task
              </button>
            </div>
          </article>
        ))}
      </div>
      {!data?.items.length && <Empty>{error || (!data ? 'Loading agents…' : 'No matching agents.')}</Empty>}
      {data && <PageNav total={data.total} page={page} limit={24} onPage={change} />}
    </div>
  )
}

export function Goals() {
  const { state, show, go } = useApp()
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Goals</h1>
        <button className="btn primary" onClick={() => show({ type: 'goal' })}>
          <Plus size={16} />
          New goal
        </button>
      </div>
      {state.goals.map((goal) => (
        <section className="panel section-card" key={goal.id}>
          <div className="line">
            <h2>
              <Target size={19} />
              {goal.name}
            </h2>
            <button aria-label="Edit goal" className="icon" onClick={() => show({ type: 'goal', goal })}>
              <Pencil />
            </button>
          </div>
          <p>{goal.target}</p>
          <progress value={goal.completed} max={goal.total || 1} />
          <div className="line">
            <small>
              {number(goal.completed)} of {number(goal.total)} tasks completed
            </small>
            <Link onClick={() => go('Tasks', { goal: String(goal.id) })}>View tasks</Link>
          </div>
        </section>
      ))}
      {!state.goals.length && <Empty>Create a goal to track progress across related tasks.</Empty>}
    </div>
  )
}

export function Calendar() {
  const { state, show } = useApp()
  const [day, select] = useState(state.day)
  const month = day.slice(0, 7)
  const start = month + '-01'
  const first = new Date(start + 'T12:00')
  const offset = (first.getDay() + 6) % 7
  const dates = Array.from({ length: 42 }, (_, i) => shiftDay(start, i - offset))
  const { data } = useData<{ day: string; total: number; done: number }[]>('calendar?month=' + month)
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</h1>
        <div className="inline">
          <button className="icon" aria-label="Previous month" onClick={() => select(shiftDay(start, -1))}>
            <ChevronLeft />
          </button>
          <button className="btn" onClick={() => select(dayKey())}>
            Today
          </button>
          <button
            className="icon"
            aria-label="Next month"
            onClick={() => select(shiftDay(start, 32).slice(0, 7) + '-01')}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="calendar panel">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <strong key={d}>{d}</strong>
        ))}
        {dates.map((d) => {
          const stats = data?.find((r) => r.day === d)
          return (
            <button
              key={d}
              onClick={() => select(d)}
              className={d === day ? 'chosen' : !d.startsWith(month) ? 'dim' : ''}
            >
              {Number(d.slice(-2))}
              {stats && (
                <small>
                  {stats.total === stats.done ? 'Done' : number(stats.total - stats.done) + ' open'}
                </small>
              )}
            </button>
          )
        })}
      </div>
      <div className="line">
        <h2>{dateLabel(day)}</h2>
        <button className="btn" onClick={() => show({ type: 'edit', day })}>
          Add task
        </button>
      </div>
      <TaskTable filter={{ day }} key={day} />
    </div>
  )
}

export function HistoryPage() {
  const [page, change] = useState(1)
  const { data, error } = useData<Page<Activity>>('activity?page=' + page)
  return (
    <section className="panel section-card">
      <h1>Activity</h1>
      {data ? (
        <>
          <Timeline items={data.items} />
          <PageNav total={data.total} page={page} onPage={change} limit={pageSize} />
        </>
      ) : (
        <Empty>{error || 'Loading…'}</Empty>
      )}
    </section>
  )
}
