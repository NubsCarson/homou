import { AppError, notConnected, notFound } from '../lib/errors.ts'
import { setSetting } from '../lib/settings.ts'
import { UNDO_DAYS } from '../services/audit.ts'
import { deleteFile, getFile, readFile } from '../services/files.ts'
import { memberOf } from '../services/members.ts'
import { holderOf } from '../services/phone-numbers.ts'
import { readyState } from './twilio-api.ts'
import { hostFiles, removeService } from './twilio-hosting.ts'
import { alone, FOR_ALL, greetings, greetingsChanged, linked, message, type Spoken } from './twilio-setup.ts'

/** What the browser makes of every recording and every file: sound that a phone line can play. */
const RATE = 8_000, MOST = 120
function secondsOf(wav: Buffer): number {
  const right = wav.length > 44 && wav.toString('latin1', 0, 4) === 'RIFF' && wav.toString('latin1', 8, 16) === 'WAVEfmt ' && wav.readUInt16LE(20) === 1 && wav.readUInt16LE(22) === 1 && wav.readUInt32LE(24) === RATE && wav.readUInt16LE(34) === 16
  if (!right) throw new AppError('This recording cannot be played on a phone line. Record it again.')
  const seconds = (wav.length - 44) / (RATE * 2)
  if (seconds < 1 || seconds > MOST) throw new AppError(seconds < 1 ? 'That is too short. Say at least a few words.' : 'That is too long. Keep it under two minutes.')
  return Math.round(seconds)
}
async function change(key: string, next: Spoken | undefined) {
  const { [key]: was, ...rest } = greetings()
  setSetting('phone_greetings', { ...rest, ...(next && { [key]: next }) })
  // Twilio first, so the screen never shows a greeting that callers do not hear.
  try { await greetingsChanged() } catch (err) { setSetting('phone_greetings', { ...rest, ...(was && { [key]: was }) }); throw err }
  if (!was) return
  await removeService(linked(), was.sid).catch(err => console.error('[greeting]', message(err)))
  try { deleteFile(was.fileId) } catch { /* It was deleted under Files already. */ }
}
/** For a number, a person or all numbers. It lies on Twilio's own hosting, so callers hear it with the CRM closed too. */
export const setGreeting = (key: string, fileId: string) => alone(async () => {
  const s = readyState()
  if (!s) throw notConnected('phone')
  if (key !== FOR_ALL && !memberOf(key) && !s.lines.some(l => l.number === key)) throw notFound('Number')
  const data = readFile(getFile(fileId)), seconds = secondsOf(data), path = `/${crypto.randomUUID()}.wav`
  let sid = ''
  try {
    const { domain } = await hostFiles(s, 'crm-greeting', [{ kind: 'Assets', path, visibility: 'public', mime: 'audio/wav', data }], {}, made => { sid = made })
    await change(key, { fileId, seconds, sid, url: `https://${domain}${path}`, of: holderOf(key) })
  } catch (err) {
    if (sid) await removeService(s, sid).catch(() => {})
    throw err
  }
})
/** Back to the written one. */
export const dropGreeting = (key: string) => alone(() => change(key, undefined))
/** Whoever left can come back with everything for a while. After that their voice is taken off Twilio and out of the files. */
export async function dropOldGreetings(now = Date.now()) {
  if (!readyState()) return
  for (const [key, { of }] of Object.entries(greetings())) { const p = memberOf(of ?? key); if (p?.status === 'left' && (p.leftAt ?? 0) < now - UNDO_DAYS * 86_400_000) await dropGreeting(key) }
}
