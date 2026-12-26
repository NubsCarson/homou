import fs from 'node:fs'
import path from 'node:path'
import { and, desc, eq, gt, inArray, isNull, lt, ne } from 'drizzle-orm'
import { db, links, memberLogins, sessions, signInSteps, signInTries, sqlite } from '../db/index.ts'
import { FIRST_ID } from '../../shared/team.ts'
import { teamAddress } from '../lib/address.ts'
import { asCrm, changed } from '../lib/bus.ts'
import type { Visitor } from '../lib/door.ts'
import { AppError } from '../lib/errors.ts'
import { DATA_DIR, PORT } from '../lib/paths.ts'
import { normalizeEmail } from '../lib/phone.ts'
import { getAccount, getSetting, setSecret } from '../lib/settings.ts'
import { notify } from './activity.ts'
import { note } from './audit.ts'
import { memberOf, savePerson, team, type Person } from './members.ts'
import { checkCode, checkPassword, fingerprint, hashPassword, knownBrowser, linkWorks, newCodeApp, newKnown, newLink, newRecoveryCodes, newSession, newStep, newToken, provedLately, startTry, stepWorks, takeLink, tryKeys, tryWorked, weakPassword, type Tries } from './sign-in.ts'

/**
 * Getting in, with the rows it needs. The rules themselves are in sign-in.ts. The tables are closed to everybody, so they are only read during a change, which sees
 * everything, or as the CRM.
 */
export type From = { door: 'home' | 'team'; ip: string | null; device: string | null; /** What the browser kept from the last time somebody signed in with it. */ known?: string }
/** What the browser gets: the session, and a mark that this person signed in here before. */
export type Entry = { token: string; known: string }
const MINUTE = 60_000, DAY = 86_400_000

