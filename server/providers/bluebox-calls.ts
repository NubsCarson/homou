import { eq } from 'drizzle-orm'
import { writeSaid, type BlueboxCall, type Dialed, type Said } from '../../shared/calls.ts'
import type { Call } from '../../shared/types.ts'
import { calls, db, seesAll } from '../db/index.ts'
import { changed, currentActor, openTabs, runAs } from '../lib/bus.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { getSetting, removeSetting, setQuietly } from '../lib/settings.ts'
import { every } from '../lib/ticker.ts'
import { saveCall } from '../services/messages.ts'
import { blueboxOn, blueboxSettings, blueboxStatus, consoleOf, inTheWay, lookIn, tellBluebox, type Snapshot } from './bluebox.ts'
import { logCall } from './twilio-calls.ts'
import { isTeammate } from './twilio-sync.ts'

type Open = Pick<Dialed, 'phone' | 'contactId' | 'practice'> & { by: string | null; at: number; unlisted?: boolean; before?: string[]; as?: string; live?: number; call?: Pick<Call, 'id' | 'contactId'> }
const OPEN = 'bluebox_calls', SID = /^call-[a-z\d-]{4,64}$/, DAY = 86_400_000, LOOK = 3_000
const NOT_YET = ['CallPrepared', 'CallArming', 'CallArmed'], VOICE = /^[\w.-]+$/
const open = () => getSetting<Record<string, Open>>(OPEN) ?? {}
function keep(sid: string, call: Open | null) {
  const { [sid]: _, ...rest } = open()
  setQuietly(OPEN, { ...rest, ...(call && { [sid]: call }) })
  changed('calls')
}

export async function prepareInBluebox({ phone, contactId, practice }: Dialed): Promise<Dialed['approve']> {
  const s = blueboxSettings(), { call, policy } = await tellBluebox('prepareCall', { destination: phone, mode: s.mode, ...(s.voice && { voiceId: s.voice }) })
  const known = open(), sid = call.calls.findLast(c => c.destination === phone && c.status === 'CallPrepared' && !known[c.callId])?.callId
  if (!sid || !SID.test(sid)) throw new AppError('Bluebox took the call, but did not say which one it is. Look for it there.', { status: 502, code: 'bluebox' })
  const before = practice ? undefined : call.calls.filter(c => c.destination === phone).map(c => c.callId)
  keep(sid, { phone, contactId, practice, by: currentActor().by, at: Date.now(), unlisted: !contactId && isTeammate(phone), before })
  const start = s.mode === 'Rehearsal' ? null : `pnpm bluebox call live --mode ${s.mode} --to ${phone}${s.voice && VOICE.test(s.voice) ? ` --voice ${s.voice}` : ''}`
  return { sid, url: consoleOf(s), note: inTheWay(policy, s.mode, phone), start }
}

export function callInBluebox(sid: string): BlueboxCall {
  const o = open()[sid], call = db.select().from(calls).where(eq(calls.providerSid, sid)).get()
  return {
    state: o ? (o.live ? 'live' : 'waiting') : call ? 'over' : 'gone', since: o?.live ?? null,
    call: call ? { id: call.id, status: call.status, startedAt: call.startedAt, durationSec: call.durationSec, contactId: seesAll([call.contactId]) ? call.contactId : null } : null,
  }
}
export async function takeBackFromBluebox(sid: string) {
  const o = open()[sid]
  if (!o || o.by !== currentActor().by) throw notFound('Call')
  const all = (await lookIn()).call.calls, there = all.find(c => c.callId === (o.as ?? realOne(o, all) ?? sid))
  if (there?.status === 'CallLive') throw new AppError('This call is going on already. Hang up in Bluebox.', { status: 409, code: 'over' })
  if (there && !NOT_YET.includes(there.status)) return
  if (there) await tellBluebox('killCall', { callId: sid })
  keep(sid, null)
}

