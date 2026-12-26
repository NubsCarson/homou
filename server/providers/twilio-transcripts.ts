import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { writeSaid, type Said, type Writing } from '../../shared/calls.ts'
import type { Call } from '../../shared/types.ts'
import { calls, db, withDeleted } from '../db/index.ts'
import { changed } from '../lib/bus.ts'
import { duty } from '../lib/duty.ts'
import { AppError } from '../lib/errors.ts'
import { getSetting, removeSetting, setSetting } from '../lib/settings.ts'
import { saveCall } from '../services/messages.ts'
import { TwilioError, changeState, readyLines, readyState, twilio, type Json, type PhoneState } from './twilio-api.ts'
import { remove } from './twilio-hosting.ts'

/**
 * Writing recorded calls down, at Twilio, from the recording it has already. The two sides of a call lie on two tracks there, so it says who said what. Twilio cannot
 * tell this computer when it is done, so it is asked.
 */
const API = 'https://intelligence.twilio.com/v2', KEY = 'phone_transcripts'
const TERMS = 'https://1console.twilio.com/go?to=/account/__account__/us1/voice/settings/general-settings/privacy-security-settings', TERMS_OPEN = 95250
const MINUTE = 60_000, DAY = 24 * 60 * MINUTE
/** A call that was handed over has several recordings. `us`: which track is ours. `old`: one that failed. Twilio makes a second one only once that is gone. */
type Part = { recording: string; seconds: number; us: 1 | 2; sid?: string; old?: string; said?: Said[] }
type Job = { callId: string; at: number; parts: Part[]; failed?: string; link?: string }

const all = () => getSetting<Record<string, Job>>(KEY) ?? {}
function keep(callId: string, job: Job | null) {
  const { [callId]: _, ...rest } = all()
  // Why one failed is nothing to keep for ever.
  setSetting(KEY, { ...Object.fromEntries(Object.entries(rest).filter(([, j]) => !j.failed || Date.now() - j.at < 30 * DAY)), ...(job && { [callId]: job }) })
  changed('messages', 'calls')
}
/** Nobody is asked any more, so nothing waits. */
export const forgetWriting = () => { removeSetting(KEY); changed('messages', 'calls') }
/** For the screen, by the id of the call. */
export const writings = (): Record<string, Writing> => Object.fromEntries(Object.entries(all()).map(([id, j]) => [id, { failed: j.failed ?? null, ...(j.link && { link: j.link }) }]))

/** What does the writing at Twilio. Made when the first number wants it, which is also when Twilio says that its terms are still open. */
export async function writerFor(s: PhoneState): Promise<string> {
  if (s.writerSid) return s.writerSid
  try {
    const { sid } = await twilio(s, 'POST', `${API}/Services`, { UniqueName: `homou-${randomBytes(4).toString('hex')}`, FriendlyName: 'Homou on my computer', LanguageCode: 'en-US', AutoTranscribe: 'false' })
    changeState(now => { now.writerSid = sid })
    return sid
  } catch (err) { throw err instanceof TwilioError && err.twilioCode === TERMS_OPEN ? new AppError(err.message, { status: 409, code: 'terms', data: { link: TERMS } }) : err }
}
export async function dropWriter(s: PhoneState) {
  if (s.writerSid) await remove(s, `${API}/Services/${s.writerSid}`)
  changeState(now => { delete now.writerSid })
}

/** Once a recording is here, when its number wants that. */
export function writeDown(call: Call, parts: Pick<Part, 'recording' | 'seconds' | 'us'>[]) {
  const line = readyLines().find(l => l.number === (call.direction === 'in' ? call.toNumber : call.fromNumber))
  // Twilio leaves out what is shorter than two seconds.
  const wanted: Part[] = parts.map(p => (p.seconds < 2 ? { ...p, said: [] } : p))
  if (line?.transcripts && !call.transcript && wanted.some(p => !p.said)) keep(call.id, { callId: call.id, at: Date.now(), parts: wanted })
}
export function writeAgain(callId: string) {
  const job = all()[callId]
  if (!job?.failed) throw new AppError('There is nothing to try again here. Either it is being written down right now, or it is there already.', { status: 409 })
  keep(callId, { callId, at: Date.now(), parts: job.parts.map(({ sid, old, ...p }) => (p.said ? p : { ...p, old: sid ?? old })) })
}

