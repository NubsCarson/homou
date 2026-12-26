import { eq } from 'drizzle-orm'
import { FIRST_ID } from '../../shared/team.ts'
import type { Call } from '../../shared/types.ts'
import type { CanAnswer, HandoverView } from '../../shared/views.ts'
import { calls, db, forgotten, hiddenFrom, members, withDeleted } from '../db/index.ts'
import { asCrm, changed, isOpenFor, runAs } from '../lib/bus.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { joinMp3 } from '../lib/mp3.ts'
import { formatPhone, normalizePhone } from '../lib/phone.ts'
import { getSetting, setSetting } from '../lib/settings.ts'
import { logActivity, notify } from '../services/activity.ts'
import { isTalking, lineCalls } from '../services/call-list.ts'
import { getContact } from '../services/contacts.ts'
import { saveFile } from '../services/files.ts'
import { alone, can, eyesOf, inHours, isAway, memberOf, nameOf, team, whoseContact, type Person } from '../services/members.ts'
import { saveCall } from '../services/messages.ts'
import { ownPhoneOf, placesOf } from '../services/phone-numbers.ts'
import { noteOnContact } from '../services/tasks.ts'
import { TwilioError, account, download, identityOf, readyLines, readyState, timing, twilio, type Json, type PhoneState } from './twilio-api.ts'
import { writeDown } from './twilio-transcripts.ts'
import { messageUrl, newestVoice, voiceUrl } from './twilio-setup.ts'

/**
 * Giving a call that goes on to somebody else. Only the customer's half of it stays. It waits in a queue at Twilio with music while the two talk first, or it rings the
 * other one right away. Each time Twilio already knows what comes next: whoever had the call, and after that voicemail. So nobody is lost when this computer goes to sleep.
 */
type Handover = HandoverView & {
  callId: string
  /** The customer's half. Whoever called in has the id of the whole call. */
  leg: string
  /** The talk before it, once it rings there. */
  talk?: string
  /** Twilio did not say whether it did it. The browser knows, because then its line is dead. */
  unsure?: boolean
  /** The customer's half has ended. Only the log is not written yet. */
  over?: boolean
  /** The customer's number, and ours. */
  who: string; line: string
  at: number
}
export const DONE = ['completed', 'busy', 'failed', 'no-answer', 'canceled']
const FINISHED: Call['status'][] = ['completed', 'missed', 'voicemail', 'failed', 'busy', 'no_answer', 'canceled']
const KEY = 'phone_handovers'
const all = () => getSetting<Record<string, Handover>>(KEY) ?? {}
export const handoverOf = (sid: string) => all()[sid]
function keep(h: Handover) { setSetting(KEY, { ...all(), [h.sid]: h }); changed('handover') }
function forget(h: Handover) { const { [h.sid]: _, ...rest } = all(); setSetting(KEY, rest); changed('handover') }
/** Not the call itself: whoever gave it away may not see it any more. */
const viewOf = ({ sid, state, by, from, to, picked }: Handover): HandoverView => ({ sid, state, by, from, to, ...(picked && { picked }) })
export const handoverView = (sid: string) => { const h = handoverOf(sid); return h && !h.over ? viewOf(h) : null }

/** Whose browser or own phone this is. Undefined: none of ours. */
export function endOf(s: PhoneState, address: unknown): string | undefined {
  const mine = `client:${s.identity}`
  if (typeof address !== 'string') return undefined
  if (address === mine) return FIRST_ID
  if (address.startsWith(`${mine}_`)) return db.select({ id: members.id }).from(members).where(eq(members.short, address.slice(mine.length + 1))).get()?.id
  return address.startsWith('+') ? team().find(p => p.status !== 'left' && normalizePhone(p.phone) === address)?.id : undefined
}

/** Who could answer right now, those who can first. */
export function whoCanAnswer(me: string): CanAnswer[] {
  const how = (p: Person): CanAnswer['can'] => isAway(p) || (p.ringInHours && !inHours(p)) ? 'away' : isTalking(p.id) ? 'busy' : isOpenFor(p.id) ? 'here' : ownPhoneOf(p) ? 'phone' : 'closed'
  const order = ['here', 'phone', 'busy', 'away', 'closed']
  return team().filter(p => p.id !== me && p.status === 'active' && can(p, 'calls')).map(p => ({ id: p.id, can: how(p) })).sort((a, b) => order.indexOf(a.can) - order.indexOf(b.can))
}

