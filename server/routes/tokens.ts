import { Hono } from 'hono'
import { tokenCreateInput } from '../../shared/inputs.ts'
import { visitorOf } from '../lib/door.ts'
import { body } from '../lib/http.ts'
import { createToken, listTokens, revokeToken } from '../services/tokens.ts'

export const tokenRoutes = new Hono()

tokenRoutes.get('/', c => c.json(listTokens(visitorOf(c).person.id)))
tokenRoutes.post('/', async c => c.json(createToken(visitorOf(c).person.id, await body(c, tokenCreateInput)), 201))
tokenRoutes.delete('/:id', c => {
  revokeToken(visitorOf(c).person.id, c.req.param('id'))
  return c.json({ ok: true })
})
