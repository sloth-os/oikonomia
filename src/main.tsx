import '@fontsource-variable/inter'
import './style.css'
import './responsive.css'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Bell,
  Bot,
  CalendarDays,
  ChartNoAxesColumn,
  ChevronDown,
  CircleAlert,
  Command,
  Inbox,
  LayoutGrid,
  ListTodo,
  Menu,
  PanelLeft,
  Plus,
  Search,
  Settings2,
  Target,
  X,
} from 'lucide-react'
import { dayKey, type Summary } from '../shared.ts'
import {
  api,
  Avatar,
  Context,
  number,
  SpaceIcon,
  useApp,
  type AppContext,
  type Overlay,
  type Query,
  type View,
} from './common'
import { Overview } from './Overview'
import { Agents, Calendar, Goals, HistoryPage, Tasks } from './Lists'
import { Preferences, Usage } from './Settings'
import { Dialogs } from './Dialogs'

const pages = {
  Overview,
  Tasks,
  Approvals: Tasks,
  Goals,
  Agents,
  Calendar,
  'Usage & limits': Usage,
  Settings: Preferences,
  Activity: HistoryPage,
}
const navigation = [
  ['Overview', LayoutGrid],
  ['Tasks', ListTodo],
  ['Agents', Bot],
  ['Approvals', Inbox],
  ['Goals', Target],
  ['Calendar', CalendarDays],
  ['Usage & limits', ChartNoAxesColumn],
] as const
function route() {
  const [raw, search] = location.hash.slice(1).split('?')
  const page = Object.keys(pages).find((key) => encodeURIComponent(key) === raw) as View | undefined
  return { view: page || 'Overview', query: Object.fromEntries(new URLSearchParams(search)) }
}
function Sidebar({ close }: { close: () => void }) {
  const { state, view, query, go, show } = useApp()
  const { settings, counts } = state
  const [open, setOpen] = useState(true)
  const activity = state.usage.reduce((s, r) => s + r.used + r.reserved, 0)
  return (
    <aside>
      <div className="brand">
        <img src="/mark.png" alt="" />
        Oikonomia
        <button aria-label="Close menu" className="icon mobile" onClick={close}>
          <X />
        </button>
      </div>
      <div className="nav-scroll">
        <nav>
          {navigation.map(([title, Icon]) => (
            <button
              key={title}
              className={view === title && !query.space ? 'current' : ''}
              onClick={() => go(title)}
            >
              <Icon />
              {title}
              {title === 'Approvals' && counts.reviews > 0 && (
                <span className="bubble">{number(counts.reviews)}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="space-head">
          <button aria-expanded={open} onClick={() => setOpen(!open)}>
            Spaces <ChevronDown size={14} style={{ transform: open ? '' : 'rotate(-90deg)' }} />
          </button>
          <button className="icon" aria-label="Add space" onClick={() => show({ type: 'space' })}>
            <Plus />
          </button>
        </div>
        {open && (
          <nav className="spaces">
            {state.spaces.map((s) => (
              <button
                className={query.space === String(s.id) ? 'current' : ''}
                key={s.id}
                onClick={() => go('Tasks', { space: String(s.id) })}
              >
                <SpaceIcon space={s} />
                <span>{s.name}</span>
              </button>
            ))}
          </nav>
        )}
      </div>
      <div className="sidebar-footer">
        <button className="token-box" onClick={() => go('Usage & limits')}>
          <span>
            Daily token usage <b>{Math.round((activity / settings.daily) * 100)}%</b>
          </span>
          <progress value={activity} max={settings.daily} />
          <small>
            {number(activity)} / {number(settings.daily)} tokens
          </small>
        </button>
        <nav>
          <button className={view === 'Settings' ? 'current' : ''} onClick={() => go('Settings')}>
            <Settings2 />
            Settings
          </button>
        </nav>
        <button className="profile" onClick={() => go('Settings')}>
          <Avatar size={34} />
          <span>
            <strong>{settings.owner}</strong>
            <small>{counts.samples ? 'Demo workspace' : 'Personal workspace'}</small>
          </span>
          <ChevronDown size={16} />
        </button>
      </div>
    </aside>
  )
}

function App() {
  const [current, setCurrent] = useState(route)
  const { view, query } = current
  const [state, set] = useState<Summary>()
  const [rev, revise] = useState(0)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [overlay, show] = useState<Overlay | null>(null)
  const [collapsed, collapse] = useState(false)
  const [menu, setMenu] = useState(false)
  const timer = useRef<number>(0)
  const notify = useCallback((text: string) => {
    setMessage(text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(''), 3800)
  }, [])
  const refresh = useCallback(() => revise((r) => r + 1), [])
  const go = (view: View, params: Query = {}) => {
    const search = new URLSearchParams(params).toString()
    location.hash = encodeURIComponent(view) + (search ? '?' + search : '')
    setMenu(false)
    show(null)
  }
  useEffect(() => {
    function listen() {
      show(null)
      setCurrent(route())
      window.scrollTo({ top: 0 })
    }
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!document.querySelector('dialog')) show({ type: 'search' })
      }
      if (e.key === 'Escape') setMenu(false)
    }
    window.addEventListener('hashchange', listen)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('hashchange', listen)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  useEffect(() => {
    let stale = false
    let tick: number
    api<Summary>('state?day=' + dayKey())
      .then((s) => {
        if (stale) return
        set(s)
        setError('')
        tick = window.setTimeout(refresh, s.counts.running || s.counts.queued ? 1800 : 30000)
      })
      .catch((e) => {
        if (!stale) setError(e.message)
      })
    return () => {
      stale = true
      window.clearTimeout(tick)
    }
  }, [rev, refresh])
  if (error === 'Unauthorized') {
    function auth(e: FormEvent<HTMLFormElement>) {
      e.preventDefault()
      sessionStorage.setItem('workspaceToken', String(new FormData(e.currentTarget).get('token')))
      refresh()
      setError('')
    }
    return (
      <form className="panel center-box stack" onSubmit={auth}>
        <h1>Oikonomia</h1>
        <label>
          Workspace token
          <input type="password" autoFocus required name="token" />
        </label>
        <button className="btn primary">Sign in</button>
      </form>
    )
  }
  if (!state)
    return (
      <div className="center-box">
        {error ? (
          <button className="btn" onClick={refresh}>
            Retry connection
          </button>
        ) : (
          'Opening workspace…'
        )}
      </div>
    )
  const action: AppContext['action'] = async (action, tasks, options = {}) => {
    try {
      await api('actions', { action, tasks: tasks.map(({ id, version }) => ({ id, version })), ...options })
      refresh()
      notify(
        {
          delete: 'Task deleted',
          assign: 'Assignment updated',
          complete: 'Completed',
          approve: 'Result approved',
          run: 'Added to queue',
          stop: 'Stopped',
          start: 'In progress',
          reopen: 'Task reopened',
          revise: 'Returned to your task list',
        }[action],
      )
      return true
    } catch (e) {
      notify((e as Error).message)
      refresh()
      return false
    }
  }
  const Page = pages[view]
  const title = state.spaces.find((s) => s.id === Number(query.space))?.name || view
  const unread = state.counts.reviews + state.counts.blocked
  const toast =
    message || error ? (
      <button className="toast" role="status" onClick={() => (error ? refresh() : setMessage(''))}>
        {error ? 'Connection lost · Retry' : message}
      </button>
    ) : null
  return (
    <Context.Provider value={{ state, rev, view, query, go, show, action, refresh, notify }}>
      <div className={'layout' + (collapsed ? ' collapsed' : '') + (menu ? ' menu' : '')}>
        <Sidebar close={() => setMenu(false)} />
        {menu && <div className="scrim" onClick={() => setMenu(false)} />}
        <main>
          <header>
            <button className="icon desktop" aria-label="Toggle sidebar" onClick={() => collapse(!collapsed)}>
              <PanelLeft />
            </button>
            <button className="icon mobile" aria-label="Open menu" onClick={() => setMenu(true)}>
              <Menu />
            </button>
            <span className="separator" />
            <b className="page-title">{title}</b>
            <button
              className="search-trigger"
              onClick={() => show({ type: 'search' })}
              aria-label="Search workspace"
            >
              <Search size={17} />
              <span>Search…</span>
              <kbd>
                <Command size={12} /> K
              </kbd>
            </button>
            <button
              className="icon bell"
              aria-label={`Notifications, ${unread} pending`}
              onClick={() => show({ type: 'notifications' })}
            >
              <Bell />
              {unread > 0 && <i />}
            </button>
            <button className="btn primary new" onClick={() => show({ type: 'edit', day: query.day })}>
              <Plus size={17} />
              New task
            </button>
          </header>
          <div className="content">
            {state.settings.paused && view !== 'Usage & limits' && (
              <button className="attention" onClick={() => go('Usage & limits')}>
                <CircleAlert size={16} />
                New runs paused · Manage limits
              </button>
            )}
            {state.counts.blocked > 0 && view === 'Overview' && (
              <button className="attention" onClick={() => go('Tasks', { status: 'blocked' })}>
                <CircleAlert size={16} />
                {state.counts.blocked} blocked · Review tasks
              </button>
            )}
            <Page key={location.hash} />
          </div>
        </main>
        {overlay ? <Dialogs overlay={overlay} toast={toast} /> : toast}
      </div>
    </Context.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
