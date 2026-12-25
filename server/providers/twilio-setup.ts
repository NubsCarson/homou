import { randomBytes } from 'node:crypto'
import type { PhoneChoice, PhoneOwned, PhoneStatus, PhoneTexting } from '../../shared/views.ts'
import { changed } from '../lib/bus.ts'
import { AppError, notConnected } from '../lib/errors.ts'
import { twilioPair } from '../lib/keys.ts'
import { formatPhone } from '../lib/phone.ts'
import { getSetting, removeSetting, setSetting } from '../lib/settings.ts'
import { TwilioError, account, can, changeLine, changeState, defaultLine, getState, readyLines, readyState, request, saveState, twilio, type Json, type Line, type PhoneState } from './twilio-api.ts'
import { SCRIPT, VOICE_FUNCTION, ownSettings } from './twilio-function.ts'
import { hostFiles, remove, removeService, replaceFunction, setVariables } from './twilio-hosting.ts'
import { monthlyPrice } from './twilio-numbers.ts'
import { usedBy as usesOf } from '../services/phone-numbers.ts'
import { textingOf as textingNow } from '../services/registration.ts'

export const CONSOLE = 'https://1console.twilio.com'
const REGISTER = `${CONSOLE}/go?to=/account/__account__/us1/sms/regulatory-compliance/`

type Options = { record: boolean; voicemailGreeting: string; ringSeconds: number }
/** For all numbers. Each one can have its own greeting. */
export const getOptions = (): Options => ({ record: false, voicemailGreeting: 'Sorry we missed you. Please leave a message after the beep.', ringSeconds: 20, ...getSetting<Partial<Options>>('phone_settings') })

/** What the last sync saw. Kept in memory because it changes every few seconds. */
export const health = { problem: null as string | null, lastSyncAt: null as number | null, needsKey: false }
export function setProblem(problem: string | null, needsKey = false) {
  if (health.problem === problem && health.needsKey === needsKey) return
  Object.assign(health, { problem, needsKey })
  changed('connections')
}

let busy = false
export const settingUp = () => busy
/** One change to the phone at a time, so a double click cannot set things up or buy them twice. */
export async function alone<T>(job: () => Promise<T>): Promise<T> {
  if (busy) throw new AppError('Still working on the last change. Give it a minute.', { status: 409, code: 'busy' })
  busy = true
  try { return await job() } finally { busy = false; changed('connections') }
}
export function linked(): PhoneState {
  const s = getState()
  if (!s) throw notConnected('phone')
  return s
}
export function lineOf(sid: string): Line {
  const line = linked().lines.find(l => l.sid === sid)
  if (!line) throw new AppError('That number is not in your CRM any more', { status: 404, code: 'not_found' })
  return line
}

// ---- Step 1: the account ----
export const connect = (sid: string, token: string) => alone(async () => {
  const { accountSid, authToken: pass } = twilioPair(sid, token), before = getState()
  if (before?.lines.length && before.accountSid !== accountSid) throw new AppError('Your numbers belong to another Twilio account. Disconnect that one first.', { status: 409 })
  const auth = { user: accountSid, pass }
  const info = await request(auth, 'GET', `${account({ accountSid })}.json`).catch(err => {
    if (err instanceof TwilioError && err.twilioCode === 20008) throw new AppError('Those are the test credentials, which cannot call or text anyone. Copy the live ones, under Account Info.', { code: 'wrong_token' })
    throw err instanceof TwilioError && err.twilioStatus === 401 ? new AppError('Twilio did not accept that pair. Copy the Account SID and the Auth Token again and make sure they come from the same account.', { code: 'wrong_token' }) : err
  })
  if (info.status !== 'active') throw new AppError(`This Twilio account is ${info.status}. Open Twilio to see why.`, { data: { link: CONSOLE } })
  if (info.type === 'Trial') throw new AppError('This is a trial account, and trials cannot make browser calls or send your own texts. Upgrade it in Twilio, then connect again.', { status: 409, code: 'trial', data: { link: CONSOLE } })
  const key = await request(auth, 'POST', 'https://iam.twilio.com/v1/Keys', { AccountSid: accountSid, FriendlyName: 'Homou on my computer' })
  // From here on only the key is used. The Auth Token is never stored. Numbers that were here already keep everything.
  saveState({ lines: [], ...(before?.accountSid === accountSid ? before : {}), accountSid, accountName: String(info.friendly_name ?? 'Twilio'), keySid: key.sid, keySecret: key.secret })
  setProblem(null)
})