const asCaller = <T>(o: Open, fn: () => T) => runAs({ actor: 'me', depth: 0, by: o.by, eyes: null, looks: false }, fn)
const logged = (sid: string, o: Open) => o.call ?? asCaller(o, () => { const { id, contactId } = logCall({ phone: o.phone, contactId: o.contactId, direction: 'out', sid, line: null, answered: true, practice: o.practice }); return { id, contactId } })
function giveUp(sid: string, o: Open) {
  if (o.call) asCaller(o, () => saveCall({ ...o.call!, direction: 'out', status: 'completed' }))
  keep(sid, null)
}

/** A real call is started at the Mac itself and gets a number of its own there. It is the first one to that phone that was not there when this one was made ready. */
function realOne(o: Open, all: Snapshot['call']['calls']) {
  const taken = new Set(Object.values(open()).flatMap(other => other.as ?? []))
  return o.before && all.find(c => c.destination === o.phone && !NOT_YET.includes(c.status) && !o.before!.includes(c.callId) && !taken.has(c.callId))?.callId
}
async function follow(sid: string, was: Open, { call, metadata }: Snapshot, justLooked: boolean) {
  const as = was.as ?? realOne(was, call.calls), o = as ? { ...was, as } : was, there = call.calls.find(c => c.callId === (as ?? sid)), now = Date.now()
  if (!there || NOT_YET.includes(there.status)) return
  // The one that was only made ready would wait there for ever.
  if (as && !was.as && call.calls.some(c => c.callId === sid && NOT_YET.includes(c.status))) await tellBluebox('killCall', { callId: sid }).catch(() => undefined)
  const over = there.status !== 'CallLive', failed = there.status === 'CallFailed', turns = (metadata.transcripts[there.callId] ?? []).map(t => ({ ...t, at: Date.parse(t.timestamp) || now }))
  if (!over) return o.live || keep(sid, { ...o, live: now, ...(!o.unlisted && { call: logged(sid, o) }) })
  const began = Math.min(o.live ?? now, turns[0]?.at ?? now), nobodyWasCalled = !o.live && !there.turnCount && !failed && there.status !== 'CallCompleted'
  if (o.unlisted || nobodyWasCalled) return keep(sid, null)
  const said = turns.filter(t => t.speaker !== 'TurnSystem' && t.text.trim()).map((t): Said => ({ at: Math.max(0, Math.round((t.at - began) / 1000)), who: t.speaker === 'TurnAgent' ? 'us' : 'them', text: t.text }))
  const status = failed ? 'failed' : said.length && !said.some(t => t.who === 'them') ? 'no_answer' : 'completed', ended = Math.max(justLooked ? now : began, turns.at(-1)?.at ?? began)
  const row = logged(sid, o)
  asCaller(o, () => saveCall({
    ...row, direction: 'out', status, startedAt: began, durationSec: status === 'completed' ? Math.round((ended - began) / 1000) : 0,
    ...(said.length && { transcript: writeSaid(said) }),
  }))
  keep(sid, null)
}

let looked = 0
export async function lookAfterBluebox() {
  const all = Object.entries(open())
  if (!all.length || !blueboxOn()) return
  const found = await lookIn().catch(() => null), justLooked = Date.now() - looked < 5 * LOOK
  if (found) looked = Date.now()
  for (const [sid, o] of all) {
    if (found) await follow(sid, o, found, justLooked).catch(err => console.error('[calls in Bluebox]', err))
    if (open()[sid] && Date.now() - o.at > DAY) giveUp(sid, o)
  }
}
export function disconnectBluebox() {
  for (const [sid, o] of Object.entries(open())) giveUp(sid, o)
  removeSetting(OPEN)
  removeSetting('bluebox')
}

export function startBluebox() {
  if (process.env.CRM_HOST) return
  every(LOOK, 'calls in Bluebox', lookAfterBluebox, { everywhere: true })
  every(30_000, 'Bluebox', () => (blueboxOn() && openTabs() ? blueboxStatus() : undefined), { everywhere: true })
}
