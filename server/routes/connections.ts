import { Hono } from 'hono'
import { z } from 'zod'
import { CONNECTIONS } from '../../shared/connections.ts'
import { notFound } from '../lib/errors.ts'
import { body } from '../lib/http.ts'
import { connectionCards, startTest } from '../services/connection-tests.ts'
import { needStates } from '../services/needs.ts'

/** `GET /connections` itself, for every screen that only wants to know what is connected, is in crm.ts. */
export const connectionsRoutes = new Hono()
connectionsRoutes.get('/cards', c => c.json(connectionCards()))
/** What is there of everything in shared/needs.ts. */
connectionsRoutes.get('/needs', c => c.json(needStates()))
/** Comes back at once. How it goes is in the cards, under `test`. */
connectionsRoutes.post('/:key/test', async c => {
  const key = CONNECTIONS.find(k => k === c.req.param('key'))
  if (!key) throw notFound('Connection')
  startTest(key, await body(c, z.object({ kind: z.enum(['check', 'text', 'call']).default('check'), account: z.string().max(64).optional(), phone: z.string().max(40).optional() })))
  return c.json(connectionCards())
})