// ---- Step 2: a number that is on the account ----
const isDemo = (url?: string) => !!url && url.includes('demo.twilio.com')
const isOurs = (url?: string) => /^https:\/\/crm-voice-/.test(url ?? '')
/** Who a number already works for, so it is never taken over by accident. */
function usedBy(n: Json): string | null {
  for (const url of [n.voice_url, n.sms_url] as string[]) {
    if (!url || isDemo(url) || isOurs(url)) continue
    if (/leadconnector|msgsndr|gohighlevel/i.test(url)) return 'GoHighLevel'
    return URL.canParse(url) ? new URL(url).hostname : 'another tool'
  }
  return n.trunk_sid ? 'another phone system' : n.voice_application_sid || n.sms_application_sid ? 'another app' : null
}
export const listOwned = async (s: PhoneState) => (await twilio(s, 'GET', `${account(s)}/IncomingPhoneNumbers.json?PageSize=1000`)).incoming_phone_numbers as Json[]
/** Numbers on the account that are not used here. */
export async function ownedNumbers(): Promise<PhoneOwned[]> {
  const s = linked(), here = new Set(s.lines.map(l => l.number))
  return (await listOwned(s)).filter(n => !here.has(n.phone_number)).map(n => ({ sid: n.sid, phoneNumber: n.phone_number, sms: can(n, 'sms'), voice: can(n, 'voice'), usedBy: usedBy(n) }))
}

export const pickNumber = (sid: string, takeOver: boolean) => alone(async () => {
  if (!/^PN[0-9a-z]{32}$/i.test(sid)) throw new AppError('Pick a number from the list')
  const s = linked()
  const number = await twilio(s, 'GET', `${account(s)}/IncomingPhoneNumbers/${sid}.json`)
  const owner = usedBy(number)
  if (owner && !takeOver) throw new AppError(`${formatPhone(number.phone_number)} is set up for ${owner}. If you use it here, its calls will ring in this CRM instead of there.`, { status: 409, code: 'number_in_use', data: { usedBy: owner } })
  await setUp(number)
})
export const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

// ---- Step 3: point the number at the CRM, or put everything back ----
const voiceUrl = (s: PhoneState) => `https://${s.domain}/voice`
export const numberUrl = (s: PhoneState, sid: string) => `${account(s)}/IncomingPhoneNumbers/${sid}.json`
const OWN = ownSettings('')
/** All that Twilio's script has to know. Numbers that differ from the rest get a variable of their own. */
function variables(s: PhoneState, o = getOptions()): Record<string, string> {
  const own = s.lines.filter(l => l.greeting || l.toVoicemail).map(l => [ownSettings(l.number), JSON.stringify({ greeting: l.greeting, voicemail: l.toVoicemail })])
  return { CRM_NUMBER: defaultLine(s)?.number ?? s.lines[0]?.number ?? '', CRM_IDENTITY: s.identity!, GREETING: o.voicemailGreeting, RING_SECONDS: String(o.ringSeconds), RECORD_CALLS: String(o.record), ...Object.fromEntries(own) }
}
const saveVariables = (s: PhoneState, o?: Options) => setVariables(s, s.serviceSid!, s.environmentSid!, variables(s, o), OWN)

