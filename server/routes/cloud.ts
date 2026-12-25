import { Hono } from 'hono'
import { z } from 'zod'
import { notConnected } from '../lib/errors.ts'
import { body } from '../lib/http.ts'
import { liveCalendar } from '../providers/cloud-hooks.ts'
import { checkCloud, cloudStatus, connectCloud, disconnectCloud } from '../providers/cloud.ts'

export const cloudRoutes = new Hono()
cloudRoutes.get('/status', c => c.json(cloudStatus()))
cloudRoutes.post('/connect', async c => { const { token, accountId } = await body(c, z.object({ token: z.string().min(1).max(2_000), accountId: z.string().max(64).optional() })); return c.json(await connectCloud(token, accountId)) })
cloudRoutes.post('/disconnect', async c => c.json(await disconnectCloud(!!(await body(c, z.object({ remove: z.boolean().optional() }))).remove)))
cloudRoutes.post('/sync', async c => { await checkCloud(); return c.json(cloudStatus()) })
cloudRoutes.post('/calendar', async c => {
  if (!liveCalendar.signIn) throw notConnected('google')
  return c.json({ url: await liveCalendar.signIn() })
})
