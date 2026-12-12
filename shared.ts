export const scenarios = ['Plan', 'Write', 'Summarize', 'Analyze', 'Brainstorm'] as const
export const targets = ['Checklist', 'Brief', 'Email draft', 'Schedule', 'Decision memo'] as const
export const priorities = ['High', 'Medium', 'Low'] as const
export const repeats = ['Never', 'Daily', 'Weekly', 'Monthly'] as const
export const spaceIcons = ['Briefcase', 'House', 'Heart', 'Wallet', 'Book', 'Plane', 'Star', 'Code'] as const
export const colors = ['blue', 'purple', 'rose', 'green', 'amber', 'cyan', 'indigo', 'orange'] as const
export const providers = ['local', 'ollama', 'openai', 'anthropic'] as const
export const providerNames = {
  local: 'Local Qwen',
  ollama: 'Ollama',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
}
export const states = {
  todo: 'To do',
  progress: 'In progress',
  queued: 'Queued',
  running: 'Running',
  blocked: 'Blocked',
  review: 'In review',
  done: 'Completed',
}
export type State = keyof typeof states
export type Scenario = (typeof scenarios)[number]
export type Provider = (typeof providers)[number]
export type Color = (typeof colors)[number]
export type Space = { id: number; name: string; color: Color; icon: (typeof spaceIcons)[number] }
export type Goal = { id: number; name: string; target: string; total: number; completed: number }
export type AgentInput = {
  name: string
  role: string
  model: Provider
  specialty: Scenario | 'General'
  dailyLimit: number
  avatar: number
  enabled: number
}
export type Agent = AgentInput & { id: number; assignments: number; runs: number; busy: number }
export type Device = {
  id: number
  name: string
  kind: 'phone' | 'desktop'
  lastSeen: number
  installed: number
}
export type TaskInput = {
  deviceId: number | null
  title: string
  notes: string
  priority: (typeof priorities)[number]
  spaceId: number
  goalId: number | null
  due: string
  repeat: (typeof repeats)[number]
  agentId: number | null
  scenario: Scenario
  target: (typeof targets)[number]
  cloud: number
}
export type Task = TaskInput & {
  id: number
  status: State
  result: string
  reason: string
  version: number
  deviceName: string | null
  agentName: string | null
  avatar: number | null
  model: Provider | null
  sample: number
  created: number
  updated: number
  completed: number | null
  resultModel: string
}
export type Model = {
  name: string
  rpm: number
  tpm: number
  daily: number
  parallel: number
  context: number
}
export type Settings = {
  owner: string
  daily: number
  parallel: number
  reviewLimit: number
  paused: boolean
  scenarios: Record<Scenario, number>
  models: Record<Provider, Model>
  localTargets: TaskInput['target'][]
}
export const defaults: Settings = {
  owner: 'Alex Morgan',
  daily: 100000,
  parallel: 3,
  reviewLimit: 20,
  paused: false,
  localTargets: [],
  scenarios: { Plan: 512, Write: 768, Summarize: 384, Analyze: 768, Brainstorm: 448 },
  models: {
    local: { name: 'Qwen3 0.6B', rpm: 12, tpm: 24000, daily: 80000, parallel: 1, context: 8192 },
    ollama: { name: 'llama3.2', rpm: 10, tpm: 24000, daily: 80000, parallel: 1, context: 8192 },
    openai: { name: 'gpt-4.1-mini', rpm: 10, tpm: 20000, daily: 25000, parallel: 2, context: 16000 },
    anthropic: { name: 'claude-haiku-4-5', rpm: 10, tpm: 20000, daily: 25000, parallel: 2, context: 16000 },
  },
}
export type Activity = {
  id: number
  taskId: number | null
  agentId: number | null
  agentName: string | null
  avatar: number | null
  message: string
  at: number
}
export type Usage = { model: Provider; runs: number; used: number; reserved: number; failures: number }
export type Summary = {
  devices: Device[]
  settings: Settings
  ready: Record<Provider, boolean>
  spaces: Space[]
  goals: Goal[]
  counts: {
    open: number
    active: number
    reviews: number
    done: number
    due: number
    blocked: number
    queued: number
    running: number
    samples: number
    agents: number
  }
  trends: { open: number[]; active: number[]; reviews: number[]; done: number[] }
  today: Task[]
  activity: Activity[]
  usage: Usage[]
  day: string
}
export type MatchPlan = {
  count: number
  eligible: number
  agents: number
  hash: string
  examples: { title: string; name: string; scenario: Scenario }[]
}
export type Page<T> = { items: T[]; total: number }
export type Action = 'run' | 'stop' | 'start' | 'complete' | 'reopen' | 'approve' | 'revise' | 'delete'
export const isRemote = (model: Provider) => model === 'openai' || model === 'anthropic'

export function dayKey(date = new Date()) {
  const local = new Date(date.valueOf() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 10)
}

export function shiftDay(day: string, delta: number) {
  const date = new Date(day + 'T12:00')
  date.setDate(date.getDate() + delta)
  return dayKey(date)
}
