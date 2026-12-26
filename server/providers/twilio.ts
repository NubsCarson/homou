import { eq } from 'drizzle-orm'
import type { MessageView } from '../../shared/types.ts'
import { db, messages, withDeleted } from '../db/index.ts'
import { changed } from '../lib/bus.ts'
import { AppError, notConnected } from '../lib/errors.ts'
import { formatPhone } from '../lib/phone.ts'
import { setSetting } from '../lib/settings.ts'
import { setDnd } from '../services/contacts.ts'
import { readFile } from '../services/files.ts'
import type { MessageProvider, SendResult } from './index.ts'
import { TwilioError, account, defaultLine, readyLines, readyState, reason, timing, twilio, type Json, type PhoneState } from './twilio-api.ts'
import { hostFiles, removeService } from './twilio-hosting.ts'
import { choiceOf, hostedPictures } from './twilio-setup.ts'

export const phone: MessageProvider = {
  name: 'twilio',
  connected: () => readyState() != null,
  from: () => defaultLine()?.number ?? null,
  send: async message => {
    const s = readyState()
    if (!s) throw notConnected('phone')
    sending.add(message.id)
    try { return await send(s, message) } catch (err) {
      if (err instanceof TwilioError && err.twilioCode === 21610) setDnd(message.contactId, { sms: true }, 'Carrier says they replied STOP. Texts turned off')
      throw err
    } finally { sending.delete(message.id) }
  },
}

/** Texts being handed to Twilio right now. The sync must not mistake them for texts sent from another tool. */
export const sending = new Set<string>()
/** Texts Twilio never confirmed, and when they were tried. Sending one again looks for the first copy before anything goes out. */
const unsure = new Map<string, number>()
/** When such a text was tried, for whoever sends it again later, and back after a restart. */
export const triedAt = (id: string) => unsure.get(id), checkFirst = (id: string, at: number) => { unsure.set(id, at) }
/** One text at a time, because Twilio limits how many requests may be open at once. */
let lane: Promise<unknown> = Promise.resolve()

/** A text goes out from the number it was written for, or not at all. */
function assertMine(s: PhoneState, number: string | null) {
  const line = readyLines(s).find(l => l.number === number), choice = line && choiceOf(line)
  const why = !choice ? `${formatPhone(number)} is not one of your numbers any more` : choice.problem ?? (choice.sms ? null : `${formatPhone(number)} is for calls only`)
  if (why) throw new AppError(`${why}, so this was not sent. Write it again to send it from another one.`)
}
async function send(s: PhoneState, message: MessageView): Promise<SendResult> {
  const earlier = unsure.get(message.id)
  const found = earlier ? await findSent(s, message, earlier) : null
  unsure.delete(message.id)
  // One that never arrived there may go out again.
  if (found && outcome(found)?.status !== 'failed') return { providerId: found.sid }
  assertMine(s, message.fromAddress)

  const MediaUrl = message.files.length ? await hostPictures(s, message) : undefined
  const startedAt = Date.now()
  const job = lane.then(() => twilio(s, 'POST', `${account(s)}/Messages.json`, { From: message.fromAddress!, To: message.toAddress!, Body: message.body || undefined, MediaUrl }, timing.sendTimeout))
  lane = job.catch(() => {})
  try {
    return { providerId: (await job).sid }
  } catch (err) {
    if (!(err instanceof TwilioError) || !err.unsure) throw err
  }
  // No answer does not mean it was not sent. Look for it instead of sending a second copy.
  note(message.id, 'Checking whether this went out')
  for (const wait of timing.lookups) {
    await new Promise(resolve => setTimeout(resolve, wait))
    const sent = await findSent(s, message, startedAt).catch(() => null)
    if (sent) { note(message.id, null); return { providerId: sent.sid } }
  }
  unsure.set(message.id, startedAt)
  throw new AppError('Twilio did not answer, and this text is not in your Twilio log. Send it again when your connection is back. The CRM checks first, so it cannot go out twice.', { status: 502, code: 'unsure' })
}
function note(id: string, error: string | null) {
  db.update(messages).set({ error }).where(eq(messages.id, id)).run()
  changed('messages')
}

export const createdAt = (row: Json) => Date.parse(row.date_created ?? row.date_sent)
export const sameText = (row: Json, m: { toAddress: string | null; body: string }) => row.to === m.toAddress && String(row.body ?? '').trim() === m.body.trim()
/** Twilio's clock and this computer's can differ a little. */
export const SKEW = 2 * 60_000
async function findSent(s: PhoneState, message: MessageView, since: number) {
  const { messages: rows } = await twilio(s, 'GET', `${account(s)}/Messages.json?${new URLSearchParams({ From: message.fromAddress!, To: message.toAddress!, PageSize: '20' })}`)
  const known = (sid: string) => withDeleted(() => db.select({ id: messages.id }).from(messages).where(eq(messages.providerId, sid)).get())
  return (rows as Json[]).find(row => sameText(row, message) && createdAt(row) >= since - SKEW && !known(row.sid)) ?? null
}

/** What a finished text looks like to the CRM. Null while Twilio is still working on it. */
export function outcome(row: Json): { status: 'sent' | 'delivered' | 'failed'; error?: string } | null {
  if (row.status === 'sent' || row.status === 'delivered') return { status: row.status }
  if (['failed', 'undelivered', 'canceled'].includes(row.status)) return { status: 'failed', error: reason(row.error_code, row.error_message) }
  return null
}

const PICTURE = /^image\/(jpe?g|png|gif)$/
/**
 * Twilio can only fetch pictures from a public address, and this computer has none. They go on Twilio's own hosting under
 * a random name, and the sync takes them down again an hour later.
 */
async function hostPictures(s: PhoneState, message: MessageView) {
  if (message.files.some(f => !PICTURE.test(f.mime)) || message.files.length > 10 || message.files.reduce((n, f) => n + f.size, 0) > 5 * 1024 * 1024) throw new AppError('Texts can carry up to 10 JPG, PNG or GIF pictures, 5 MB in total. Send anything else by email.')
  const files = message.files.map(f => ({ kind: 'Assets' as const, path: `/${crypto.randomUUID()}.${f.mime.split('/')[1].replace('jpeg', 'jpg')}`, visibility: 'public' as const, mime: f.mime, data: readFile(f) }))
  const { domain } = await hostFiles(s, 'crm-pictures', files, {}, sid => setSetting('phone_pictures', [...hostedPictures(), { sid, at: Date.now() }]))
  return files.map(f => `https://${domain}${f.path}`)
}
export async function removeOldPictures(s: PhoneState) {
  for (const p of hostedPictures().filter(p => p.at < Date.now() - 3_600_000)) {
    await removeService(s, p.sid)
    setSetting('phone_pictures', hostedPictures().filter(x => x.sid !== p.sid))
  }
}
