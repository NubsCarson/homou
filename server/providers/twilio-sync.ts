import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm'
import type { Call } from '../../shared/types.ts'
import { calls, contacts, db, files, forgotten, messages, withDeleted } from '../db/index.ts'
import { onTopics, openTabs, runAs } from '../lib/bus.ts'
import { duty } from '../lib/duty.ts'
import { formatPhone, normalizePhone } from '../lib/phone.ts'
import { getSetting, setSetting } from '../lib/settings.ts'
import { every } from '../lib/ticker.ts'
import { notify } from '../services/activity.ts'
import { createContact, findByAddress, setDnd } from '../services/contacts.ts'
import { saveFile } from '../services/files.ts'
import { tryLater } from '../services/many.ts'
import { alone, personForNew } from '../services/members.ts'
import { receiveMessage, saveCall, setDeliveryStatus } from '../services/messages.ts'
import { owners, personOf, teammatesPhone } from '../services/phone-numbers.ts'
import { noteCarrier } from '../services/registration.ts'
import { staysOut } from '../services/strangers.ts'
import { anybody, comeBack } from '../services/trash.ts'
import { DONE, endOf, handoverOf, isTalk, watchHandovers } from './twilio-handover.ts'
import { dropOldGreetings } from './twilio-greetings.ts'
import { API, TwilioError, account, defaultLine, download, getState, readyLines, readyState, twilio, type Json, type Line, type PhoneState } from './twilio-api.ts'
import { checkNumbers, checkTexting, finishUndo, health, sendRingPlans, setProblem, settingUp, textingSettled } from './twilio-setup.ts'
import { watchTranscripts, writeDown } from './twilio-transcripts.ts'
import { SKEW, createdAt, outcome, removeOldPictures, sameText, sending } from './twilio.ts'

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE
/** Texts from before the number was connected are brought in this far back, for people already in the CRM. */
const HISTORY = 30 * DAY

/** Reads a newest-first list until `enough` says the rest is already known. Returned oldest first, so STOP and START apply in order. */
async function list(s: PhoneState, url: string, field: string, enough: (rows: Json[]) => boolean) {
  const all: Json[] = []
  for (let next: string | null = url; next;) {
    const page: Json = await twilio(s, 'GET', next)
    all.push(...page[field])
    next = page.next_page_uri && !enough(page[field]) ? API + page.next_page_uri : null
  }
  return all.reverse()
}
const quietly = <T>(fn: () => T) => runAs({ actor: 'sync', depth: 99 }, fn)

// ---- Who is it ----
/** Numbers phone companies show when the caller hides theirs. */
const HIDDEN = new Set(['+266696687', '+7378742833', '+2562533', '+8656696', '+86282452253'])
/** Finds or adds the person. Strangers are of the type "other", so what greets new leads leaves them alone. Hidden callers share one contact, and short codes such as 72404 get one each. Somebody who was deleted comes back, `why` says what for. `whose`: asked once when they are new, for the teammate who gets them. */
export function contactFor(from: string, source: string, why = 'They called you', whose: () => string | null = () => null) {
  const phone = HIDDEN.has(from) ? null : normalizePhone(from), here = phone ? anybody({ phone }) : null
  if (here) return comeBack(here.id, why)
  if (phone) return createContact({ phone, source, type: 'other', assignedId: whose() })
  const firstName = /^\+?\d{3,8}$/.test(from) && !HIDDEN.has(from) ? `Short code ${from}` : 'Unknown caller'
  const find = () => db.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.firstName, firstName), isNull(contacts.phone))).get(), known = find() ?? withDeleted(find)
  return known ? comeBack(known.id, why) : createContact({ firstName, source, type: 'other', assignedId: whose() })
}
/** A teammate at the other end is no contact, unless somebody made them one. */
export const isTeammate = (from: string) => { const phone = HIDDEN.has(from) ? null : normalizePhone(from); return teammatesPhone(phone) && !anybody({ phone: phone! }) }