/** "Chrome on Windows", for the list of devices. */
export function deviceOf(agent: string | undefined): string | null {
  const find = (names: [RegExp, string][]) => names.find(([is]) => is.test(agent ?? ''))?.[1]
  const browser = find([[/Edg/, 'Edge'], [/OPR\//, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Electron|Homou/, 'The Homou app'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']])
  const system = find([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'Mac'], [/CrOS/, 'Chromebook'], [/Linux/, 'Linux']])
  return browser && system ? `${browser} on ${system}` : browser ?? system ?? null
}

const loginOf = (id: string) => db.select().from(memberLogins).where(eq(memberLogins.memberId, id)).get()
const saveLogin = (memberId: string, patch: Partial<typeof memberLogins.$inferInsert>) => db.insert(memberLogins).values({ memberId, ...patch }).onConflictDoUpdate({ target: memberLogins.memberId, set: patch }).run()
/** Browsers somebody signed in with before are known by a mark only this CRM can make. */
function browserKey(): string {
  const known = getSetting<string>('sign_in_key')
  if (known) return known
  const key = newToken()
  setSecret('sign_in_key', key)
  return key
}

/** One more try, written down before anything is looked at. Throws while it has to wait. Call what comes back when it was right, or when nothing was looked at after all. */
function countTry(keys: string[]) {
  const rows = () => db.select().from(signInTries).where(inArray(signInTries.key, keys)).all(), keep = (all: Tries[]) => { for (const r of all) db.insert(signInTries).values(r).onConflictDoUpdate({ target: signInTries.key, set: r }).run() }
  const { wait, rows: next } = startTry(keys, rows()), minutes = Math.ceil(wait / MINUTE)
  if (wait) throw new AppError(`Too many wrong tries. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.${keys.length > 1 ? ' A browser you signed in with before does not have to wait.' : ''}`, { status: 429, code: 'wait', data: { until: Date.now() + wait } })
  keep(next)
  return (whole: boolean) => keep(tryWorked(rows(), whole))
}
const keysFor = (email: string, person: Person | null, from: From) => tryKeys(email, from.ip, person && knownBrowser(browserKey(), person.id, from.known))
/** Whether it is theirs. It takes as long when there is no such person. */
async function isTheirs(person: Person | null, typed: string, done: (whole: boolean) => void): Promise<boolean> {
  const kept = person ? loginOf(person.id)?.password ?? null : null
  try { return await checkPassword(typed, kept) && kept === loginOf(person!.id)?.password } catch (err) { done(false); throw err }
}

function begin(person: Person, from: From): Entry {
  const { token, row } = newSession(person.id, { device: from.device, ip: from.ip }), now = Date.now()
  // Nobody gets in with these any more, so nothing has to be kept of them.
  db.delete(sessions).where(lt(sessions.endsAt, now)).run()
  db.delete(signInSteps).where(lt(signInSteps.expiresAt, now)).run()
  db.delete(signInTries).where(lt(signInTries.at, now - DAY)).run()
  db.insert(sessions).values(row).run()
  changed('team')
  return { token, known: newKnown(browserKey(), person.id) }
}

/** `step`: the password was right, and the six digits are still to come. */
export async function enter(email: string, password: string, from: From): Promise<Entry | { step: string }> {
  const mail = normalizeEmail(email), person = mail ? team().find(p => normalizeEmail(p.email) === mail) ?? null : null, done = countTry(keysFor(email, person, from))
  if (!await isTheirs(person, password, done)) {
    note('wrong_password', { memberId: person?.id ?? null, door: from.door, ip: from.ip })
    throw new AppError('That email and password do not go together', { status: 401, code: 'wrong' })
  }
  const now = memberOf(person!.id)
  if (now?.status !== 'active') { done(false); throw new AppError('You cannot sign in right now. Ask whoever runs your team.', { status: 403, code: 'paused' }) }
  // Whoever knows the password must not be the one who sets up the digits. A link does that, and with it they come first.
  if (needsCode() && !loginOf(now.id)?.totp) { done(false); throw new AppError(`A password alone lets nobody in here, and your six digits are not set up yet. ${now.id === FIRST_ID ? 'Open Homou on the computer the CRM was put online from and choose "Choose a new password". The link there sets up both.' : 'Ask whoever runs your team for a new link. It sets up both.'}`, { status: 403, code: 'no_code' }) }
  if (loginOf(now.id)?.totp) {
    done(false)
    const { token, row } = newStep(now.id)
    db.insert(signInSteps).values(row).run()
    return { step: token }
  }
  done(true)
  note('signed_in', { memberId: now.id, door: from.door, ip: from.ip, detail: { device: from.device } })
  return begin(now, from)
}
export function enterCode(step: string | undefined, code: string, from: From): Entry {
  const id = fingerprint(step ?? ''), row = db.select().from(signInSteps).where(eq(signInSteps.id, id)).get(), person = memberOf(row?.memberId)
  if (row?.kind !== 'code' || !stepWorks(row as Parameters<typeof stepWorks>[0]) || person?.status !== 'active') throw new AppError('That took too long. Type your password once more.', { status: 401, code: 'start_over' })
  const done = countTry(keysFor(person.email ?? '', person, from))
  db.update(signInSteps).set({ tries: row.tries + 1 }).where(eq(signInSteps.id, id)).run()
  const right = checkCode(loginOf(person.id)!, code)
  if (!right) {
    note('wrong_code', { memberId: person.id, door: from.door, ip: from.ip })
    throw new AppError('That code is not right. Your app shows a new one every 30 seconds.', { status: 401, code: 'wrong' })
  }
  saveLogin(person.id, right)
  db.delete(signInSteps).where(eq(signInSteps.id, id)).run()
  done(true)
  note('signed_in', { memberId: person.id, door: from.door, ip: from.ip, detail: { device: from.device, ...('recovery' in right && { spare: right.recovery.length }) } })
  return begin(person, from)
}
export function leaveHere(token: string | undefined) {
  const row = token && db.delete(sessions).where(eq(sessions.id, fingerprint(token))).returning({ memberId: sessions.memberId }).get()
  if (!row) return
  note('signed_out', { memberId: row.memberId })
  changed('team')
}

// ---- Links ----

/** Whom a link is for, as long as it works. Nothing is used up. */
function linkFor(token: string) {
  const link = db.select().from(links).where(eq(links.tokenHash, fingerprint(token))).get(), person = memberOf(link?.memberId), by = memberOf(link?.byId)
  if (linkWorks(link, person ?? undefined, by ?? undefined)) return { link, person: person!, by: by! }
  throw used(by)
}
const used = (by: Person | null) => new AppError(`This link does not work any more. Ask ${by?.name || 'whoever sent it to you'} for a new one.`, { status: 410, code: 'used', data: { by: by?.name || null } })
/** `email`: what they sign in with from then on. Null: nobody said yet, so they do. */
export function lookAtLink(token: string) {
  const { link, person } = linkFor(token)
  return { kind: link.kind, name: person.name, business: getAccount().businessName, email: person.email }
}
/** Whether this email is somebody's already, the first person's included. */
export const emailTaken = (email: string, but?: string) => team().some(p => p.id !== but && normalizeEmail(p.email) === email)

export async function acceptLink(token: string, password: string, typed: string | undefined, from: From): Promise<Entry> {
  const { person: before } = linkFor(token), email = before.email ?? normalizeEmail(typed)
  if (!email) throw new AppError('Type your email. You sign in with it from now on.')
  if (emailTaken(email, before.id)) throw new AppError('Somebody in this team has that email address already', { status: 409, code: 'duplicate' })
  const weak = weakPassword(password, [before.name, email, getAccount().businessName])
  if (weak) throw new AppError(weak, { code: 'weak' })
  const hash = await hashPassword(password)
  return db.transaction(() => {
    // Meanwhile it may have been used or taken back.
    const { link, person, by } = linkFor(token), first = link.kind === 'invite'
    if (!takeLink((sql, ...values) => sqlite.prepare(sql).get(...values), token)) throw used(by)
    fs.rmSync(WAY_BACK, { force: true })
    // Whoever needs a new password may have lost the phone too.
    saveLogin(person.id, { password: hash, passwordAt: Date.now(), totp: null, totpLast: null, recovery: [] })
    db.delete(sessions).where(eq(sessions.memberId, person.id)).run()
    const now = savePerson(person.id, { ...(!person.email && { email }), ...(first && { status: 'active' as const, joinedAt: Date.now() }) })
    note(first ? 'joined' : 'password_changed', { memberId: now.id, door: from.door, ip: from.ip, detail: { device: from.device, link: true } })
    if (first && by.id !== now.id) notify(`${now.name} joined your team`, { to: [by.id], body: [from.device, 'If that was somebody else, say so in their details.'].filter(Boolean).join('. '), link: `/settings/team?person=${now.id}` })
    return begin(now, from)
  })
}

/**
 * The first person lost the password. Nobody else can give them a link, but whoever can open the folder with the data has all of it anyway. So the way in is a file in
 * there, and only the door of this computer writes it (routes/in.ts). `scripts/sign-in-link.mjs` prints the same link, for a server without such a door.
 */
export function linkForFirst(address = `http://localhost:${PORT}`): string {
  endLinks(FIRST_ID)
  const { token, row } = newLink('reset', FIRST_ID, FIRST_ID)
  db.insert(links).values(row).run()
  note('link_made', { memberId: FIRST_ID, about: FIRST_ID })
  return `${address}/join#${token}`
}
const WAY_BACK = path.join(DATA_DIR, 'sign-in-again.html')
export function writeWayBack(): string {
  fs.writeFileSync(WAY_BACK, `<!doctype html><meta charset="utf-8"><title>Sign in again</title><meta http-equiv="refresh" content="0;url=${linkForFirst()}">`, { mode: 0o600 })
  return WAY_BACK
}

// ---- Yourself ----

const askAgain = () => new AppError('Type your password once more', { status: 403, code: 'prove' })
/** Whoever sits at the computer itself has not signed in, and nothing more can be asked of them. */
const atHome = (v: Visitor) => v.sessionId === null
const sessionOf = (v: Visitor) => asCrm(() => db.select().from(sessions).where(eq(sessions.id, v.sessionId!)).get())
/** For what somebody could do quickly at a computer that was left open: roles, links, the password itself. The screen asks and tries again. */
export function assertProved(v: Visitor) {
  if (atHome(v)) return
  const session = sessionOf(v)
  if (!session || !provedLately(session)) throw askAgain()
}
export async function prove(v: Visitor, password: string, from: From) {
  if (atHome(v)) return
  const done = countTry(keysFor(v.person.email ?? '', v.person, from))
  if (!await isTheirs(v.person, password, done)) { note('wrong_password', { memberId: v.person.id, door: from.door, ip: from.ip }); throw new AppError('That is not your password', { status: 401, code: 'wrong' }) }
  done(false)
  db.update(sessions).set({ provedAt: Date.now() }).where(eq(sessions.id, v.sessionId!)).run()
}
const about = (p: Person) => [p.name, p.email, getAccount().businessName]
export async function setPassword(v: Visitor, { old, password }: { old?: string; password: string }, from: From) {
  if (old !== undefined) await prove(v, old, from)
  assertProved(v)
  if (!v.person.email) throw new AppError('Add your email first. You sign in with it.')
  const weak = weakPassword(password, about(v.person))
  if (weak) throw new AppError(weak, { code: 'weak' })
  saveLogin(v.person.id, { password: await hashPassword(password), passwordAt: Date.now() })
  endOthers(v)
  note('password_changed', { memberId: v.person.id })
  changed('me', 'team')
}
/** Whether somebody could sign in at all. */
export const hasPassword = (id: string) => asCrm(() => !!loginOf(id)?.password)
export const hasCode = (id: string) => asCrm(() => !!loginOf(id)?.totp)
/** Once the CRM can be opened from other computers, signing in takes the six digits too, for everybody. */
export const needsCode = () => !!teamAddress()

/** Without a code: what the app on the phone needs, kept for a quarter of an hour. With one it counts from then on. */
export function codeApp(v: Visitor, code: string | undefined): { secret: string; link: string } | { codes: string[] } {
  assertProved(v)
  const id = `setup:${v.person.id}`
  if (code === undefined) {
    const app = newCodeApp(getAccount().businessName || 'Homou', v.person.email ?? v.person.name), row = { data: { secret: app.secret }, expiresAt: Date.now() + 15 * MINUTE }
    db.insert(signInSteps).values({ id, memberId: v.person.id, kind: 'code', ...row }).onConflictDoUpdate({ target: signInSteps.id, set: row }).run()
    return app
  }
  const row = db.select().from(signInSteps).where(and(eq(signInSteps.id, id), gt(signInSteps.expiresAt, Date.now()))).get(), totp = (row?.data as { secret: string } | undefined)?.secret
  if (!totp) throw new AppError('That took too long. Start again.', { code: 'start_over' })
  const right = checkCode({ totp, totpLast: null, recovery: [] }, code)
  if (!right) throw new AppError('That code is not right. Your app shows a new one every 30 seconds.', { code: 'wrong' })
  const { codes, kept } = newRecoveryCodes()
  saveLogin(v.person.id, { totp, recovery: kept, ...right })
  db.delete(signInSteps).where(eq(signInSteps.id, id)).run()
  note('code_on', { memberId: v.person.id })
  changed('me', 'team')
  return { codes }
}
export function codeOff(v: Visitor) {
  assertProved(v)
  if (needsCode()) throw new AppError('Everybody needs the code while the CRM can be opened from other computers')
  saveLogin(v.person.id, { totp: null, totpLast: null, recovery: [] })
  note('code_off', { memberId: v.person.id })
  changed('me', 'team')
}

export const devices = (v: Visitor) => asCrm(() => db.select().from(sessions).where(and(eq(sessions.memberId, v.person.id), gt(sessions.endsAt, Date.now()), gt(sessions.seenAt, Date.now() - 14 * DAY))).orderBy(desc(sessions.seenAt)).all()
  .map(s => ({ id: s.id, device: s.device, seenAt: s.seenAt, here: s.id === v.sessionId })))
/** Every other place somebody is signed in. */
function endOthers(v: Visitor) { return db.delete(sessions).where(and(eq(sessions.memberId, v.person.id), v.sessionId ? ne(sessions.id, v.sessionId) : undefined)).run().changes }
export function endDevice(v: Visitor, id: string) {
  if (id === 'others') endOthers(v); else db.delete(sessions).where(and(eq(sessions.id, id), eq(sessions.memberId, v.person.id))).run()
  note('signed_out', { memberId: v.person.id, detail: { device: true } })
  changed('me', 'team')
}

/** Out everywhere at once. `forGood`: the password goes too, so only a new link lets them in. */
export function throwOut(id: string, forGood = false) {
  db.delete(sessions).where(eq(sessions.memberId, id)).run()
  db.delete(signInSteps).where(eq(signInSteps.memberId, id)).run()
  if (forGood) { db.delete(memberLogins).where(eq(memberLogins.memberId, id)).run(); endLinks(id) }
}
export const endLinks = (id: string) => db.update(links).set({ revokedAt: Date.now() }).where(and(eq(links.memberId, id), isNull(links.usedAt), isNull(links.revokedAt))).run().changes