const SCRIPT_FILE = { kind: 'Functions', path: '/voice', visibility: 'protected', mime: 'application/javascript', data: VOICE_FUNCTION } as const
/** What answers calls at Twilio. Made with the first number, brought up to date when an older CRM made it, and made again when somebody deleted it. */
async function ensureVoice(): Promise<PhoneState> {
  let s = getState()!
  const there = !!(s.serviceSid && s.environmentSid && s.domain && s.appSid) && await twilio(s, 'GET', `https://serverless.twilio.com/v1/Services/${s.serviceSid}`).then(() => true, err => { if (err instanceof TwilioError && err.twilioStatus === 404) return false; throw err })
  if (there) {
    if (s.script === SCRIPT) return s
    await replaceFunction(s, SCRIPT_FILE)
    return changeState(now => { now.script = SCRIPT })
  }
  await removeVoice(s)
  s = changeState(now => { now.identity ??= `crm_${randomBytes(6).toString('hex')}` })
  const { environmentSid, domain } = await hostFiles(s, 'crm-voice', [SCRIPT_FILE], variables(s), serviceSid => { changeState(now => { now.serviceSid = serviceSid }) })
  s = changeState(now => { Object.assign(now, { environmentSid, domain, script: SCRIPT }) })
  const { sid: appSid } = await twilio(s, 'POST', `${account(s)}/Applications.json`, { FriendlyName: 'Homou on my computer', VoiceUrl: voiceUrl(s), VoiceMethod: 'POST' })
  s = changeState(now => { now.appSid = appSid })
  // Numbers that pointed at the old one.
  for (const line of readyLines(s)) if (!line.goneAt) await pointHere(s, line)
  return s
}
async function removeVoice(s: PhoneState) {
  if (s.appSid) await remove(s, `${account(s)}/Applications/${s.appSid}.json`)
  if (s.serviceSid) await removeService(s, s.serviceSid)
  if (s.appSid || s.serviceSid) changeState(now => { delete now.appSid; delete now.serviceSid; delete now.environmentSid; delete now.domain; delete now.script })
}
/** Answers with Twilio's own clock, because the times of texts and calls are compared with it. */
async function pointHere(s: PhoneState, { sid, original }: Pick<Line, 'sid' | 'original'>): Promise<number> {
  await twilio(s, 'POST', numberUrl(s, sid), {
    VoiceUrl: voiceUrl(s), VoiceMethod: 'POST',
    // Either of these would win over the address above.
    VoiceApplicationSid: original.voice_application_sid ? '' : undefined, TrunkSid: original.trunk_sid ? '' : undefined,
    // Texting settings stay as they are, except Twilio's demo, which would auto-reply to customers.
    SmsUrl: isDemo(original.sms_url) ? '' : undefined,
  })
  const now = await twilio(s, 'GET', numberUrl(s, sid))
  if (now.voice_url !== voiceUrl(s) || now.voice_application_sid || now.trunk_sid) throw new AppError('The number did not accept the new settings.', { status: 502 })
  return Date.parse(now.date_updated) || Date.now()
}

/** Takes a number into use. Everything it changed is put back when a step fails. */
export async function setUp(original: Json) {
  const { sid, phone_number: number } = original
  if (!can(original, 'voice')) throw new AppError('That number cannot make calls. Pick another one.')
  const known = getState()!.lines.find(l => l.number === number)
  if (known?.readyAt) throw new AppError(`${formatPhone(number)} is already in your CRM`, { status: 409, code: 'already_here' })
  // Left over from a setup that stopped halfway.
  if (known) await letGo(known)
  changeState(s => { s.lines.push({ sid, number, original }) })
  try {
    const s = await ensureVoice()
    const readyAt = await pointHere(s, { sid, original })
    changeState(now => { now.lines = now.lines.map(l => (l.sid === sid ? { ...l, readyAt } : l)); if (!now.lines.some(l => l.sid === now.defaultSid && l.readyAt)) now.defaultSid = sid })
    setProblem(null)
  } catch (err) {
    // If this fails too, the background sync keeps trying until the number is back the way it was.
    await letGo(lineOf(sid)).catch(() => setProblem(UNDO_PENDING))
    throw err
  }
  await checkTexting(getState()!).catch(() => {})
}
const UNDO_PENDING = 'Setup did not finish, and your number is not back to its old settings yet. The CRM keeps trying.'

