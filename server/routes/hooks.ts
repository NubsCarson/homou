import { createHmac, timingSafeEqual } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { changed } from '../lib/bus.ts'
import { doorOf, hasValidAuth } from '../lib/door.ts'
import { AppError } from '../lib/errors.ts'
import { getSetting } from '../lib/settings.ts'
import { logActivity } from '../services/activity.ts'
import { findContact } from '../services/contacts.ts'
import { alone } from '../services/members.ts'

export type InboundHookConfig = {
  secret?: string
  enabled?: boolean
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a, 'utf8'), y = Buffer.from(b, 'utf8')
  return x.length === y.length && timingSafeEqual(x, y)
}

function authorized(c: Context, rawBody: string, cfg: InboundHookConfig | undefined): boolean {
  if (cfg?.secret) {
    const headerSecret = c.req.header('x-hook-secret')
    if (headerSecret && safeEqual(headerSecret, cfg.secret)) return true
    const sig = c.req.header('x-hub-signature-256')
    if (sig?.startsWith('sha256=')) {
      const expected = `sha256=${createHmac('sha256', cfg.secret).update(rawBody, 'utf8').digest('hex')}`
      if (safeEqual(sig, expected)) return true
    }
    return false
  }
  return (doorOf(c) === 'home' && alone()) || hasValidAuth(c)
}

export const hookRoutes = new Hono()

hookRoutes.post('/:id', async c => {
  const id = c.req.param('id')
  if (!/^[\w.-]{1,80}$/.test(id)) throw new AppError('Invalid hook id', { status: 400 })
  const hooks = getSetting<Record<string, InboundHookConfig>>('inbound_hooks') ?? {}
  const cfg = hooks[id]
  if (cfg?.enabled === false) throw new AppError('This hook is turned off', { status: 404, code: 'not_found' })
  const rawBody = await c.req.text()
  if (!authorized(c, rawBody, cfg)) throw new AppError('Hook request was not authorized', { status: 401, code: 'unauthorized' })
  let payload: unknown = {}
  if (rawBody.trim()) {
    try { payload = JSON.parse(rawBody) } catch { payload = { raw: rawBody } }
  }
  const obj = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
  const contactId = typeof obj.contactId === 'string' && findContact(obj.contactId) ? obj.contactId : null
  if (contactId) {
    logActivity({ type: 'webhook_received', title: `Webhook received: ${id}`, contactId, meta: { hookId: id, payload: obj } })
  }
  const receivedAt = Date.now()
  changed('hooks', `hook:${id}`)
  return c.json({ ok: true, id, receivedAt, contactId, payload })
})
