import fs from 'node:fs'
import path from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import { noRoom } from './db/update.ts'
import { onChanged } from './lib/bus.ts'
import { AppError } from './lib/errors.ts'
import { PORT, ROOT } from './lib/paths.ts'
import { aiRoutes } from './routes/ai.ts'
import { blocklistRoutes } from './routes/blocklist.ts'
import { cloudRoutes } from './routes/cloud.ts'
import { connectionsRoutes } from './routes/connections.ts'
import { crm } from './routes/crm.ts'
import { dashboardsRoutes } from './routes/dashboards.ts'
import { googleRoutes } from './routes/google.ts'
import { knowledgeRoutes } from './routes/knowledge.ts'
import { leadsRoutes } from './routes/leads.ts'
import { modelsRoutes, signedInAt } from './routes/models.ts'
import { mailboxesRoutes } from './routes/mailboxes.ts'
import { phoneRoutes } from './routes/phone.ts'
import { registrationRoutes } from './routes/registration.ts'
import { reportsRoutes } from './routes/reports.ts'
import { setupRoutes } from './routes/setup.ts'
import { syncRoutes } from './routes/sync.ts'
import { widgetRoutes } from './routes/widget.ts'
import { workflowsRoutes } from './routes/workflows.ts'
import { setupView } from './services/setup.ts'

const DEV_PORT = Number(process.env.CRM_WEB_PORT ?? 4748)
const HOSTS = new Set([PORT, DEV_PORT].flatMap(p => [`localhost:${p}`, `127.0.0.1:${p}`]))
const DIST = path.join(ROOT, 'dist')
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:", "font-src 'self' data:",
  "connect-src 'self' https://*.twilio.com wss://*.twilio.com", "media-src 'self' blob: https://*.twilio.com", "frame-src 'self' blob:", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ')

export const app = new Hono()

/**
 * There is no login because the server only listens on this computer. These checks stop other websites open in the
 * same browser from reaching it: the Host check blocks DNS tricks, and the rest block cross-site requests.
 */
app.use('*', async (c, next) => {
  if (!HOSTS.has(c.req.header('host') ?? '')) return c.text('Forbidden', 403)
  const isApi = c.req.path.startsWith('/api/')
  const fromGoogle = c.req.path === '/api/google/callback' && c.req.method === 'GET'
  if (isApi && !fromGoogle) {
    if (['cross-site', 'same-site'].includes(c.req.header('sec-fetch-site') ?? '')) return c.text('Forbidden', 403)
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const origin = c.req.header('origin')
      if (c.req.header('x-crm') !== '1' || (origin && !HOSTS.has(origin.replace(/^https?:\/\//, '')))) return c.text('Forbidden', 403)
    }
  }
  await next()
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Cross-Origin-Resource-Policy', 'same-origin')
  if (!c.res.headers.has('Content-Security-Policy')) c.header('Content-Security-Policy', CSP)
  if (isApi && !c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store')
})

app.onError((err, c) => {
  if (err instanceof AppError) return c.json({ error: err.message, code: err.code, data: err.data }, err.status as 400)
  console.error(err)
  if (noRoom(err)) return c.json({ error: 'The disk of this computer is full, so that was not saved. Make some room, then try again.', code: 'disk_full' }, 507)
  return c.json({ error: 'Something went wrong. The details are in the server log.', code: 'internal' }, 500)
})

const api = new Hono()
/** `since` tells one start from the next, `pid` and `inApp` one CRM on this computer from another. An older app or start file only knows a CRM whose name ends in "crm", so this one does. */
api.get('/health', c => c.json({ ok: true, app: 'homou-crm', since: Math.round(performance.timeOrigin), pid: process.pid, inApp: !!process.env.CRM_APP }))
/** Live updates: tells open tabs which kinds of data changed. */
api.get('/events', c => streamSSE(c, async stream => {
  const off = onChanged(topics => { void stream.writeSSE({ data: JSON.stringify(topics) }) })
  stream.onAbort(off)
  // After a restart a browser waits three seconds before it tries again, unless told otherwise.
  while (!stream.aborted) { await stream.writeSSE({ event: 'ping', data: '', retry: 1_000 }); await stream.sleep(25_000) }
}))
api.route('/', crm)
api.route('/google', googleRoutes)
api.route('/phone/registration', registrationRoutes)
api.route('/phone', phoneRoutes)
api.route('/workflows', workflowsRoutes)
api.route('/ai', aiRoutes)
api.route('/ai', modelsRoutes)
api.route('/reports', reportsRoutes)
api.route('/blocklist', blocklistRoutes)
api.route('/mailboxes', mailboxesRoutes)
api.route('/cloud', cloudRoutes)
api.route('/dashboards', dashboardsRoutes)
api.route('/knowledge', knowledgeRoutes)
api.route('/leads', leadsRoutes)
api.route('/setup', setupRoutes)
api.route('/widget', widgetRoutes)
api.route('/supabase', syncRoutes)
api.route('/connections', connectionsRoutes)
api.all('*', c => c.json({ error: 'Not found', code: 'not_found' }, 404))
app.route('/api', api)
app.get('/auth/callback', signedInAt)

app.use('/assets/*', async (c, next) => { await next(); if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable') })
/** A new copy starts dark, with the first picture of its opening, before the page knows anything. */
const page = (c: Context) => {
  const file = path.join(DIST, 'index.html')
  if (!fs.existsSync(file)) return c.text('Run "npm run build" first.', 503)
  c.header('Cache-Control', 'no-cache')
  const html = fs.readFileSync(file, 'utf8')
  return c.html(c.req.path === '/' && setupView().pending ? html.replace('<html ', '<html data-opening="first" ') : html)
}
app.get('/', page)
app.use('*', serveStatic({ root: path.relative(process.cwd(), DIST) || '.' }))
app.get('*', page)
