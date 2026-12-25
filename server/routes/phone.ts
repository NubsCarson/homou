import { Hono } from 'hono'
import { z } from 'zod'
import { notConnected } from '../lib/errors.ts'
import { body } from '../lib/http.ts'
import { readyState, voiceToken } from '../providers/twilio-api.ts'
import { logCall, prepareCall, recentCalls, recordingOf, updateCall, whoIsCalling, whyBlocked } from '../providers/twilio-calls.ts'
import { buyNumber, countries, giveBack, searchNumbers } from '../providers/twilio-numbers.ts'
import { connect, disconnect, leaveNumber, lineOf, ownedNumbers, phoneStatus, pickNumber, repairNumber, saveLine, saveOptions } from '../providers/twilio-setup.ts'
import { syncNow } from '../providers/twilio-sync.ts'
import { THEN, type Then } from '../../shared/calls.ts'
import { addCalls, checkCalls, holdLine, listCalls } from '../services/call-list.ts'
import { addResult, listResults, saveResults } from '../services/call-results.ts'
import { usualNumber, usesOf } from '../services/phone-numbers.ts'
import { lookNow, numberBought } from '../services/registration.ts'

export const phoneRoutes = new Hono()
const short = z.string().max(200)
const firstSync = () => { void syncNow().catch(err => console.error('[phone]', err.message)) }
// Twilio keeps at most 450 bytes per setting.
const greeting = z.string().trim().refine(v => Buffer.byteLength(v) <= 450, 'Keep it under 450 characters')

phoneRoutes.get('/status', async c => c.json(await phoneStatus()))
phoneRoutes.post('/connect', async c => { const b = await body(c, z.object({ accountSid: short, authToken: short })); await connect(b.accountSid, b.authToken); if (readyState()) firstSync(); return c.json(await phoneStatus()) })

// ---- Getting numbers ----
phoneRoutes.get('/countries', async c => c.json(await countries()))
phoneRoutes.get('/available', async c => { const q = c.req.query(); return c.json(await searchNumbers({ country: q.country || undefined, kind: z.enum(['local', 'mobile', 'national', 'toll_free']).catch('local').parse(q.kind), areaCode: q.areaCode, place: q.place, contains: q.contains })) })
phoneRoutes.get('/owned', async c => c.json(await ownedNumbers()))
phoneRoutes.post('/buy', async c => { const b = await body(c, z.object({ phoneNumber: short, monthly: z.object({ amount: z.number(), currency: z.string().length(3) })})); await buyNumber(b.phoneNumber, b.monthly); await numberBought(b.phoneNumber).catch(err => console.error('[registration]', err.message)); firstSync(); return c.json(await phoneStatus()) })
phoneRoutes.post('/use', async c => { const b = await body(c, z.object({ sid: short, takeOver: z.boolean().default(false) })); await pickNumber(b.sid, b.takeOver); firstSync(); return c.json(await phoneStatus()) })

// ---- The numbers you have ----
const line = z.object({ label: z.string().trim().max(40).nullable(), greeting: greeting.nullable(), toVoicemail: z.boolean(), isDefault: z.literal(true) }).partial()
phoneRoutes.patch('/lines/:sid', async c => { await saveLine(c.req.param('sid'), await body(c, line)); return c.json(await phoneStatus()) })
phoneRoutes.post('/lines/:sid/repair', async c => { await repairNumber(c.req.param('sid')); return c.json(await phoneStatus()) })
phoneRoutes.get('/lines/:sid/uses', c => { const { sid, number } = lineOf(c.req.param('sid')); return c.json(usesOf(sid, number)) })
phoneRoutes.post('/lines/:sid/leave', async c => { await leaveNumber(c.req.param('sid')); return c.json(await phoneStatus()) })
phoneRoutes.post('/lines/:sid/give-back', async c => { await giveBack(c.req.param('sid'), (await body(c, z.object({ number: short }))).number); return c.json(await phoneStatus()) })

