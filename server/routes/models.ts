import { randomBytes } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { AI_EFFORTS, AI_SPEEDS, COMPANY, isCompany, type CompanyKey, type ModelId } from '../../shared/models.ts'
import { stopLogin } from '../ai/claude-login.ts'
import { agySigninAvailable, connect, disconnect, lookAgain, models, signInToClaude } from '../ai/client.ts'
import { choose, connectCompany, disconnectCompany, isConnected, modelChoice, modeOf, refreshCompany } from '../ai/companies.ts'
import { finishSignIn, startSignIn } from '../ai/signin.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { body } from '../lib/http.ts'
import { note } from '../services/audit.ts'

/** The AI companies and their models. shared/models.ts says what each of these takes and gives. */
export const modelsRoutes = new Hono()
const company = (c: Context): CompanyKey => { const key = c.req.param('company'); if (!isCompany(key)) throw notFound('Company'); return key }
const oneModel = modelChoice.refine(v => v.includes('/'), 'That is not a model').transform(v => v as ModelId).nullable()

modelsRoutes.get('/models', c => c.json(models()))
modelsRoutes.patch('/models', async c => { choose(await body(c, z.object({ smart: oneModel, fast: oneModel, effort: z.enum(AI_EFFORTS).nullable(), speed: z.enum(AI_SPEEDS).nullable() }).partial())); return c.json(models()) })
modelsRoutes.post('/companies/:company/connect', async c => {
  const key = company(c), input = await body(c, z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('signin') }), z.object({ mode: z.literal('key'), key: z.string().trim().min(1, 'Paste the key first').max(500) }), z.object({ mode: z.literal('local'), address: z.string().trim().max(200).optional() }),
  ]))
  if (key !== 'claude') await connectCompany(key, input)
  else if (input.mode === 'local') throw new AppError('Claude does not run on this computer', { code: 'connect_failed' })
  else await connect(input)
  note('connected', { detail: { name: COMPANY[key].name } })
  return c.json(models())
})
modelsRoutes.post('/companies/:company/signin', async c => { const key = company(c); if (key === 'claude') { await signInToClaude(); return c.json({ url: null }) } return c.json({ url: startSignIn(key) }) })
modelsRoutes.delete('/companies/claude/signin', c => { stopLogin(); return c.json(models()) })
modelsRoutes.post('/companies/:company/refresh', async c => {
  const key = company(c)
  if (key === 'claude') await lookAgain()
  else if (key === 'gemini' && !isConnected('gemini')) await agySigninAvailable(true)
  else {
    if (key === 'gemini' && modeOf('gemini') === 'signin') await agySigninAvailable(true)
    await refreshCompany(key)
  }
  return c.json(models())
})
modelsRoutes.delete('/companies/:company', c => { const key = company(c); if (key === 'claude') disconnect(); else disconnectCompany(key); note('disconnected', { detail: { name: COMPANY[key].name } }); return c.json(models()) })

/** Where a company sends the browser back to. The screen that opened it hears of it by itself, so this one only says that it is done. */
export async function signedInAt(c: Context) {
  const { title, text } = await finishSignIn(c.req.query())
  const nonce = randomBytes(16).toString('base64'), escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  c.header('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`)
  c.header('Cache-Control', 'no-store')
  return c.html(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title><style nonce="${nonce}">
:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-content:center;gap:6px;padding:24px;box-sizing:border-box;text-align:center;font:15px/1.5 ui-sans-serif,system-ui,sans-serif}h1{margin:0;font-size:17px;font-weight:600}p{margin:0;opacity:.65;max-width:24rem}
</style><body><h1>${escape(title)}</h1><p>${escape(text)}</p><script nonce="${nonce}">history.replaceState(null, '', '/auth/callback')</script></body></html>`)
}