async function begin(s: PhoneState, p: Part): Promise<string> {
  if (p.old) await remove(s, `${API}/Transcripts/${p.old}`)
  // The answer to an earlier try may have been lost, and there is only one per recording.
  const known = ((await twilio(s, 'GET', `${API}/Transcripts?SourceSid=${p.recording}`)).transcripts as Json[])[0]
  if (known) return known.sid
  const ask = async (writer: string) => (await twilio(s, 'POST', `${API}/Transcripts`, { ServiceSid: writer, Channel: JSON.stringify({ media_properties: { source_sid: p.recording } }) })).sid as string
  const writer = await writerFor(s)
  return ask(writer).catch(async err => {
    if (!(err instanceof TwilioError && err.twilioStatus === 404)) throw err
    // Somebody deleted it at Twilio.
    return ask(await writerFor(changeState(now => { delete now.writerSid })))
  })
}
/** Turns of about a paragraph, in the order they were said. */
async function read(s: PhoneState, p: Part): Promise<Said[]> {
  const rows: Json[] = [], turns: Said[] = []
  for (let next: string | null = `${API}/Transcripts/${p.sid}/Sentences?PageSize=100`; next;) { const page: Json = await twilio(s, 'GET', next); rows.push(...page.sentences); next = page.meta?.next_page_url ?? null }
  for (const r of rows.filter(r => r.transcript?.trim()).sort((a, b) => Number(a.start_time) - Number(b.start_time))) {
    const who = Number(r.media_channel) === p.us ? 'us' : 'them', last = turns.at(-1), text = String(r.transcript).trim()
    if (last?.who === who && last.text.length < 300) last.text += ` ${text}`
    else turns.push({ at: Number(r.start_time) || 0, who, text })
  }
  return turns
}

const FAILED = 'Twilio could not write this call down.', looked = new Map<string, number>()
/** True once all of it is there. */
async function goOn(s: PhoneState, job: Job): Promise<boolean> {
  for (const p of job.parts) {
    if (p.said) continue
    if (!p.sid) { p.sid = await begin(s, p); delete p.old; keep(job.callId, job) }
    const { status } = await twilio(s, 'GET', `${API}/Transcripts/${p.sid}`)
    if (['failed', 'canceled', 'error'].includes(status)) throw new AppError(FAILED)
    if (status === 'completed') { p.said = await read(s, p); keep(job.callId, job) }
  }
  return job.parts.every(p => p.said)
}
/** Asks nothing while nothing is being written. */
export async function watchTranscripts(now = Date.now()) {
  const s = readyState()
  // Only one computer asks, or every one would pay for it.
  if (!s || !duty.mine()) return
  for (const job of Object.values(all()).filter(j => !j.failed)) {
    if (now - (looked.get(job.callId) ?? 0) < (now - job.at < 5 * MINUTE ? 8_000 : MINUTE)) continue
    const call = withDeleted(() => db.select().from(calls).where(eq(calls.id, job.callId)).get())
    if (!call) { keep(job.callId, null); continue }
    try {
      const done = await goOn(s, job)
      looked.set(job.callId, now)
      if (!done) { if (now - job.at > DAY) throw new AppError('Twilio did not finish writing this call down.'); continue }
      let from = 0
      const said = job.parts.flatMap(p => { const part = p.said!.map(t => ({ ...t, at: t.at + from })); from += p.seconds; return part })
      if (!said.length) throw new AppError('Nobody said anything that could be written down.')
      saveCall({ id: call.id, contactId: call.contactId, direction: call.direction, transcript: writeSaid(said) })
      keep(job.callId, null); looked.delete(job.callId)
    } catch (err) {
      looked.set(job.callId, now)
      // Offline or busy, or the key has to be renewed. It goes on by itself.
      if (err instanceof TwilioError && ([0, 401, 429].includes(err.twilioStatus) || err.twilioStatus >= 500) && now - job.at < DAY) continue
      const link = err instanceof TwilioError && err.twilioCode === TERMS_OPEN ? TERMS : ((err as AppError).data as { link?: string } | undefined)?.link
      keep(job.callId, { ...job, failed: err instanceof Error ? err.message : FAILED, ...(link && { link }) }); looked.delete(job.callId)
    }
  }
}