phoneRoutes.post('/disconnect', async c => { await disconnect((await body(c, z.object({ force: z.boolean().default(false) }))).force); return c.json(await phoneStatus()) })
phoneRoutes.patch('/settings', async c => {
  await saveOptions(await body(c, z.object({ record: z.boolean(), voicemailGreeting: greeting.refine(v => v, 'Write a short greeting'), ringSeconds: z.number().int().min(5).max(60) }).partial()))
  return c.json(await phoneStatus())
})
phoneRoutes.get('/token', c => {
  const s = readyState()
  if (!s) throw notConnected('phone')
  return c.json({ token: voiceToken(s), identity: s.identity })
})
phoneRoutes.post('/sync', async c => { await syncNow(); await lookNow().catch(err => console.error('[registration]', err.message)); return c.json({ ok: true }) })
phoneRoutes.get('/recordings/:callId', c => c.redirect(`/api/files/${recordingOf(c.req.param('callId'))}/content`))

// ---- Texts and calls ----
phoneRoutes.get('/from', c => c.json(usualNumber(c.req.query('contactId') || null, c.req.query('for') === 'call' ? 'voice' : 'sms')))
phoneRoutes.post('/dial', async c => c.json(prepareCall(await body(c, z.object({ phone: short, contactId: short.nullish(), from: short.optional(), taskId: short.optional(), again: z.boolean().optional(), tab: short.optional() })))))
/** Which window is on a call, so that no other one starts a second. */
phoneRoutes.post('/line', async c => { const b = await body(c, z.object({ tab: short, on: z.boolean() })); holdLine(b.tab, b.on); return c.json({ ok: true }) })
phoneRoutes.get('/blocked', async c => c.json({ why: await whyBlocked() }))
phoneRoutes.get('/caller', c => c.json(whoIsCalling(c.req.query('phone') ?? '')))
phoneRoutes.get('/calls', c => c.json(recentCalls({ contactId: c.req.query('contactId') || undefined, since: Number(c.req.query('since')) || undefined })))
const notes = z.string().max(20_000), at = z.number().int().min(0).optional()
phoneRoutes.post('/calls', async c => c.json(logCall(await body(c, z.object({ phone: short, contactId: short.nullish(), direction: z.enum(['in', 'out']), sid: z.string().regex(/^CA[0-9a-zA-Z]{32}$/).optional(), line: short.optional(), answered: z.boolean().optional(), outcome: short.optional(), notes: notes.optional(), practice: z.boolean().optional(), taskId: short.optional(), at })))))
phoneRoutes.patch('/calls/:id', async c => c.json(updateCall(c.req.param('id'), await body(c, z.object({ outcome: short.nullish(), taskId: short.optional(), at, notes: notes.optional(), onContact: z.boolean().optional() })))))

// ---- How calls went, and going through a list of them ----
const name = z.string().trim().min(1, 'Give it a name').max(40), then = z.enum(Object.keys(THEN) as [Then, ...Then[]])
phoneRoutes.get('/results', c => c.json(listResults()))
phoneRoutes.post('/results', async c => { const b = await body(c, z.object({ name, then })); return c.json(addResult(b.name, b.then)) })
phoneRoutes.patch('/results', async c => c.json(saveResults((await body(c, z.object({ results: z.array(z.object({ id: short, name, then, off: z.boolean().optional() })).min(1).max(60) }))).results)))
const ids = z.object({ ids: z.array(short).min(1).max(100_000) })
phoneRoutes.get('/list', c => c.json(listCalls(undefined, undefined, c.req.query('tab'))))
phoneRoutes.post('/list/check', async c => { const b = await body(c, ids.extend({ agreed: z.boolean().optional() })); return c.json(checkCalls(b.ids, b.agreed)) })
phoneRoutes.post('/list', async c => c.json(await addCalls((await body(c, ids)).ids)))
