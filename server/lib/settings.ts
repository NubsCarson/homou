import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { eq, like, sql } from 'drizzle-orm'
import { COMPANIES, COMPANY, type CompanyKey } from '../../shared/models.ts'
import type { AccountSettings } from '../../shared/types.ts'
import { db, settings } from '../db/index.ts'
import { notify } from '../services/activity.ts'
import { changed } from './bus.ts'
import { DATA_DIR } from './paths.ts'

const KEY_FILE = path.join(DATA_DIR, '.key')
if (!fs.existsSync(KEY_FILE)) fs.writeFileSync(KEY_FILE, randomBytes(32), { mode: 0o600 })
const key = fs.readFileSync(KEY_FILE)

function encrypt(plain: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}
function decrypt(packed: string) {
  const raw = Buffer.from(packed, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
  decipher.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
}

/** Read all the time, so it is only put together once. */
const readSetting = db.select().from(settings).where(eq(settings.key, sql.placeholder('name'))).prepare()
export function getSetting<T>(name: string): T | null {
  const row = readSetting.get({ name })
  if (!row || row.value == null) return null
  return (row.secret ? JSON.parse(decrypt(row.value as string)) : row.value) as T
}
/** Every per-screen choice at once, by its short name. */
export const allPrefs = () => Object.fromEntries(db.select().from(settings).where(like(settings.key, 'pref_%')).all().map(row => [row.key.slice(5), row.value]))
function write(name: string, value: unknown, secret: boolean) {
  const stored = secret ? encrypt(JSON.stringify(value)) : value
  db.insert(settings).values({ key: name, value: stored, secret }).onConflictDoUpdate({ target: settings.key, set: { value: stored, secret, updatedAt: Date.now() } }).run()
  changed('settings', 'connections')
}
export const setSetting = (name: string, value: unknown) => write(name, value, false)
/** Encrypted at rest. Never return a secret from an API route. */
export const setSecret = (name: string, value: unknown) => write(name, value, true)
export function removeSetting(name: string) {
  db.delete(settings).where(eq(settings.key, name)).run()
  changed('settings', 'connections')
}

/**
 * Runs once at the start. A database that came back without its .key file holds secrets nobody can read. They are forgotten,
 * so everything can be connected again.
 */
export function forgetLostSecrets() {
  const lost = db.select().from(settings).where(eq(settings.secret, true)).all().filter(row => { try { decrypt(row.value as string); return false } catch { return true } }).map(row => row.key)
  if (!lost.length) return
  for (const name of lost) removeSetting(name)
  const ais = COMPANIES.filter(c => lost.includes(`ai_key_${c}`) || lost.includes(`ai_plan_${c}`))
  const what = [lost.includes('phone') && 'Twilio', lost.some(name => name.startsWith('google')) && 'Google', lost.includes('ai_key') && 'Claude', ...ais.map(c => COMPANY[c].name), lost.includes('cloud') && 'Cloudflare', lost.includes('github_token') && 'GitHub'].filter(Boolean)
  // Practice mode would quietly swallow what used to go out for real.
  if (lost.includes('phone') || lost.includes('google_tokens')) setSetting('practice_mode', false)
  if (lost.includes('ai_key')) setSetting('ai', { ...getSetting<object>('ai'), mode: null, keyHint: null })
  if (ais.length) { const all = getSetting<{ companies: object }>('ai_companies'); setSetting('ai_companies', { ...all, companies: Object.fromEntries(Object.entries(all?.companies ?? {}).filter(([c]) => !ais.includes(c as CompanyKey))) }) }
  notify(`Connect ${what.join(' and ')} again`, { body: 'The saved sign-ins cannot be read, because the hidden .key file that belongs to this data is missing.', link: '/settings/connections' })
}

const ACCOUNT_DEFAULTS: AccountSettings = {
  businessName: '', ownerName: '', ownerEmail: '', ownerPhone: '', website: '', address: '',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, currency: 'USD', emailSignature: '', aboutBusiness: '', aiVoice: '',
}
export const getAccount = (): AccountSettings => ({ ...ACCOUNT_DEFAULTS, ...getSetting<Partial<AccountSettings>>('account') })
export const setAccount = (patch: Partial<AccountSettings>) => setSetting('account', { ...getAccount(), ...patch })