// ---- Texts ----
const bySid = (sid: string) => withDeleted(() => db.select().from(messages).where(and(eq(messages.provider, 'twilio'), eq(messages.providerId, sid))).get())
const leaveOut = (sid: string) => { db.insert(forgotten).values({ sid }).onConflictDoNothing().run() }
/** Went with a deleted contact, or was left out, and stays gone. */
const isForgotten = (sid: string) => !!db.select().from(forgotten).where(eq(forgotten.sid, sid)).get()

async function syncTexts(s: PhoneState, line: Line, full: boolean, since: number) {
  const base = `${account(s)}/Messages.json?PageSize=${full ? 200 : 50}`
  const before = (row: Json) => createdAt(row) < (full ? since : line.readyAt!)
  const enough = (rows: Json[]) => rows.every(r => before(r) || (!full && (bySid(r.sid) || isForgotten(r.sid))))

  const inbound = await list(s, `${base}&To=${encodeURIComponent(line.number)}`, 'messages', enough)
  for (const row of inbound) if (!before(row)) await storeInbound(s, line, row, full).catch(err => console.error('[phone text]', err.message))

  // Sent texts only need another look while one is still on its way.
  const waiting = db.select({ id: messages.id }).from(messages).where(and(
    TEXTED, eq(messages.fromAddress, line.number), gt(messages.createdAt, Date.now() - 10 * MINUTE),
    or(inArray(messages.status, ['sent', 'sending']), and(eq(messages.status, 'failed'), isNull(messages.providerId))),
  )).get()
  if (!full && !waiting) return
  for (const row of await list(s, `${base}&From=${encodeURIComponent(line.number)}`, 'messages', enough)) if (!before(row)) storeOutbound(s, row)
}

/** Said word for word, so that the index for it is found. */
const TEXTED = sql`${messages.provider} = 'twilio' and ${messages.direction} = 'out'`
async function storeInbound(s: PhoneState, line: Line, row: Json, full: boolean) {
  let message = bySid(row.sid)
  if (!message && isForgotten(row.sid)) return
  const isNew = !message
  if (!message) {
    const history = createdAt(row) < line.readyAt!
    const known = normalizePhone(row.from)
    if (history && !known) return
    if (isTeammate(row.from)) return leaveOut(row.sid)
    const input = { channel: 'sms' as const, from: row.from, to: row.to, body: row.body ?? '', provider: 'twilio', providerId: row.sid, createdAt: createdAt(row), history, existingContactsOnly: history, contactId: known ? undefined : contactFor(row.from, 'Text message', 'They texted you', () => personForNew(personOf(line.number))).id }
    message = (history ? quietly(() => receiveMessage(input)) : receiveMessage(input)) ?? undefined
  }
  if (message && Number(row.num_media) > 0 && (isNew || full)) await savePictures(s, row.sid, message).catch(err => console.error('[phone pictures]', err.message))
}
/** The text is stored first, so a picture that is slow to load never holds it up. Missing ones are tried again on the next full check. */
async function savePictures(s: PhoneState, sid: string, message: { id: string; contactId: string }) {
  const have = withDeleted(() => db.select({ n: sql<number>`count(*)` }).from(files).where(eq(files.messageId, message.id)).get())!.n
  const { media_list: media } = await twilio(s, 'GET', `${account(s)}/Messages/${sid}/Media.json`)
  for (const [i, item] of (media as Json[]).entries()) {
    if (i < have) continue
    const { mime, data } = await download(s, API + item.uri.replace(/\.json$/, ''))
    saveFile({ name: `${mime.startsWith('image/') ? 'Picture' : 'Attachment'} ${i + 1}.${mime.split('/')[1].replace('jpeg', 'jpg').replace(/[^\w]/g, '')}`, mime, data, messageId: message.id, contactId: message.contactId })
  }
}