const GONE = 'They hung up already'
const callAt = (s: PhoneState, sid: string): Promise<Json | null> => twilio(s, 'GET', `${account(s)}/Calls/${sid}.json`).catch(err => { if (err instanceof TwilioError && err.twilioStatus === 404) return null; throw err })
const halvesOf = async (s: PhoneState, sid: string) => (await twilio(s, 'GET', `${account(s)}/Calls.json?ParentCallSid=${sid}&PageSize=100`)).calls as Json[]
/** Gives one half of a call something else to do. The other half is on its own then. */
async function send(s: PhoneState, leg: string, what: Record<string, string>) {
  try {
    await twilio(s, 'POST', `${account(s)}/Calls/${leg}.json`, { Url: `${voiceUrl(s)}?${new URLSearchParams(what)}`, Method: 'POST', FallbackUrl: messageUrl(s), FallbackMethod: 'POST' }, 10_000)
  } catch (err) {
    // 21220: it is not going on any more.
    throw err instanceof TwilioError && (err.twilioCode === 21220 || err.twilioStatus === 404) ? new AppError(GONE, { status: 409, code: 'over' }) : err
  }
}
const about = (h: Pick<Handover, 'sid' | 'line' | 'who'>) => ({ line: h.line, call: h.sid, who: h.who })
const ringOf = (id: string) => placesOf(memberOf(id)!).join('_')

type To = { memberId?: string; phone?: string }
/** `ask`: the two talk first. Then the browser calls with what is in `connect`. */
export async function handOver(sid: string, to: To, ask: boolean, me: Person): Promise<HandoverView & { connect?: Record<string, string> }> {
  const s = newestVoice(), call = db.select().from(calls).where(eq(calls.providerSid, sid)).get(), before = handoverOf(sid)
  if (!call) throw notFound('Call')
  if (FINISHED.includes(call.status)) throw new AppError(GONE, { status: 409, code: 'over' })
  if ((call.memberId ?? FIRST_ID) !== me.id) throw new AppError(`${nameOf(call.memberId)} has this call`, { status: 409, code: 'taken' })
  if (before && before.state !== 'taken') throw new AppError('This call is on its way to somebody already', { status: 409, code: 'busy' })
  const [line, who] = call.direction === 'in' ? [call.toNumber!, call.fromNumber!] : [call.fromNumber!, call.toNumber!]
  const { place, target } = placeFor(to, ask, me, who)
  const leg = before?.leg ?? (call.direction === 'in' ? sid : (await halvesOf(s, sid)).find(h => h.status === 'in-progress')?.sid)
  if (!leg) throw new AppError(GONE, { status: 409, code: 'over' })
  const h: Handover = { sid, leg, callId: call.id, from: me.id, by: me.id, to: target, state: ask ? 'asking' : 'ringing', who, line, at: Date.now() }
  keep(h)
  try {
    await send(s, leg, ask ? { step: 'hold', kind: 'back', ring: ringOf(me.id), ...about(h) } : { kind: 'give', ring: `${place}-${ringOf(me.id)}`, ...about(h) })
  } catch (err) {
    const now = handoverOf(sid)
    if (now?.state === 'taken') return viewOf(now)
    // It counts as still theirs, and their browser asks for it back when the line went dead.
    keep({ ...h, state: 'taken', unsure: true })
    throw err
  }
  return { ...viewOf(h), ...(ask && { connect: { kind: 'ask', ring: place, ...about(h) } }) }
}
function placeFor(to: To, ask: boolean, me: Person, who: string): { place: string; target: To } {
  if (to.memberId) {
    const p = memberOf(to.memberId)
    if (!p || p.id === me.id || p.status !== 'active' || !can(p, 'calls')) throw new AppError(p ? `${p.name} cannot take calls` : 'Choose who gets the call')
    return { place: placesOf(p).join('_'), target: { memberId: p.id } }
  }
  const phone = normalizePhone(to.phone)
  if (!phone) throw new AppError(to.phone?.trim() ? `"${to.phone.trim()}" is not a full phone number` : 'Choose who gets the call')
  if (!lineCalls(phone)) throw new AppError('Your CRM line can only call US and Canada numbers')
  if (phone === who || readyLines().some(l => l.number === phone)) throw new AppError(phone === who ? 'That is the number of the one you talk to' : 'That is a number of the CRM itself')
  // Somebody who is asked first is heard picking up. Otherwise they press 1, or an answering machine would get the customer.
  return { place: `${ask ? 'n' : 'p'}${phone.slice(1)}`, target: { phone } }
}
const mine = (sid: string, me: Person) => { const h = handoverOf(sid); if (!h || h.from !== me.id) throw new AppError('This call is over', { status: 409, code: 'over' }); return h }