/** Puts a number back exactly as it was and forgets it. What the CRM made at Twilio goes with the last one. Never gives up the number itself. */
async function letGo(line: Line) {
  const s = getState()!, o = line.original
  if (s.domain) {
    const now = await twilio(s, 'GET', numberUrl(s, line.sid)).catch(err => { if (err instanceof TwilioError && err.twilioStatus === 404) return null; throw err })
    // Pointed somewhere else since, or never pointed here: leave it alone.
    if (now?.voice_url === voiceUrl(s)) await twilio(s, 'POST', numberUrl(s, line.sid), {
      VoiceUrl: isOurs(o.voice_url) ? '' : o.voice_url ?? '', VoiceMethod: o.voice_method ?? 'POST',
      VoiceApplicationSid: o.voice_application_sid || undefined, TrunkSid: o.trunk_sid || undefined,
      SmsUrl: isDemo(o.sms_url) && !now.sms_url ? o.sms_url : undefined,
    })
  }
  await forgetLine(line.sid)
}
/** The next one that can text takes over as the default. */
export const nextDefault = (sid: string) => { const left = readyLines().filter(l => l.sid !== sid && !l.goneAt); return left.find(l => can(l.original, 'sms')) ?? left[0] ?? null }
export async function forgetLine(sid: string) {
  const next = nextDefault(sid)
  // Without any number left, the script goes too. Only then is the last one forgotten, so a failure here is tried again.
  if (getState()!.lines.length === 1) await removeVoice(getState()!)
  const s = changeState(now => { now.lines = now.lines.filter(l => l.sid !== sid); if (now.defaultSid === sid) now.defaultSid = next?.sid })
  const texting = { ...textingOf() }
  if (delete texting[sid]) setSetting('phone_texting', texting)
  if (s.lines.length && s.domain && s.identity) await saveVariables(s).catch(err => console.error('[phone settings]', message(err)))
}
/** Finishes an undo that a crash or a lost connection interrupted. */
export async function finishUndo() {
  const s = getState()
  if (busy || !s || (!s.lines.some(l => !l.readyAt) && (s.lines.length || !(s.serviceSid || s.appSid)))) return
  await alone(async () => {
    for (const line of s.lines) if (!line.readyAt) await letGo(line)
    if (!getState()!.lines.length) await removeVoice(getState()!)
    setProblem(null)
  })
}

const cannotRestore = (err: unknown) => new AppError(`Your number could not be put back to its old settings. ${err instanceof TwilioError && err.twilioStatus === 401 ? 'Twilio no longer accepts the saved key.' : message(err)}`, { status: 502, code: 'cannot_restore' })
/** Stops using a number here. It stays on the account, set up as it was before. */
export const leaveNumber = (sid: string) => alone(async () => {
  try { await letGo(lineOf(sid)) } catch (err) { throw cannotRestore(err) }
})
/** Its calls ring here again, after somebody changed that at Twilio. */
export const repairNumber = (sid: string) => alone(async () => {
  const line = lineOf(sid)
  await pointHere(await ensureVoice(), line)
  changeLine(sid, { elsewhere: undefined })
})
export type LinePatch = { label?: string | null; greeting?: string | null; toVoicemail?: boolean; isDefault?: true }
export const saveLine = (sid: string, patch: LinePatch) => alone(async () => {
  const before = lineOf(sid), after: Line = { ...before }
  if (patch.label !== undefined) after.label = patch.label?.trim() || undefined
  if (patch.greeting !== undefined) after.greeting = patch.greeting?.trim() || undefined
  if (patch.toVoicemail !== undefined) after.toVoicemail = patch.toVoicemail || undefined
  if (patch.isDefault && before.goneAt) throw new AppError(`${choiceOf(before).problem}, so it cannot be your default`)
  const edited = () => { const s = getState()!; return { ...s, lines: s.lines.map(l => (l.sid === sid ? after : l)), defaultSid: patch.isDefault ? sid : s.defaultSid } }
  // Twilio first, so the screen never shows a greeting that callers do not hear.
  if (patch.greeting !== undefined || patch.toVoicemail !== undefined) {
    const all = variables(edited())
    if (Buffer.byteLength(all[ownSettings(after.number)] ?? '') > 450) throw new AppError('That greeting is too long for Twilio. Make it a bit shorter.')
    // Twilio keeps about 3 KB for all of them together.
    if (Buffer.byteLength(JSON.stringify(all)) > 2_600) throw new AppError('Twilio has no room for that many different greetings. Make some shorter, or use the one for all numbers.')
    await ensureVoice()
    await saveVariables(edited())
  }
  saveState(edited())
  // Each call says which number it goes out from, so this one is only a fallback.
  if (patch.isDefault) await saveVariables(edited()).catch(err => console.error('[phone settings]', message(err)))
})