/** What became of a text also counts for somebody who was deleted since. */
const storeOutbound = (s: PhoneState, row: Json) => withDeleted(() => {
  const known = bySid(row.sid), result = outcome(row)
  if (result) noteCarrier(row)
  if (known) {
    if (result?.status === 'failed' && known.status !== 'failed' && row.error_code === 21610) setDnd(known.contactId, { sms: true }, 'Carrier says they replied STOP. Texts turned off')
    if (result?.status === 'failed' && known.status !== 'failed' && tryLater(known, row.sid, Number(row.error_code))) return
    if (result) setDeliveryStatus('twilio', row.sid, result.status, result.error)
    return
  }
  // The answer with this id may still be on its way to the text being sent right now.
  if (sending.size || isForgotten(row.sid)) return
  const at = createdAt(row)
  const twins = db.select().from(messages).where(and(TEXTED, eq(messages.toAddress, row.to), eq(messages.fromAddress, row.from), gt(messages.createdAt, at - 10 * MINUTE))).all().filter(m => sameText(row, m))
  const lost = twins.find(m => !m.providerId && ['sending', 'failed'].includes(m.status) && Math.abs(m.createdAt - at) < 10 * MINUTE + SKEW)
  if (lost) {
    db.update(messages).set({ providerId: row.sid, status: 'sending', error: null }).where(eq(messages.id, lost.id)).run()
    setDeliveryStatus('twilio', row.sid, result?.status ?? 'sent', result?.error)
  } else if (!twins.length && row.status !== 'failed') { // A twin with another id means this was a first try that failed and was sent again.
    quietly(() => receiveMessage({ channel: 'sms', direction: 'out', from: row.from, to: row.to, body: row.body ?? '', provider: 'twilio', providerId: row.sid, createdAt: at, history: true, existingContactsOnly: true }))
  }
})

// ---- Calls ----
const TWILIO_CALL_SID = /^CA[0-9a-zA-Z]{32}$/
const FINISHED: Call['status'][] = ['completed', 'missed', 'voicemail', 'failed', 'busy', 'no_answer', 'canceled']
const UNANSWERED: Record<string, Call['status']> = { busy: 'busy', 'no-answer': 'no_answer', failed: 'failed', canceled: 'canceled' }

/** Whose browser this is. A teammate who calls in from their own phone is nobody's browser. */
const browserOf = (s: PhoneState, address: unknown) => (String(address).startsWith('client:') ? endOf(s, address) : undefined)
/**
 * Whether this half talked with the caller. A phone also "completes" when its voicemail picked up and nobody pressed 1. The caller was then put through to something only
 * after that, if at all, and otherwise long before it hung up.
 */
