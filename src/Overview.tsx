import { CalendarDays, CircleCheck, ListTodo, Bot, Inbox } from 'lucide-react'
import { Empty, Link, number, TaskRow, Timeline, useApp } from './common'

function Trend({ values, label }: { values: number[]; label: string }) {
  const min = Math.min(...values)
  const range = Math.max(...values) - min
  const points = values.map((n, i) => ({
    x: (i * 108) / (values.length - 1),
    y: range ? 34 - (29 * (n - min)) / range : 24,
  }))
  const path = points
    .map(({ x, y }, i) => {
      if (i === 0) return `M${x} ${y}`
      const prev = points[i - 1]
      const mid = (x + prev.x) / 2
      return `C${mid} ${prev.y}, ${mid} ${y}, ${x} ${y}`
    })
    .join(' ')
  return (
    <svg className="trend" viewBox="0 0 110 44" preserveAspectRatio="none" role="img" aria-label={label}>
      <title>
        {label} · Last 14 days · {values.join(', ')}
      </title>
      <defs>
        <linearGradient id={label.split(' ')[0]} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".22" />
          <stop offset="100%" stopColor="currentColor" stopOpacity=".01" />
        </linearGradient>
      </defs>
      <path fill={'url(#' + label.split(' ')[0] + ')'} d={path + ' L108 44 L0 44 Z'} />
      <path fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" d={path} />
    </svg>
  )
}

export function Overview() {
  const { state, go } = useApp()
  const { counts, settings, trends } = state
  const now = new Date()
  const hour = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const today = () => go('Tasks', { day: state.day, status: 'open' })
  const cards = [
    {
      label: 'Open tasks',
      value: counts.open,
      icon: ListTodo,
      color: 'blue',
      data: trends.open,
      hint: 'Open tasks at day end',
      link: () => go('Tasks', { status: 'open' }),
    },
    {
      label: 'Active agents',
      value: counts.active,
      icon: Bot,
      color: 'purple',
      data: trends.active,
      hint: 'Distinct agents with activity each day',
      link: () => go('Agents', { enabled: '1' }),
    },
    {
      label: 'Pending approvals',
      value: counts.reviews,
      icon: Inbox,
      color: 'amber',
      data: trends.reviews,
      hint: 'Reviews outstanding at day end',
      link: () => go('Approvals'),
    },
    {
      label: 'Completed tasks',
      value: counts.done,
      icon: CircleCheck,
      color: 'green',
      data: trends.done,
      hint: 'Tasks completed each day',
      link: () => go('Tasks', { status: 'done', sort: 'updated' }),
    },
  ]
  return (
    <div className="overview">
      <section className="greeting">
        <div className="date">
          <CalendarDays size={15} />
          {now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        </div>
        <h1>
          {greeting}, {settings.owner.split(' ')[0]}
        </h1>
        <p>
          You have{' '}
          <button onClick={today}>
            {number(counts.due)} task{counts.due === 1 ? '' : 's'} due today
          </button>{' '}
          and{' '}
          <button onClick={() => go('Approvals')}>
            {number(counts.reviews)} pending approval{counts.reviews === 1 ? '' : 's'}
          </button>
          .
        </p>
      </section>
      <div className="stats">
        {cards.map(({ label, value, icon: Icon, color, data, hint, link }) => (
          <button key={label} className={'panel stat ' + color + (value >= 1000 ? ' large-number' : '')} onClick={link}>
            <span>
              <Icon size={18} />
              {label}
            </span>
            <strong>{number(value)}</strong>
            <Trend values={data} label={hint} />
          </button>
        ))}
      </div>
      <div className="dashboard">
        <section className="panel">
          <div className="panel-head">
            <h2>
              Today’s tasks <span className="count">{number(counts.due)}</span>
            </h2>
            <Link onClick={today}>View all</Link>
          </div>
          <div className="rows">
            {state.today.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </div>
          {!state.today.length && <Empty>No open tasks due today.</Empty>}
        </section>
        <section className="panel feed">
          <div className="panel-head">
            <h2>
              Agent activity <i className="live" title="Recent activity" />
            </h2>
            <Link onClick={() => go('Activity')}>View all</Link>
          </div>
          <Timeline items={state.activity} />
        </section>
      </div>
    </div>
  )
}
