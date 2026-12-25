import { and, desc, eq, gte } from 'drizzle-orm'
import type { Resulted } from '../../shared/calls.ts'
import type { Call } from '../../shared/types.ts'
import type { RecentCall } from '../../shared/views.ts'
import { calls, contacts, db, notes } from '../db/index.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { normalizePhone } from '../lib/phone.ts'
import { contactsById, findByAddress, getContact } from '../services/contacts.ts'
import { holdLine, lineCalls, mayCall, practiceCall, wrongNumbers, wrongNumberText } from '../services/call-list.ts'
import { picked, setResult } from '../services/call-results.ts'
import { assertCanContact, saveCall } from '../services/messages.ts'
import { createNote, updateNote } from '../services/tasks.ts'
import { numberFor } from '../services/phone-numbers.ts'
import { findProfile } from './twilio-a2p.ts'
import { defaultLine, readyState } from './twilio-api.ts'
import { contactFor } from './twilio-sync.ts'

const EMERGENCY = new Set(['911', '1911', '933', '988', '112', '999', '000'])

type Dial = { phone: string; contactId?: string | null; from?: string; /** The call task this is for, when a list is gone through. */ taskId?: string; /** They were called today already, and you want to again. */ again?: boolean; /** The window that calls. */ tab?: string }
/** Everything that has to be right before a phone rings. `connected` false means the CRM has no line of its own yet, `practice` that nobody is called. `from`: the number it goes out from. */
export function prepareCall({ taskId, again, tab, ...input }: Dial) {
  if (taskId) input = { ...input, ...mayCall(taskId, again) }
  if (EMERGENCY.has(input.phone.replace(/\D/g, ''))) throw new AppError('The CRM cannot call emergency numbers. Pick up a normal phone and call from there.', { code: 'emergency' })
  const phone = normalizePhone(input.phone)
  if (!phone) throw new AppError(input.phone.trim() ? `"${input.phone.trim()}" is not a full phone number` : 'Enter a phone number')
  const contact = input.contactId ? getContact(input.contactId) : findByAddress({ phone })
  const connected = readyState() != null, practice = practiceCall(contact, connected)
  if (contact?.sample && !practice) throw new AppError(`${contact.name} is a sample person with a made-up number, so there is nobody to call`, { code: 'sample' })
  if (contact) assertCanContact(contact.id, 'call')
  if (contact && wrongNumbers(contact.id).has(`${contact.id} ${phone}`)) throw new AppError(wrongNumberText(phone, contact.name), { status: 409, code: 'wrong_number' })
  if (connected && !lineCalls(phone)) throw new AppError('Your CRM line can only call US and Canada numbers. Use your own phone for this one.')
  if (tab && (connected || practice)) holdLine(tab)
  return { phone, contactId: contact?.id ?? null, name: contact?.name ?? null, connected, practice, from: connected ? numberFor(contact?.id ?? null, 'voice', input.from ? [input.from] : undefined) : null }
}

/** Twilio calls US and Canadian phones only for accounts it has verified. The browser just sees such a call end, so this is asked afterwards. Null: that is not why. */
export async function whyBlocked(): Promise<string | null> {
  const s = readyState(), status = s && (await findProfile(s))?.status
  if (!s || status === 'twilio-approved') return null
  return `Twilio did not put the call through. It only calls US and Canadian phones once it has verified who you are. ${status === 'pending-review' || status === 'in-review' ? 'It is checking that now, which takes up to three days.' : status === 'twilio-rejected' ? 'It needs a correction from you first. Settings, Phone numbers shows which.' : 'That is free. Settings, Phone numbers shows how.'}`
}