const talkedTo = (call: Json, half: Json) => half.status === 'completed' && (!String(half.to).startsWith('+') || Date.parse(call.end_time) - Number(call.duration) * 1000 < Date.parse(half.end_time) - 1000)
async function syncCalls(s: PhoneState, full: boolean, since: number) {
  const lines = new Map(readyLines(s).map(l => [l.number, l])), first = Math.min(...readyLines(s).map(l => l.readyAt!))
  const day = new Date(Math.max(since, first) - (full ? 0 : DAY)).toISOString().slice(0, 10)
  const read = (what: 'Calls' | 'Recordings', field: string) => list(s, `${account(s)}/${what}.json?${new URLSearchParams({ [`${field}>`]: day, PageSize: full ? '500' : '50' })}`, what.toLowerCase(), () => !full)
  const legs = await read('Calls', 'StartTime')
  const ours = legs.filter(l => TWILIO_CALL_SID.test(String(l.sid ?? '')) && !l.parent_call_sid && (lines.has(l.to) || browserOf(s, l.from)) && Date.parse(l.start_time ?? l.date_created) >= (lines.get(l.to)?.readyAt ?? first))
  if (!ours.length) return
  const recordings = await read('Recordings', 'DateCreated')

  for (const call of ours) {
    if (!TWILIO_CALL_SID.test(String(call.sid ?? ''))) continue
    const caller = browserOf(s, call.from), outbound = !!caller
    // Each call has two halves. The first one says "completed" even when nobody picked up, so the second one decides. When it rang for several there are more, and the one who picked up decides.
    const halves = legs.filter(l => l.parent_call_sid === call.sid), taken = halves.find(l => (outbound ? l.status === 'completed' : talkedTo(call, l))), other = taken ?? halves[0]
    const voicemail = outbound ? undefined : recordings.find(r => r.call_sid === call.sid && r.source === 'RecordVerb' && Number(r.duration) !== 0)
    const recording = voicemail ?? recordings.find(r => r.source !== 'RecordVerb' && (r.call_sid === call.sid || r.call_sid === other?.sid))
    let row = withDeleted(() => db.select().from(calls).where(eq(calls.providerSid, call.sid)).get())
    if (!row && isForgotten(call.sid)) continue
    // It goes on with somebody else, or did. How it ended is written down over there.
    if (handoverOf(call.sid)) continue
    // Two of us talked with each other.
    if (!row && outbound && String(other?.to).startsWith('client:')) { leaveOut(call.sid); continue }
    // Somebody outside was asked whether they take a call.
    if (!row && caller && isTalk(caller, normalizePhone(other?.to))) { leaveOut(call.sid); continue }
    // The owner said that whoever has this number is not a contact.
    if (!row && !outbound && staysOut(normalizePhone(call.from)) && !findByAddress({ phone: call.from })) { leaveOut(call.sid); continue }
    if (!row || !FINISHED.includes(row.status)) {
      if (!DONE.includes(call.status)) continue
      const answered = !!taken
      // Give a voicemail a moment to show up before calling it a missed call.
      if (!outbound && !answered && !voicemail && Date.now() - Date.parse(call.end_time ?? call.date_updated) < 20_000) continue
      const who = outbound ? other?.to : call.from
      if (!row && !who) continue
      if (!row && isTeammate(who)) { leaveOut(call.sid); continue }
      // Whoever called, or picked up. The browser said so already, unless it was closed in the middle.
      const by = alone() ? null : outbound ? caller : answered ? endOf(s, other!.to) ?? null : null
      const status = answered ? 'completed' : outbound ? UNANSWERED[other?.status] ?? 'failed' : voicemail ? 'voicemail' : 'missed'
      row = runAs({ actor: outbound ? 'me' : 'contact', depth: 0, by: outbound ? by : null }, () => saveCall({
        providerSid: call.sid, memberId: by ?? undefined, contactId: row?.contactId ?? contactFor(who, 'Call', outbound ? 'You called them' : undefined, () => (outbound ? by : personForNew(personOf(call.to)))).id, direction: outbound ? 'out' : 'in', status,
        durationSec: Math.max(0, Number((!answered ? voicemail?.duration : outbound || String(other!.to).startsWith('client:') ? other!.duration : call.duration) ?? 0)), fromNumber: outbound ? row?.fromNumber ?? (lines.has(other?.from) ? other!.from : defaultLine(s)!.number) : call.from, toNumber: outbound ? who : call.to,
        startedAt: Date.parse(call.start_time ?? call.date_created),
      }))
    }
    if (recording) await keepRecording(s, row, recording).catch(err => console.error('[phone recording]', err.message))
  }
}
/** Recordings are copied to this computer, so they play offline and stay even if Twilio removes them. */
async function keepRecording(s: PhoneState, call: Call, recording: Json) {
  const who = { id: call.id, contactId: call.contactId, direction: call.direction }
  if (call.recordingFileId == null && recording.status === 'completed') {
    const { data } = await download(s, `${account(s)}/Recordings/${recording.sid}.mp3`)
    const file = quietly(() => saveFile({ name: `${call.status === 'voicemail' ? 'Voicemail' : 'Call'} ${formatPhone(call.direction === 'in' ? call.fromNumber : call.toNumber)}.mp3`, mime: 'audio/mpeg', data, contactId: call.contactId, folder: 'Calls' }))
    call = saveCall({ ...who, recordingFileId: file.id })
    // The first track is whoever called.
    if (recording.source !== 'RecordVerb') writeDown(call, [{ recording: recording.sid, seconds: Number(recording.duration) || 0, us: call.direction === 'in' ? 2 : 1 }])
  }
  // Twilio writes voicemails out within a few minutes.
  if (call.status === 'voicemail' && !call.transcript && Date.now() - Date.parse(recording.date_created) < 30 * MINUTE) {
    const { transcriptions = [] } = await twilio(s, 'GET', `${account(s)}/Recordings/${recording.sid}/Transcriptions.json`)
    if (transcriptions[0]?.status === 'completed' && transcriptions[0].transcription_text) saveCall({ ...who, transcript: transcriptions[0].transcription_text })
  }
}

