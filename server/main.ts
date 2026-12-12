import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import express from 'express'
import { dataDir } from './local.ts'
import { Store } from './store.ts'
import { Queue } from './queue.ts'
import { api } from './api.ts'

const dev = process.argv.includes('--dev')
const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '127.0.0.1'
const secret = process.env.OIKONOMIA_TOKEN
const isLocal = ['127.0.0.1', 'localhost', '::1'].includes(host)
if (!isLocal && (dev || !secret || secret.length < 24)) {
  throw Error('For remote access use the production build and set OIKONOMIA_TOKEN to at least 24 characters.')
}

mkdirSync(dataDir, { recursive: true, mode: 0o700 })
// Hold an OS-backed SQLite lock for the lifetime of the scheduler. A second
// server using this folder must never recover the first one's running jobs.
const lease = new DatabaseSync(resolve(dataDir, 'scheduler.lock'))
try {
  lease.exec('BEGIN EXCLUSIVE')
} catch {
  throw Error('A server already owns this Oikonomia data directory.')
}
process.on('exit', () => lease.close())
const store = new Store(resolve(dataDir, 'workspace.sqlite'), process.env.OIKONOMIA_EMPTY !== '1')
const queue = new Queue(store)
const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  if (!secret && !['localhost', '127.0.0.1', '[::1]'].includes(req.hostname)) return res.sendStatus(403)
  if (
    req.headers.origin &&
    !['http://' + req.headers.host, 'https://' + req.headers.host].includes(req.headers.origin)
  )
    return res.sendStatus(403)
  next()
})
app.use(
  '/api',
  (req, res, next) => {
    if (secret) {
      const expected = Buffer.from('Bearer ' + secret)
      const supplied = Buffer.from(req.headers.authorization || '')
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
        return res.status(401).json({ error: 'Sign in to your workspace.' })
    }
    next()
  },
  api(store, queue),
)

if (dev) {
  const { createServer } = await import('vite')
  const server = await createServer({
    server: {
      middlewareMode: true,
      fs: {
        deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.data/**', '**/*.sqlite*', '**/*.gguf'],
      },
    },
  })
  app.use(server.middlewares)
} else {
  app.use(express.static('dist'))
}

app.listen(port, host, () => {
  queue.recover()
  setInterval(() => queue.pump(), 2000).unref()
  console.log(`Oikonomia is listening on ${host} port ${port}`)
})
