import { useState } from 'react'
import { Check, Cpu, Save, Smartphone, Monitor } from 'lucide-react'
import { providerNames, providers, scenarios, targets, type Provider, type Settings } from '../shared.ts'
import { api, number, useApp, timeAgo } from './common'

function Numeric({
  label,
  value,
  change,
  max = 100000000,
  min = 1,
}: {
  label: string
  value: number
  change: (n: number) => void
  max?: number
  min?: number
}) {
  return (
    <label>
      {label}
      <input
        required
        min={min}
        max={max}
        type="number"
        value={value || ''}
        onChange={(e) => change(+e.target.value)}
      />
    </label>
  )
}
function useSettings() {
  const { state, refresh, notify } = useApp()
  const [saving, save] = useState(false)
  async function update(settings: Settings) {
    save(true)
    try {
      await api('settings', settings, 'PUT')
      refresh()
      notify('Settings saved')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      save(false)
    }
  }
  return { saving, update, state, refresh, notify }
}
export function Preferences() {
  const { state, saving, refresh, update, notify } = useSettings()
  const [owner, set] = useState(state.settings.owner)
  const [clear, confirm] = useState(false)
  return (
    <div className="stack narrow">
      <h1>Settings</h1>
      <form
        className="panel section-card"
        onSubmit={(e) => {
          e.preventDefault()
          update({ ...state.settings, owner })
        }}
      >
        <h2>Personal workspace</h2>
        <label>
          Your name
          <input required value={owner} maxLength={64} onChange={(e) => set(e.target.value)} />
        </label>
        <div>
          <button className="btn primary" disabled={saving}>
            <Save size={16} />
            Save profile
          </button>
        </div>
      </form>
      <section className="panel section-card">
        <h2>Phones & desktops</h2>
        <p>
          Open the native app and connect to <strong>{location.origin}</strong> with your workspace token.
          Choose a device under Run on when creating a task.
        </p>
        {state.devices.map((d) => (
          <div key={d.id} className="inline">
            {d.kind === 'phone' ? <Smartphone size={20} /> : <Monitor size={20} />}
            <strong>{d.name}</strong>
            <small>
              {d.installed ? 'Qwen installed' : 'Manual tasks only'} · Last seen {timeAgo(d.lastSeen)}
            </small>
          </div>
        ))}
        <p>
          Assigned tasks wait for that device. Task details and results sync through this workspace. Use an
          HTTPS address when connecting from another machine.
        </p>
      </section>
      {state.counts.samples > 0 && (
        <section className="panel section-card">
          <h2>Demo workspace</h2>
          <p>
            Remove {number(state.counts.samples)} untouched example tasks and the sample activity. Your edits,
            agents, spaces and goals are kept.
          </p>
          <div className="inline">
            {clear ? (
              <>
                <button className="btn" onClick={() => confirm(false)}>
                  Cancel
                </button>
                <button
                  className="btn danger"
                  onClick={async () => {
                    try {
                      await api('clear-examples', {})
                      refresh()
                      notify('Examples removed')
                    } catch (e) {
                      notify((e as Error).message)
                    }
                  }}
                >
                  Confirm removal
                </button>
              </>
            ) : (
              <button className="btn" onClick={() => confirm(true)}>
                Remove examples
              </button>
            )}
          </div>
        </section>
      )}
      <section className="panel section-card">
        <h2>Review policy</h2>
        <p>
          Every AI result waits for your approval. Approving a draft completes the task in Oikonomia. You
          control sending messages and making changes in other apps.
        </p>
        <p>
          Tasks run on the workspace server unless assigned to a device. External AI providers require
          permission on each task. Daily allowances reset at midnight UTC.
        </p>
      </section>
      {sessionStorage.getItem('workspaceToken') && (
        <div>
          <button
            className="btn"
            onClick={() => {
              sessionStorage.removeItem('workspaceToken')
              location.reload()
            }}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}

const providerHelp = {
  local: 'Run npm run model:install on the server to install Qwen3 0.6B.',
  ollama:
    'Start Ollama on the same machine, install the selected model and set OIKONOMIA_OLLAMA=1 on the server.',
  openai: 'Set OPENAI_API_KEY on the server to use Chat Completions.',
  anthropic: 'Set ANTHROPIC_API_KEY on the server to use the Messages API.',
}

export function Usage() {
  const { state, saving, update } = useSettings()
  const [values, set] = useState(state.settings)
  const [provider, select] = useState<Provider>('local')
  const used = state.usage.reduce((n, r) => n + r.used, 0)
  const held = state.usage.reduce((n, r) => n + r.reserved, 0)
  const model = values.models[provider]
  function field(name: string, value: string | number) {
    set({ ...values, models: { ...values.models, [provider]: { ...model, [name]: value } } })
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        update({ ...values, owner: state.settings.owner })
      }}
    >
      <div className="page-head">
        <h1>Usage & limits</h1>
        <button className="btn primary" disabled={saving}>
          <Check size={16} />
          Save limits
        </button>
      </div>
      <section className="panel section-card">
        <div className="line">
          <h2>Daily token usage</h2>
          <small>Resets at 00:00 UTC</small>
        </div>
        <progress value={used + held} max={state.settings.daily} />
        <p>
          {number(used)} charged · {number(held)} reserved · {number(state.settings.daily)} daily budget
        </p>
        <div className="form-grid">
          <Numeric
            label="Workspace tokens per day"
            value={values.daily}
            change={(daily) => set({ ...values, daily })}
          />
          <Numeric
            label="Simultaneous runs"
            value={values.parallel}
            max={16}
            change={(parallel) => set({ ...values, parallel })}
          />
          <Numeric
            label="Review limit (running + pending)"
            value={values.reviewLimit}
            max={10000}
            change={(reviewLimit) => set({ ...values, reviewLimit })}
          />
          <label className="inline">
            <input
              type="checkbox"
              checked={values.paused}
              onChange={(e) => set({ ...values, paused: e.target.checked })}
            />
            Pause new runs
          </label>
        </div>
        <small>
          Runs reserve input capacity and the full output limit. Failed or cancelled requests count at the
          reserved amount when usage is unknown.
        </small>
      </section>
      <section className="panel section-card">
        <h2>
          <Cpu size={18} />
          Models
        </h2>
        <div className="toolbar">
          {providers.map((p) => (
            <button
              key={p}
              type="button"
              className={'btn' + (provider === p ? ' active' : '')}
              onClick={() => select(p)}
            >
              {providerNames[p]}
            </button>
          ))}
        </div>
        {!state.ready[provider] ? (
          <div className="notice">{providerHelp[provider]}</div>
        ) : (
          <small>Configured on server</small>
        )}
        <div className="form-grid">
          <label>
            Model name
            <input
              required
              disabled={provider === 'local'}
              value={model.name}
              onChange={(e) => field('name', e.target.value)}
            />
          </label>
          <Numeric
            label="Context window"
            min={512}
            max={provider === 'local' ? 8192 : 2000000}
            value={model.context}
            change={(n) => field('context', n)}
          />
          <Numeric label="Requests per minute" value={model.rpm} change={(n) => field('rpm', n)} />
          <Numeric label="Tokens per minute" value={model.tpm} change={(n) => field('tpm', n)} />
          <Numeric label="Tokens per day" value={model.daily} change={(n) => field('daily', n)} />
          <Numeric
            label="Simultaneous runs"
            value={model.parallel}
            max={16}
            change={(n) => field('parallel', n)}
          />
        </div>
        {state.usage
          .filter((r) => r.model === provider)
          .map((r) => (
            <p key={r.model}>
              Today · {number(r.runs)} runs · {number(r.used)} tokens · {number(r.failures)} failed attempts
            </p>
          ))}
        <small>
          Set limits to match your account. These shared caps apply to all agents using this provider.
        </small>
      </section>
      <section className="panel section-card">
        <h2>Output tokens per task</h2>
        <div className="form-grid">
          {scenarios.map((s) => (
            <Numeric
              key={s}
              label={s}
              value={values.scenarios[s]}
              max={8192}
              change={(n) => set({ ...values, scenarios: { ...values.scenarios, [s]: n } })}
            />
          ))}
        </div>
      </section>
      <section className="panel section-card">
        <h2>Local-only deliverables</h2>
        <p>
          Require local processing for selected formats, even when an individual task has cloud permission.
        </p>
        <div className="form-grid">
          {targets.map((target) => (
            <label className="inline" key={target}>
              <input
                type="checkbox"
                checked={values.localTargets.includes(target)}
                onChange={(e) =>
                  set({
                    ...values,
                    localTargets: e.target.checked
                      ? [...values.localTargets, target]
                      : values.localTargets.filter((t) => t !== target),
                  })
                }
              />
              {target}
            </label>
          ))}
        </div>
        <div>
          <button className="btn primary" disabled={saving}>
            Save limits
          </button>
        </div>
      </section>
    </form>
  )
}
