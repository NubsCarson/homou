import { randomBytes } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { SignInView } from '../../shared/views.ts'
import { changed } from '../lib/bus.ts'
import { AppError, notConnected } from '../lib/errors.ts'
import { body } from '../lib/http.ts'
import { accountIds, describeProblem, finishSignIn, inAccount, signInView } from '../providers/google-auth.ts'
import { checkGoogle, googleStatus, updateGoogleSettings } from '../providers/google-sync.ts'
import { connectAccount, saveGoogleApp } from '../services/mailboxes.ts'

/** What the Google window shows at the end. The screen that opened it tells the rest, so it closes itself. */
function done(c: Context, title: string, text: string) {
  const nonce = randomBytes(16).toString('base64'), escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  c.header('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`)
  return c.html(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title><style nonce="${nonce}">
:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-content:center;gap:6px;padding:24px;box-sizing:border-box;text-align:center;font:15px/1.5 ui-sans-serif,system-ui,sans-serif}h1{margin:0;font-size:17px;font-weight:600}p{margin:0;opacity:.65;max-width:24rem}
</style><body><h1>${escape(title)}</h1><p>${escape(text)}</p><script nonce="${nonce}">setTimeout(() => close(), 700)</script></body></html>`)
}
const outcome = (c: Context, v: SignInView) => (v.state === 'connected' ? done(c, `${v.email} is connected`, 'You can close this window and go back to the CRM.') : done(c, 'This did not work yet', 'Close this window and go back to the CRM. It says what to do next.'))

export const googleRoutes = new Hono()
googleRoutes.get('/status', c => c.json(googleStatus()))
googleRoutes.post('/app', async c => c.json(await saveGoogleApp(await body(c, z.object({ pasted: z.string().max(20_000), clientId: z.string().max(5_000), clientSecret: z.string().max(5_000), personal: z.boolean() }).partial()))))
/** Opened in a window of its own. `tag` is any name, and `GET /google/open/:tag` says how that sign-in goes. */
googleRoutes.get('/open', c => {
  const { tag, account, email, calendar } = c.req.query()
  try { return c.redirect(connectAccount({ tag: String(tag), account: account || undefined, email: email || undefined, calendar: calendar === 'true' })) } catch (err) {
    if (err instanceof AppError) return done(c, 'This did not work yet', err.message)
    throw err
  }
})
googleRoutes.get('/open/:tag', c => c.json(signInView(c.req.param('tag'))))
googleRoutes.get('/callback', async c => {
  const result = await finishSignIn({ code: c.req.query('code'), state: c.req.query('state'), error: c.req.query('error') })
  return typeof result === 'string' ? c.redirect(result) : outcome(c, result)
})
googleRoutes.patch('/settings', async c => {
  updateGoogleSettings(await body(c, z.object({ signatureFromCrm: z.boolean(), inviteGuests: z.boolean() }).partial()))
  return c.json(googleStatus())
})
googleRoutes.post('/sync', async c => {
  const ids = accountIds()
  if (!ids.length) throw notConnected('google')
  const problems = (await Promise.all(ids.map(id => inAccount(id, async () => { const problem = await checkGoogle(); return problem && describeProblem(problem).message })))).filter(Boolean)
  changed('mailboxes')
  if (problems.length) throw new AppError(problems[0]!, { status: 502, code: 'google' })
  return c.json({ ok: true })
})