/** `force` forgets the account even when the numbers cannot be put back, for a key that was deleted at Twilio. */
export const disconnect = (force: boolean) => alone(async () => {
  const s = getState()
  if (!s) return
  if (!force) {
    for (const p of hostedPictures()) await removeService(s, p.sid).catch(() => {})
    try {
      for (const line of s.lines) await letGo(line)
      await removeVoice(getState()!)
    } catch (err) { throw cannotRestore(err) }
  }
  for (const key of ['phone', 'phone_pictures', 'phone_sync', 'phone_texting']) removeSetting(key)
  Object.assign(health, { problem: null, lastSyncAt: null, needsKey: false })
})
export const hostedPictures = () => getSetting<{ sid: string; at: number }[]>('phone_pictures') ?? []

export const saveOptions = (patch: Partial<Options>) => alone(async () => {
  const next = { ...getOptions(), ...patch }
  const s = readyState()
  if (s) await saveVariables(s, next)
  setSetting('phone_settings', next)
})

// ---- Is every number still there? ----
/** Notices what was changed at Twilio. Answers with the numbers that went missing since the last look. */
export async function checkNumbers(s: PhoneState): Promise<string[]> {
  const owned = await listOwned(s), lost: string[] = []
  for (const line of readyLines(s)) {
    // Bought back, it is the same number under another id.
    const row = owned.find(n => n.sid === line.sid) ?? owned.find(n => n.phone_number === line.number)
    if (!row && !line.goneAt) lost.push(line.number)
    const next: Partial<Line> = row
      ? { sid: row.sid, goneAt: undefined, elsewhere: row.voice_url === voiceUrl(s) ? undefined : usedBy(row) ?? 'nothing', original: { ...line.original, capabilities: row.capabilities ?? line.original.capabilities } }
      : { goneAt: line.goneAt ?? Date.now() }
    if (JSON.stringify({ ...line, ...next }) === JSON.stringify(line)) continue
    changeLine(line.sid, next)
    if (row && row.sid !== line.sid && s.defaultSid === line.sid) changeState(now => { now.defaultSid = row.sid })
  }
  return lost
}

