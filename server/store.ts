import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import {
  defaults,
  type Activity,
  type Device,
  type Goal,
  type Settings,
  type Space,
  type Task,
  type Usage,
} from '../shared.ts'
import { seed } from './seed.ts'

export class Problem extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

export const taskSelect = `SELECT t.*, a.name agentName, a.avatar, a.model, d.name deviceName FROM tasks t
  LEFT JOIN agents a ON t.agentId=a.id LEFT JOIN devices d ON t.deviceId=d.id`
export const activitySelect = `SELECT e.*, a.name agentName, a.avatar FROM activity e
  LEFT JOIN agents a ON a.id=e.agentId`
export const priorityOrder = `CASE t.priority WHEN 'High' THEN 0 WHEN 'Medium' THEN 1 ELSE 2 END`
export const dueOrder = `t.due='', t.due`

export class Store {
  db: DatabaseSync
  constructor(path = ':memory:', examples = false) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS spaces (id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, icon TEXT, color TEXT);
      CREATE TABLE IF NOT EXISTS goals (id INTEGER PRIMARY KEY, name TEXT, target TEXT);
      CREATE TABLE IF NOT EXISTS agents (id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, role TEXT,
        specialty TEXT, model TEXT, avatar INTEGER, enabled INTEGER, dailyLimit INTEGER);
      CREATE TABLE IF NOT EXISTS devices (
        id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, kind TEXT NOT NULL,
        digest TEXT UNIQUE NOT NULL, lastSeen INTEGER NOT NULL, installed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, notes TEXT DEFAULT '', priority TEXT,
        spaceId INTEGER REFERENCES spaces, agentId INTEGER REFERENCES agents, goalId INTEGER REFERENCES goals,
        scenario TEXT, target TEXT, cloud INTEGER DEFAULT 0, due TEXT DEFAULT '', repeat TEXT DEFAULT 'Never',
        status TEXT DEFAULT 'todo', result TEXT DEFAULT '', resultModel TEXT DEFAULT '', reason TEXT DEFAULT '',
        version INTEGER DEFAULT 1, attempts INTEGER DEFAULT 0, retryAt INTEGER DEFAULT 0,
        created INTEGER, updated INTEGER, completed INTEGER, readyAt INTEGER, sample INTEGER DEFAULT 0,
        previous INTEGER UNIQUE REFERENCES tasks ON DELETE SET NULL);
      CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, taskId INTEGER REFERENCES tasks ON DELETE SET NULL,
        agentId INTEGER REFERENCES agents, message TEXT, at INTEGER, sample INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY, taskId INTEGER REFERENCES tasks ON DELETE SET NULL, agentId INTEGER REFERENCES agents,
        model TEXT, reserved INTEGER, used INTEGER DEFAULT 0, started INTEGER, state TEXT, retryAt INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS by_status ON tasks(status, retryAt);
      CREATE INDEX IF NOT EXISTS by_due ON tasks(due);
      CREATE INDEX IF NOT EXISTS by_agent ON tasks(agentId, status);
      CREATE INDEX IF NOT EXISTS by_space ON tasks(spaceId);
      CREATE INDEX IF NOT EXISTS by_goal ON tasks(goalId);
      CREATE INDEX IF NOT EXISTS by_started ON runs(started);
      CREATE INDEX IF NOT EXISTS by_run_state ON runs(state);
      CREATE INDEX IF NOT EXISTS by_agent_time ON runs(agentId, started);
      CREATE INDEX IF NOT EXISTS by_activity ON activity(at);
      CREATE INDEX IF NOT EXISTS by_task_event ON activity(taskId);
      CREATE INDEX IF NOT EXISTS by_task_run ON runs(taskId);`)
    this.transaction(() => {
      // Preserve existing workspaces. A null destination belongs to this server.
      if (!this.one("SELECT 1 FROM pragma_table_info('tasks') WHERE name='deviceId'"))
        this.db.exec('ALTER TABLE tasks ADD COLUMN deviceId INTEGER REFERENCES devices')
      this.db.exec('CREATE INDEX IF NOT EXISTS by_device ON tasks(deviceId,status,retryAt)')
      if (!this.one('SELECT id FROM preferences')) {
        this.run('INSERT INTO preferences VALUES(1,?)', JSON.stringify(defaults))
        seed(this, examples)
      }
    })
  }

  one<T>(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).get(...params) as T | undefined
  }
  all<T>(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).all(...params) as T[]
  }
  run(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).run(...params)
  }
  insert(table: string, record: Record<string, SQLInputValue>) {
    const keys = Object.keys(record)
    return Number(
      this.run(
        `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
        ...Object.values(record),
      ).lastInsertRowid,
    )
  }
  update(table: string, id: number, record: Record<string, SQLInputValue>) {
    const fields = Object.keys(record).map((k) => k + '=?')
    const { changes } = this.run(
      `UPDATE ${table} SET ${fields.join(',')} WHERE id=?`,
      ...Object.values(record),
      id,
    )
    if (!changes) throw new Problem('Item no longer exists.', 404)
  }
  transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  settings(): Settings {
    return { ...defaults, ...JSON.parse(this.one<{ data: string }>('SELECT data FROM preferences')!.data) }
  }
  task(id: number) {
    const row = this.one<Task & { attempts: number }>(taskSelect + ' WHERE t.id=?', id)
    if (!row) throw new Problem('Task no longer exists.', 404)
    return row
  }
  log(taskId: number | null, agentId: number | null, message: string, at = Date.now(), sample = 0) {
    this.insert('activity', { taskId, agentId, message, at, sample })
  }
  summary(day: string) {
    const midnight = new Date(day + 'T00:00').valueOf()
    const counts = this.one<{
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
    }>(
      `SELECT count(*) FILTER(WHERE status!='done') open, count(*) FILTER(WHERE status='review') reviews,
      count(*) FILTER(WHERE status='done') done, count(*) FILTER(WHERE status='blocked') blocked,
      count(*) FILTER(WHERE status='queued') queued, count(*) FILTER(WHERE status='running') running,
      count(*) FILTER(WHERE sample=1) samples,
      count(*) FILTER(WHERE status!='done' AND due BETWEEN ? AND ?) due,
      (SELECT count(*) FROM agents WHERE enabled=1) active, (SELECT count(*) FROM agents) agents
      FROM tasks`,
      day,
      day + 'T23:59',
    )!
    const today = this.all<Task>(
      taskSelect +
        ` WHERE t.due BETWEEN ? AND ? AND t.status!='done'
      ORDER BY t.due, ${priorityOrder}, t.id LIMIT 8`,
      day,
      day + 'T23:59',
    )
    const usage = this.all<Usage>(
      `SELECT model, count(*) runs, sum(used) used,
      sum(CASE WHEN state='running' THEN reserved ELSE 0 END) reserved,
      count(*) FILTER(WHERE state IN ('failed','interrupted')) failures FROM runs
      WHERE started>=? OR state='running' GROUP BY model`,
      Math.floor(Date.now() / 86400000) * 86400000,
    )
    const goals = this
      .all<Goal>(`SELECT g.*,count(t.id) total,count(t.id) FILTER(WHERE t.status='done') completed
      FROM goals g LEFT JOIN tasks t ON g.id=t.goalId GROUP BY g.id ORDER BY g.id DESC`)
    const trends = {
      open: [] as number[],
      active: [] as number[],
      reviews: [] as number[],
      done: [] as number[],
    }
    const stats = this.db
      .prepare(`SELECT count(*) FILTER(WHERE created<? AND (completed IS NULL OR completed>=?)) open,
      count(*) FILTER(WHERE readyAt<? AND (completed IS NULL OR completed>=?)) reviews,
      count(*) FILTER(WHERE completed>=? AND completed<?) done,
      (SELECT count(DISTINCT agentId) FROM activity WHERE at>=? AND at<?) active FROM tasks`)
    for (let i = 13; i >= 0; i--) {
      const start = midnight - i * 86400000
      const end = start + 86400000
      const item = stats.get(end, end, end, end, start, end, start, end) as Record<string, number>
      for (const key of Object.keys(trends) as (keyof typeof trends)[]) trends[key].push(item[key])
    }
    return {
      day,
      counts,
      today,
      trends,
      goals,
      usage,
      settings: this.settings(),
      devices: this.all<Device>('SELECT id,name,kind,lastSeen,installed FROM devices ORDER BY name'),
      spaces: this.all<Space>('SELECT * FROM spaces ORDER BY id'),
      activity: this.all<Activity>(
        activitySelect + ' WHERE e.agentId IS NOT NULL ORDER BY at DESC, e.id DESC LIMIT 7',
      ),
    }
  }
}
