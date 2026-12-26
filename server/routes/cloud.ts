import { Hono } from 'hono'
import { z } from 'zod'
import { notConnected } from '../lib/errors.ts'
import { body } from '../lib/http.ts'
import { liveCalendar } from '../providers/cloud-hooks.ts'
import { checkCloud, cloudStatus, connectCloud, disconnectCloud } from '../providers/cloud.ts'
import { note } from '../services/audit.ts'
import { handOver } from '../providers/google-auth.ts'
import { began } from './google.ts'

export const cloudRoutes = new Hono()
cloudRoutes.get('/status', c => c.json(cloudStatus()))
cloudRoutes.post('/connect', async c => { const { token, accountId } = await body(c, z.object({ token: z.string().min(1).max(2_000), accountId: z.string().max(64).optional() })); const now = await connectCloud(token, accountId); note('connected', { detail: { name: 'Cloudflare' } }); return c.json(now) })
cloudRoutes.post('/disconnect', async c => { const now = await disconnectCloud(!!(await body(c, z.object({ remove: z.boolean().optional() }))).remove); note('disconnected', { detail: { name: 'Cloudflare' } }); return c.json(now) })
cloudRoutes.post('/sync', async c => { await checkCloud(); return c.json(cloudStatus()) })
cloudRoutes.post('/calendar', async c => {
  if (!liveCalendar.signIn) throw notConnected('google')
  const url = await liveCalendar.signIn(began(c))
  return c.json({ url: c.req.query('app') === '1' ? handOver(url) : url })
})
