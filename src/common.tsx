import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  BookOpen,
  BriefcaseBusiness,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock3,
  Code2,
  Heart,
  House,
  LoaderCircle,
  Plane,
  Star,
  Wallet,
  X,
} from 'lucide-react'
import {
  dayKey,
  states,
  type Action,
  type Activity,
  type Agent,
  type Goal,
  type Space,
  type State,
  type Summary,
  type Task,
} from '../shared.ts'

export type View =
  | 'Overview'
  | 'Tasks'
  | 'Agents'
  | 'Goals'
  | 'Approvals'
  | 'Calendar'
  | 'Usage & limits'
  | 'Settings'
  | 'Activity'
export type Query = Record<string, string>
export type Overlay =
  | { type: 'task'; id: number }
  | { type: 'edit'; task?: Task; day?: string; agent?: Agent }
  | { type: 'agent'; agent?: Agent }
  | { type: 'space'; space?: Space }
  | { type: 'goal'; goal?: Goal }
  | { type: 'import'; kind: 'agents' | 'tasks' }
  | { type: 'delegate'; filter: Query }
  | { type: 'search' | 'notifications' }
export type AppContext = {
  state: Summary
  view: View
  query: Query
  rev: number
  refresh: () => void
  go: (view: View, query?: Query) => void
  show: (overlay: Overlay | null) => void
  notify: (text: string) => void
  action: (action: Action | 'assign', tasks: Task[], options?: object) => Promise<boolean>
}
export const Context = createContext<AppContext>(null!)
export const useApp = () => useContext(Context)