// ---- When to look ----
let lastTick = 0, lastTry = 0, lastFull = 0, lastCalls = 0, misses = 0
let running: Promise<void> | null = null

async function sync(full: boolean, withCalls: boolean) {
  const s = readyState()
  // Only one computer looks for new texts, or every one would count twice.
  if (!s || !duty.mine()) return
  const startedAt = Date.now(), last = getSetting<{ lastFull: number; seen?: string[] }>('phone_sync')
  // A day of overlap catches anything that reached Twilio's list late. A number that is new here first gets its history.
  const since = (l: Line) => (last && (last.seen ? last.seen.includes(l.sid) : last.lastFull > l.readyAt!) ? last.lastFull : l.readyAt! - HISTORY + DAY) - DAY
  try {
    if (full) for (const number of await checkNumbers(s)) notify(`${formatPhone(number)} is not on your Twilio account any more`, { body: 'Nothing goes out from it and nothing comes in. Get another number, or take it off your list.', link: '/settings/phone', to: owners() })
    const lines = readyLines().filter(l => full || !l.goneAt), left = [...lines], failed: unknown[] = []
    // A few numbers at a time. One that fails does not hold up the others.
    await Promise.all(Array.from({ length: 5 }, async () => { for (let l = left.shift(); l; l = left.shift()) await syncTexts(s, l, full, since(l)).catch(err => { failed.push(err) }) }))
    if (failed.length) throw failed[0]
    if (lines.length && (full || withCalls)) { await syncCalls(s, full, Math.min(...lines.map(since))); lastCalls = startedAt }
    if (readyState()?.keySid !== s.keySid) return // Disconnected meanwhile.
    if (full) {
      lastFull = startedAt
      setSetting('phone_sync', { lastFull: startedAt, seen: lines.map(l => l.sid) })
      await removeOldPictures(s).catch(() => {})
      if (!textingSettled(getState()!)) await checkTexting(getState()!).catch(() => {})
    }
    misses = 0
    health.lastSyncAt = Date.now()
    if (getState()!.lines.every(l => l.readyAt)) setProblem(null)
  } catch (err) {
    misses++
    if (err instanceof TwilioError && err.twilioStatus === 401) setProblem('Twilio no longer accepts the saved key. Go to Settings, Connections and connect it again. Your numbers stay.', true)
    else if (misses >= 3) setProblem('Twilio cannot be reached right now. New texts and calls show up once it is back.')
    throw err
  }
}
/** What comes in is nobody's doing, also when somebody pressed "Check now". */
const run = (full: boolean, withCalls = true) => (running ??= runAs({ actor: 'me', depth: 0, by: null, eyes: null, looks: false }, () => sync(full, withCalls)).finally(() => { running = null }))

/** Runs every 5 seconds: a full check at the start, after sleep and every 10 minutes, otherwise a quick look. */
export async function tick(now = Date.now()) {
  // Asleep, just started, or the clock was changed.
  if (Math.abs(now - lastTick) > MINUTE) lastTry = lastFull = 0
  lastTick = now
  if (!getState() || settingUp()) return
  // With no tab open, or while Twilio is not answering, every 30 seconds is plenty.
  if (now - lastTry < (openTabs() && !misses && readyState() ? 0 : 30_000)) return
  lastTry = now
  await finishUndo().catch(err => { if (!readyState()) throw err })
  if (!readyState()) return
  await run(now - lastFull >= 10 * MINUTE, now - lastCalls >= 15_000)
}
/** Check now. Waits for a look that is already going, then does a full one. */
export async function syncNow() {
  await running?.catch(() => {})
  await run(true)
}
export function startPhone() {
  void every(5_000, 'phone', tick, { quiet: true })()
  every(10_000, 'writing calls down', () => watchTranscripts(), { quiet: true })
  // Shifts begin and end by the clock. Everything else about the team is heard of right away.
  const ring = every(60_000, 'who rings', () => sendRingPlans().then(() => dropOldGreetings()), { quiet: true })
  onTopics(topics => { if (topics.includes('team')) void ring() })
  // A customer who is handed over must not wait for the next look.
  every(3_000, 'handing over', () => watchHandovers(), { quiet: true })
}
