import { Hono } from 'hono'
import { z } from 'zod'
import { body } from '../lib/http.ts'
import { block, listBlocked, unblock } from '../services/never-email.ts'

export const blocklistRoutes = new Hono()
blocklistRoutes.get('/', c => c.json(listBlocked()))
blocklistRoutes.post('/', async c => { block((await body(c, z.object({ values: z.array(z.string().max(320)).min(1).max(100_000) }))).values); return c.json(listBlocked()) })
blocklistRoutes.delete('/:id', c => { unblock(c.req.param('id')); return c.json(listBlocked()) })