export async function api<T>(
  path: string,
  data?: unknown,
  method = data === undefined ? 'GET' : 'POST',
): Promise<T> {
  const headers: Record<string, string> = {}
  if (data !== undefined) headers['Content-Type'] = 'application/json'
  const token = sessionStorage.getItem('workspaceToken')
  if (token) headers.Authorization = 'Bearer ' + token
  const response = await fetch('/api/' + path, { method, headers, body: JSON.stringify(data) })
  if (response.status === 401) throw new Error('Unauthorized')
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'Request failed.')
  return body
}
export function useData<T>(url: string | null) {
  const { rev } = useApp()
  const [result, set] = useState<{ url: string; data?: T; error?: string }>()
  useEffect(() => {
    if (!url) return
    let stale = false
    api<T>(url)
      .then((data) => {
        if (!stale) set({ url, data })
      })
      .catch((error) => {
        if (!stale) set({ url, error: error.message })
      })
    return () => {
      stale = true
    }
  }, [url, rev])
  return result?.url === url ? result : { data: undefined, error: undefined }
}
export function useDebounce(text: string) {
  const [value, set] = useState(text)
  useEffect(() => {
    const id = setTimeout(() => set(text), 180)
    return () => clearTimeout(id)
  }, [text])
  return value
}
export const number = (n: number) => n.toLocaleString('en-US')
export const dateLabel = (day: string) =>
  new Date(day + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
export const timeLabel = (due: string) =>
  new Date(due).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
export function Avatar({ id, size = 32, name }: { id?: number | null; size?: number; name?: string }) {
  const { state } = useApp()
  const title = name || state.settings.owner
  return (
    <span className={'avatar av' + (id ?? 'user')} style={{ width: size, height: size }} title={title}>
      <img src={'/' + (id ?? 'alex') + '.png'} alt={title} />
    </span>
  )
}
export function SpaceIcon({ space, size = 17 }: { space: Space; size?: number }) {
  const Icon = {
    Briefcase: BriefcaseBusiness,
    House,
    Heart,
    Wallet,
    Book: BookOpen,
    Plane,
    Star,
    Code: Code2,
  }[space.icon]
  return <Icon className={'ink ' + space.color} size={size} aria-hidden />
}
export function Badge({ status }: { status: State }) {
  return (
    <span className={'badge ' + status}>
      {status === 'running' ? <LoaderCircle className="spin" size={13} /> : <i />}
      {states[status]}
    </span>
  )
}
export function Link({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button className="text-link" onClick={onClick}>
      {children}
      <ArrowRight size={15} />
    </button>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>
}
export function PageNav({
  total,
  page,
  limit,
  onPage,
}: {
  total: number
  page: number
  limit: number
  onPage: (page: number) => void
}) {
  const pages = Math.ceil(total / limit)
  if (pages < 2 && page === 1) return null
  return (
    <div className="pager">
      <span>
        {number((page - 1) * limit + 1)}–{number(Math.min(page * limit, total))} of {number(total)}
      </span>
      <button
        className="icon"
        aria-label="Previous page"
        disabled={page === 1}
        onClick={() => onPage(page - 1)}
      >
        <ChevronLeft />
      </button>
      <button
        className="icon"
        aria-label="Next page"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        <ChevronRight />
      </button>
    </div>
  )
}
export function TaskRow({
  task,
  selection,
  toggle,
}: {
  task: Task
  selection?: boolean
  toggle?: () => void
}) {
  const { state, show, action } = useApp()
  const space = state.spaces.find((s) => s.id === task.spaceId)!
  const done = task.status === 'done'
  const busy = ['review', 'running', 'queued'].includes(task.status)
  const open = () => show({ type: 'task', id: task.id })
  return (
    <div className={'task-row' + (done ? ' finished' : '') + (selection ? ' selected' : '')}>
      {toggle ? (
        <input type="checkbox" aria-label={'Select ' + task.title} checked={selection} onChange={toggle} />
      ) : (
        <button
          type="button"
          className="checkmark"
          onClick={() => (busy ? open() : action(done ? 'reopen' : 'complete', [task]))}
          aria-label={(busy ? 'Inspect ' : done ? 'Reopen ' : 'Complete ') + task.title}
        >
          <Circle size={20} />
          <Check className="tick" size={12} />
        </button>
      )}
      <button className="row-content" onClick={open}>
        <span className="row-primary">
          <strong>{task.title}</strong>
          <span className="metadata">
            <SpaceIcon space={space} size={13} />
            {space.name}
            {task.deviceName && (
              <>
                {' '}
                <b>·</b> {task.deviceName}
              </>
            )}
            {task.due && (
              <>
                <b>·</b>
                <Clock3 size={12} />
                {task.due.slice(0, 10) !== dayKey() ? dateLabel(task.due.slice(0, 10)) + ' · ' : ''}
                {timeLabel(task.due)}
              </>
            )}
          </span>
        </span>
        <Badge status={task.status} />
        <Avatar id={task.avatar} name={task.agentName ?? undefined} size={30} />
      </button>
    </div>
  )
}
export function timeAgo(timestamp: number) {
  const mins = Math.max(0, Math.floor((Date.now() - timestamp) / 60000))
  if (mins === 0) return 'Just now'
  if (mins < 60) return mins + 'm ago'
  if (mins < 1440) return Math.floor(mins / 60) + 'h ago'
  return Math.floor(mins / 1440) + 'd ago'
}
export function Timeline({ items, detail = false }: { items: Activity[]; detail?: boolean }) {
  const { state, show } = useApp()
  return (
    <div className="timeline">
      {items.map((item) => (
        <button
          className="event"
          key={item.id}
          disabled={!item.taskId || detail}
          onClick={() => show({ type: 'task', id: item.taskId! })}
        >
          <Avatar id={item.avatar} name={item.agentName ?? undefined} size={36} />
          <span>
            <span className="line">
              <strong>{item.agentName || state.settings.owner}</strong>
              <time title={new Date(item.at).toLocaleString()}>{timeAgo(item.at)}</time>
            </span>
            <span className="event-text">{item.message}</span>
          </span>
        </button>
      ))}
      {!items.length && <Empty>Activity will appear here as you work.</Empty>}
    </div>
  )
}

export function Modal({
  title,
  close,
  children,
  large = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  large?: boolean
}) {
  useEffect(() => {
    const prior = document.activeElement as HTMLElement
    const dialog = document.querySelector('dialog')!
    dialog.showModal()
    return () => {
      dialog.close()
      prior?.focus()
    }
  }, [])
  return (
    <dialog
      aria-label={title}
      className={large ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="modal-shell">
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