/** The browser says which call the talk before it is. It stays out of the log. */
export async function talkIs(sid: string, talk: string, me: Person) {
  const s = newestVoice()
  let at = await callAt(s, talk)
  // Twilio can take a moment to know a call that has just begun.
  for (let i = 0; !at && i < 3; i++) { await new Promise(r => setTimeout(r, timing.retry * 2 ** i)); at = await callAt(s, talk) }
  // Whoever is at the other end of it gets the customer, so it has to be their own.
  if (at?.from !== `client:${identityOf(s, me)}`) throw notFound('Call')
  keep({ ...mine(sid, me), talk })
  db.insert(forgotten).values({ sid: talk }).onConflictDoNothing().run()
}
/** An unknown call of theirs to this number is such a talk, when the browser was closed before it could say so. */
export const isTalk = (by: string, to: unknown) => Object.values(all()).some(h => !h.talk && h.from === by && !!h.to.phone && h.to.phone === to)
/** Whether the customer still waits. Somebody can have them without the CRM knowing yet. */
async function waits(s: PhoneState, h: Handover) {
  const { queues = [] } = await twilio(s, 'GET', `${account(s)}/Queues.json?PageSize=1000`), queue = (queues as Json[]).find(q => q.friendly_name === h.sid)
  return !!queue && Number(queue.current_size) > 0
}
const giving = new Set<string>()
/** They talked, and now whoever was asked gets the customer. Their half takes them out of the queue, so nobody has to pick up again. */
export async function giveNow(sid: string, me: Person) {
  const s = newestVoice(), h = mine(sid, me)
  if (h.state !== 'asking') throw new AppError('This call is over', { status: 409, code: 'over' })
  const [customer, halves] = await Promise.all([callAt(s, h.leg), h.talk ? halvesOf(s, h.talk) : []]), other = halves.find(x => x.status === 'in-progress')
  if (!customer || DONE.includes(customer.status)) { keep({ ...h, over: true }); throw new AppError(GONE, { status: 409, code: 'over' }) }
  if (!h.talk) throw new AppError('Twilio does not know yet that you talk with them. Try again in a moment.', { status: 409, code: 'busy' })
  if (!other) throw new AppError(`${h.to.memberId ? nameOf(h.to.memberId) : formatPhone(h.to.phone)} is not on the line any more`, { status: 409, code: 'gone' })
  giving.add(sid)
  try { await send(s, other.sid, { step: 'join', ...about(h) }) } catch (err) {
    // Asking twice would tear the two apart again when it went through the first time.
    if (!(err instanceof TwilioError && err.unsure) || await waits(s, h)) throw err
  } finally { giving.delete(sid) }
  took(h, h.to.memberId ?? null)
  return viewOf(handoverOf(sid)!)
}
/** Rings whoever had the call, and after that takes a message. */
export async function giveBack(sid: string, me?: Person) {
  const s = newestVoice(), h = me ? mine(sid, me) : handoverOf(sid)
  if (!h || h.state === 'back') return
  const name = h.to.memberId ? nameOf(h.to.memberId) : formatPhone(h.to.phone)
  if (h.state === 'taken' && !h.unsure) { if (me && h.by !== me.id) throw new AppError(`${name} has this call`, { status: 409, code: 'taken' }); return }
  if (h.state !== 'asking' && (await halvesOf(s, h.leg)).some(x => x.status === 'in-progress' && endOf(s, x.to) !== h.from)) throw new AppError(`${name} picked up. If they do not take the call, it comes back to you.`, { status: 409, code: 'taken' })
  keep({ ...h, state: 'back' })
  try { await send(s, h.leg, { kind: 'back', ring: ringOf(h.from), ...about(h) }) } catch (err) { if ((err as AppError).code !== 'over' && handoverOf(sid)?.state === 'back') keep(h); throw err }
}
const sees = (memberId: string, contactId: string) => !hiddenFrom([contactId], eyesOf(memberOf(memberId)!))
/** Somebody has the customer now. `by` null: a number that is nobody's here, so in the log it stays with whoever gave it away. */
function took(h: Handover, by: string | null) {
  keep({ ...h, state: 'taken', by: by ?? '', unsure: undefined, picked: undefined })
  const call = db.select().from(calls).where(eq(calls.id, h.callId)).get()
  if (!call || by === (call.memberId ?? FIRST_ID)) return
  asCrm(() => withDeleted(() => {
    // What was written down so far is about somebody they do not see. It stays with the contact, and they start with an empty page.
    const theirs = !!by && !!call.notes && !sees(by, call.contactId)
    if (theirs) noteOnContact(call, call.notes!)
    if (by) saveCall({ id: call.id, contactId: call.contactId, direction: call.direction, memberId: by, ...(theirs && { notes: null }) })
    if (by !== h.from) logActivity({ type: 'handover', title: `Gave the call to ${by ? nameOf(by) : formatPhone(h.to.phone)}`, contactId: call.contactId, meta: { to: by ?? h.to.phone } })
  }))
}
/** A browser picked up a call that is on its way to somebody. Undefined: it is not one of those. */
export function pickedUp(sid: string, by: string): Call | undefined {
  const h = handoverOf(sid)
  if (!h) return undefined
  // It can also ring where it came from after it counted as taken.
  if (h.state !== 'taken' || h.unsure || (by === h.from && h.by !== by)) runAs({ actor: 'me', depth: 0, by: h.from }, () => took(h, by))
  return withDeleted(() => db.select().from(calls).where(eq(calls.id, h.callId)).get())
}