const FINISHED: Call['status'][] = ['completed', 'missed', 'voicemail', 'failed', 'busy', 'no_answer', 'canceled']
/** With a `sid` it is a call running in the browser, and the sync fills in how it ended. Without one it is a call made on another phone, or with `practice` one that nobody got. `line`: which of your numbers it is on. */
export function logCall(input: { phone: string; contactId?: string | null; direction: 'in' | 'out'; sid?: string; line?: string; answered?: boolean; outcome?: string; notes?: string; practice?: boolean; taskId?: string; at?: number }): Call | Resulted {
  const known = input.sid ? db.select().from(calls).where(eq(calls.providerSid, input.sid)).get() : undefined
  if (known && FINISHED.includes(known.status)) return known
  const contact = input.contactId ? getContact(input.contactId) : contactFor(input.phone, 'Call')
  const line = input.line || (defaultLine()?.number ?? null), other = normalizePhone(input.phone) ?? input.phone
  const call = saveCall({
    contactId: contact.id, direction: input.direction, providerSid: input.sid, simulated: input.practice,
    status: input.sid ? (input.answered ? 'in_progress' : 'ringing') : input.practice && !input.outcome ? (input.answered ? 'completed' : 'no_answer') : picked(input.outcome),
    fromNumber: input.direction === 'in' ? other : input.sid ? line : null, toNumber: input.direction === 'in' ? line : other,
  })
  const noted = input.notes ? updateCall(call.id, { notes: input.notes, onContact: true }) : call
  return input.outcome ? setResult(call.id, input.outcome, input) : noted
}

/** `onContact` also keeps the notes in the contact's notes, updating the same one while they are still being written. `outcome` is the id of a result, `taskId` and `at` go with it. */
export function updateCall(id: string, patch: { outcome?: string | null; taskId?: string; at?: number; notes?: string; onContact?: boolean }): Call | Resulted {
  const call = db.select().from(calls).where(eq(calls.id, id)).get()
  if (!call) throw notFound('Call')
  const { onContact, outcome, taskId, at, notes: text } = patch
  if (onContact && patch.notes?.trim()) {
    const written = db.select().from(notes).where(and(eq(notes.contactId, call.contactId), eq(notes.body, call.notes?.trim() ?? ''), gte(notes.createdAt, call.startedAt))).get()
    if (written) updateNote(written.id, { body: patch.notes.trim() })
    else createNote({ contactId: call.contactId, body: patch.notes.trim() })
  }
  const saved = text === undefined ? call : saveCall({ id, contactId: call.contactId, direction: call.direction, notes: text })
  return outcome === undefined ? saved : setResult(id, outcome, { taskId, at })
}

/** `since`: every call you made from then on, for counting what came out of it. */
export function recentCalls({ contactId, since }: { contactId?: string; since?: number } = {}): RecentCall[] {
  const rows = db.select().from(calls).innerJoin(contacts, eq(contacts.id, calls.contactId)).where(and(contactId ? eq(calls.contactId, contactId) : undefined, since ? and(gte(calls.startedAt, since), eq(calls.direction, 'out')) : undefined)).orderBy(desc(calls.startedAt)).limit(since ? 5_000 : 30).all()
  const people = contactsById(rows.map(r => r.contacts.id))
  return rows.map(({ calls: c, contacts: p }) => ({
    id: c.id, contactId: p.id, name: people.get(p.id)!.name, phone: (c.direction === 'in' ? c.fromNumber : c.toNumber) ?? p.phone ?? '', direction: c.direction, status: c.status, startedAt: c.startedAt, durationSec: c.durationSec, outcome: c.outcome, notes: c.notes,
  }))
}
export function whoIsCalling(phone: string) {
  const contact = findByAddress({ phone })
  return contact ? { contactId: contact.id, name: contact.name, companyName: contact.companyName } : null
}
export function recordingOf(callId: string) {
  const call = db.select().from(calls).where(eq(calls.id, callId)).get()
  if (!call) throw notFound('Call')
  if (!call.recordingFileId) throw new AppError('The recording is not ready yet. Try again in a minute.', { status: 404, code: 'not_ready' })
  return call.recordingFileId
}