// ---- US texting registration ----
const TOLL_FREE = /^\+18(00|33|44|55|66|77|88)/
type Texting = Record<string, PhoneTexting>
/** By the id of the number. One number's answer from before there were several is simply asked again. */
const textingOf = (): Texting => { const saved = getSetting<Texting>('phone_texting'); return !saved || 'ready' in saved ? {} : saved }
const NOT_CHECKED: PhoneTexting = { state: 'missing', message: 'Not checked yet. Press Check now.', link: null }
async function readTexting(s: PhoneState): Promise<Texting> {
  const out: Texting = {}, open: Line[] = []
  for (const l of readyLines(s)) {
    if (!can(l.original, 'sms')) out[l.sid] = { state: 'cannot', message: 'This number cannot send texts. Calls work.', link: null }
    else if (!l.number.startsWith('+1')) out[l.sid] = { state: 'not_needed', message: 'Numbers from this country need no registration.', link: null }
    else if (TOLL_FREE.test(l.number)) {
      const { verifications = [] } = await twilio(s, 'GET', `https://messaging.twilio.com/v1/Tollfree/Verifications?TollfreePhoneNumberSid=${l.sid}`)
      const status = (verifications as Json[]).map(v => v.status), why = (verifications as Json[]).find(v => v.status === 'TWILIO_REJECTED')?.rejection_reason
      out[l.sid] = status.includes('TWILIO_APPROVED') ? { state: 'registered', message: 'This number is verified for texting.', link: null }
        : status.some(v => v === 'PENDING_REVIEW' || v === 'IN_REVIEW') ? { state: 'waiting', message: 'Twilio is reviewing this number for texting. This takes a few days.', link: CONSOLE }
          : status.includes('TWILIO_REJECTED') ? { state: 'refused', message: `Twilio turned this number down for texting.${why ? ` ${why}` : ''} Fix it in Twilio and send it again.`, link: CONSOLE }
            : { state: 'missing', message: 'Toll-free numbers need to be verified before carriers let their texts through.', link: CONSOLE }
    } else open.push(l)
  }
  if (!open.length) return out
  for (const l of open) out[l.sid] = { state: 'missing', message: 'US carriers block texts from numbers that are not registered. Register yours in Twilio.', link: `${REGISTER}brands` }
  const { services = [] } = await twilio(s, 'GET', 'https://messaging.twilio.com/v1/Services?PageSize=100')
  for (const service of services as Json[]) {
    const base = `https://messaging.twilio.com/v1/Services/${service.sid}`
    const { phone_numbers = [] } = await twilio(s, 'GET', `${base}/PhoneNumbers?PageSize=1000`)
    const mine = open.filter(l => (phone_numbers as Json[]).some(n => n.sid === l.sid) && out[l.sid].state !== 'registered')
    if (!mine.length) continue
    const { compliance = [] } = await twilio(s, 'GET', `${base}/Compliance/Usa2p`)
    const status = (compliance as Json[]).map(c => c.campaign_status), why = (compliance as Json[]).flatMap(c => c.errors ?? []).map(e => e.description).filter(Boolean).join(' ')
    const next: PhoneTexting | null = status.includes('VERIFIED') ? { state: 'registered', message: 'Registered. US carriers accept its texts.', link: null }
      : status.some(v => v === 'PENDING' || v === 'IN_PROGRESS') ? { state: 'waiting', message: 'The registration is being reviewed. This usually takes up to a week.', link: `${REGISTER}campaigns` }
        : status.some(v => v === 'FAILED' || v === 'SUSPENDED') ? { state: 'refused', message: `The registration was turned down.${why ? ` ${why}` : ' Open it in Twilio to see why.'} Fix it and send it again.`, link: `${REGISTER}campaigns` } : null
    if (next) for (const l of mine) out[l.sid] = next
  }
  return out
}
export async function checkTexting(s: PhoneState) {
  const next = await readTexting(s)
  if (JSON.stringify(next) !== JSON.stringify(getSetting('phone_texting'))) setSetting('phone_texting', next)
}
/** Nothing left that could still change by itself. */
export const textingSettled = (s: PhoneState) => readyLines(s).every(l => ['registered', 'not_needed', 'cannot'].includes(textingOf()[l.sid]?.state))

// ---- What the screens show ----
export const choiceOf = (l: Line): PhoneChoice => ({ number: l.number, label: l.label ?? null, sms: can(l.original, 'sms'), voice: can(l.original, 'voice'), problem: l.goneAt ? `${formatPhone(l.number)} is not on your Twilio account any more` : null })
/** The default first, then in the order they came. */
export const inOrder = (s: PhoneState | null = getState()) => { const first = defaultLine(s); return first ? [first, ...readyLines(s).filter(l => l !== first)] : [] }
export async function phoneStatus(): Promise<PhoneStatus> {
  const s = getState(), ready = readyState() != null, texting = textingOf()
  let numbers: PhoneOwned[] = [], { problem } = health
  if (s && !ready && !busy) {
    try { numbers = await ownedNumbers() } catch (err) { problem ??= message(err) }
  }
  const first = defaultLine(s)
  return {
    connected: ready, accountName: s?.accountName ?? null, number: first?.number ?? null, numbers,
    lines: await Promise.all(inOrder(s).map(async l => ({
      ...choiceOf(l), sid: l.sid, isDefault: l.sid === first!.sid, texting: textingNow(l, texting[l.sid] ?? NOT_CHECKED), monthly: await monthlyPrice(s!, l), usedBy: usesOf(l.number),
      greeting: l.greeting ?? null, toVoicemail: !!l.toVoicemail, gone: !!l.goneAt, elsewhere: l.elsewhere ?? null,
    }))),
    ...getOptions(), lastSyncAt: health.lastSyncAt, problem, needsKey: health.needsKey,
  }
}
