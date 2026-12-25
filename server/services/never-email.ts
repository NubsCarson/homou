import { asc, desc, eq, sql } from 'drizzle-orm'
import type { Blocked } from '../../shared/campaigns.ts'
import { activities, blocklist, db, messages } from '../db/index.ts'
import { changed } from '../lib/bus.ts'
import { AppError } from '../lib/errors.ts'

/** Addresses and whole domains that nothing automatic writes to, neither an automation nor an agent. Whoever is in the middle of one is passed over at their next email. */
export const domainOf = (email: string | null | undefined) => email?.split('@')[1]?.toLowerCase() ?? ''
export const BLOCKED: Record<Blocked['reason'], string> = { manual: 'On your never-email list', unsubscribed: 'Unsubscribed before', bounced: 'An email to them bounced before' }
/** What the list may call this address: itself, its domain, or the domain above that. */
export const namesFor = (email: string) => { const parts = domainOf(email).split('.'); return [email, ...parts.map((_, i) => parts.slice(i).join('.')).filter(d => d.includes('.'))] }
const askReason = () => db.select({ reason: blocklist.reason }).from(blocklist).where(sql`${blocklist.value} in (select value from json_each(${sql.placeholder('names')}))`).orderBy(sql`${blocklist.reason} = 'unsubscribed' desc`).limit(1).prepare()
/** Asked for everyone in a file, so it is only put together once. Not before it is needed: nearly everything loads this file, also right after an update. */
let reasonFor: ReturnType<typeof askReason> | undefined
export const blockedAs = (email: string): Blocked['reason'] | null => (reasonFor ??= askReason()).get({ names: JSON.stringify(namesFor(email)) })?.reason ?? null
const JUST = 86_400_000
/** Why nothing automatic may go to this address right now, or null. Whoever just wrote or booked themself gets their answer, but never after they unsubscribed. */
export function neverEmail(contactId: string, address: string): Blocked['reason'] | null {
  const why = blockedAs(address), since = Date.now() - JUST
  if (!why || why === 'unsubscribed') return why
  return db.get(sql`select 1 from ${messages} where ${messages.contactId} = ${contactId} and ${messages.channel} = 'email' and ${messages.direction} = 'in' and lower(${messages.fromAddress}) = ${address.toLowerCase()} and ${messages.createdAt} > ${since}
    union all select 1 from ${activities} where ${activities.contactId} = ${contactId} and ${activities.actor} = 'contact' and ${activities.type} in ('appointment_booked', 'appointment_moved') and ${activities.createdAt} > ${since} limit 1`) ? null : why
}

export const listBlocked = (): Blocked[] => db.select().from(blocklist).orderBy(desc(blocklist.createdAt), asc(blocklist.value)).all()
const blockable = (value: string) => value.trim().toLowerCase().replace(/^(https?:\/\/(www\.)?|www\.|@)|\/.*$/g, '')
export function block(values: string[], reason: Blocked['reason'] = 'manual') {
  const good = [...new Set(values.map(blockable))].filter(v => /^([^\s@]+@)?[\p{L}\d-]+(\.[\p{L}\d-]+)+$/u.test(v))
  if (!good.length) throw new AppError('Give an email address, or a domain such as example.com')
  db.transaction(() => { for (const value of good) db.insert(blocklist).values({ value, reason }).onConflictDoUpdate({ target: blocklist.value, set: { reason }, setWhere: sql`excluded.reason = 'unsubscribed'` }).run() })
  changed('workflows')
}
export function unblock(id: string) { db.delete(blocklist).where(eq(blocklist.id, id)).run(); changed('workflows') }
