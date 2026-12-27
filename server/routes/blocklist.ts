import { Hono } from 'hono'
import { z } from 'zod'
import { body } from '../lib/http.ts'
import { block, listBlocked, unblock } from '../services/never-email.ts'

export const blocklistRoutes = new Hono()
const addSchema = z.object({
  values: z.array(z.string().max(320)).max(100_000).optional(),
  digests: z.array(z.string().regex(/^[a-f0-9]{64}$/i, 'Invalid SHA-256 digest')).max(100_000).optional(),
  digest: z.string().regex(/^[a-f0-9]{64}$/i, 'Invalid SHA-256 digest').optional(),
  reason: z.enum(['unsubscribed', 'bounced', 'manual', 'competitor_conflict']).optional(),
  sticky: z.boolean().optional(),
}).refine(v => (v.values?.length ?? 0) > 0 || (v.digests?.length ?? 0) > 0 || !!v.digest, 'Provide at least one address, domain, or digest')

blocklistRoutes.get('/', c => c.json(listBlocked()))
blocklistRoutes.post('/', async c => {
  const input = await body(c, addSchema)
  const digests = [...(input.digests ?? []), ...(input.digest ? [input.digest] : [])]
  block(input.values ?? [], input.reason ?? 'manual', { sticky: input.sticky, digests })
  return c.json(listBlocked())
})
blocklistRoutes.delete('/:id', c => { unblock(c.req.param('id')); return c.json(listBlocked()) })