// ---- Until it is over ----
const seen = new Map<string, number>()
/** A phone counts as picked up before anybody pressed 1. After this long somebody did. */
const PRESSED = 15_000
/** Brings a customer back whom nobody has any more, says who took a call on their phone, and writes down how it ended. Asks nothing while no call is handed over. */
export async function watchHandovers(now = Date.now()) {
  const s = readyState(), open = Object.values(all())
  if (!s || !open.length) return void seen.clear()
  for (const h of open) {
    if (h.state === 'taken' && now - (seen.get(h.sid) ?? 0) < 15_000) continue
    seen.set(h.sid, now)
    await look(s, h, now).catch(err => { if ((err as AppError).code !== 'over') console.error('[handing over]', (err as Error).message) })
  }
}
async function look(s: PhoneState, h: Handover, now: number) {
  const leg = await callAt(s, h.leg)
  if (!leg) return forget(h)
  if (DONE.includes(leg.status)) { if (!h.over) keep({ ...h, over: true }); return conclude(s, h, leg, now) }
  if (h.state === 'asking') {
    const over = h.talk ? DONE.includes((await callAt(s, h.talk))?.status ?? 'failed') : now - h.at > 20_000
    if (over && await waits(s, h) && !giving.has(h.sid) && handoverOf(h.sid)?.state === 'asking') await giveBack(h.sid)
  } else if (h.state !== 'taken') {
    const halves = (await halvesOf(s, h.leg)).filter(x => x.status === 'in-progress')
    for (const half of halves) {
      if (!seen.has(half.sid)) seen.set(half.sid, now)
      const by = endOf(s, half.to), fresh = handoverOf(h.sid)
      if (fresh && fresh.state !== 'taken' && now - seen.get(half.sid)! >= (String(half.to).startsWith('client:') ? 0 : PRESSED)) runAs({ actor: 'me', depth: 0, by: h.from }, () => took(fresh, by ?? null))
    }
    const after = handoverOf(h.sid), picked = halves.some(x => String(x.to).startsWith('+'))
    if (after && after.state !== 'taken' && !!after.picked !== picked) keep({ ...after, picked })
  }
}
/** The customer's half has ended, and with it the call. */
async function conclude(s: PhoneState, h: Handover, leg: Json, now: number) {
  const call = withDeleted(() => db.select().from(calls).where(eq(calls.id, h.callId)).get()), ended = Date.parse(leg.end_time ?? leg.date_updated)
  if (!call) return forget(h)
  const recordings = (await Promise.all([...new Set([h.sid, h.leg])].map(sid => twilio(s, 'GET', `${account(s)}/Recordings.json?CallSid=${sid}&PageSize=100`)))).flatMap(r => r.recordings as Json[])
  const voicemail = recordings.find(r => r.source === 'RecordVerb' && Number(r.duration) !== 0), who = { id: call.id, contactId: call.contactId, direction: call.direction }
  let row = call
  if (!FINISHED.includes(call.status)) {
    // Whoever talked with them last hung up in the same moment. A phone that somebody's answering machine picked up did not.
    const last = h.state === 'taken' ? undefined : (await halvesOf(s, h.leg)).filter(x => x.status === 'completed' && Math.abs(Date.parse(x.end_time ?? x.date_updated) - ended) <= 3_000).at(0)
    // Whoever was asked first had them on the line before, and knows that they are gone.
    const talked = h.state === 'taken' || h.state === 'asking' || !!last
    // Give a voicemail a moment to show up.
    if (!talked && !voicemail && now - ended < 20_000) return
    const by = last && endOf(s, last.to), called = call.direction === 'in'
    row = runAs({ actor: called ? 'contact' : 'me', depth: 0, by: called ? null : h.from }, () => saveCall({ ...who, ...(by && !alone() && { memberId: by }), status: !called ? 'completed' : voicemail ? 'voicemail' : talked ? 'completed' : 'missed', durationSec: Math.max(0, Number(leg.duration) || 0) }))
    if (!called && (voicemail || !talked)) {
      const contact = withDeleted(() => getContact(call.contactId)), known = sees(h.from, contact.id)
      notify(`Nobody took the call with ${known ? contact.name : whoseContact(contact.assignedId).replace(/^A/, 'a')}${voicemail ? ', and they left a message' : ''}`, { ...(known && { link: `/contacts/${contact.id}` }), to: [h.from] })
    }
  }
  if (now - ended < 20_000 || (recordings.some(r => !['completed', 'absent', 'failed'].includes(r.status)) && now - ended < 5 * 60_000)) return
  const parts = recordings.filter(r => r.status === 'completed' && r.source !== 'RecordVerb' && Number(r.duration) !== 0).sort((a, b) => Date.parse(a.start_time ?? a.date_created) - Date.parse(b.start_time ?? b.date_created))
  if (row.recordingFileId == null) {
    const load = async (r: Json) => (await download(s, `${account(s)}/Recordings/${r.sid}.mp3`)).data, talk = parts.length ? joinMp3(await Promise.all(parts.map(load))) : null, message = voicemail && await load(voicemail)
    const save = (name: string, data: Buffer) => runAs({ actor: 'sync', depth: 99 }, () => saveFile({ name: `${name} ${formatPhone(h.who)}.mp3`, mime: 'audio/mpeg', data, contactId: call.contactId, folder: 'Calls' })).id
    // A message at the end is what the call plays then. The talk before it is among the files of the contact.
    const [talkId, messageId] = [talk && save('Call', talk), message && save('Voicemail', message)], recordingFileId = messageId || talkId
    if (recordingFileId) row = saveCall({ ...who, recordingFileId })
    // The first track is whoever that part of the call began with: we did when we called them, and the customer after that.
    if (talkId && !messageId) writeDown(row, parts.map(r => ({ recording: r.sid, seconds: Number(r.duration), us: call.direction === 'in' || r.call_sid !== h.sid ? 2 : 1 })))
  }
  const { queues = [] } = await twilio(s, 'GET', `${account(s)}/Queues.json?PageSize=1000`).catch(() => ({}) as Json)
  for (const q of (queues as Json[]).filter(q => q.friendly_name === h.sid)) await twilio(s, 'DELETE', `${account(s)}/Queues/${q.sid}.json`).catch(err => console.error('[queue]', (err as Error).message))
  forget(h)
}
