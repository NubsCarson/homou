import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import type { Activity } from '../../shared/types.ts'
import { activities, aiRuns, db, notifications } from '../db/index.ts'
import { changed, currentActor } from '../lib/bus.ts'
import { byHundreds } from '../lib/parts.ts'

type Entry = Pick<Activity, 'type' | 'title'> & Partial<Pick<Activity, 'contactId' | 'companyId' | 'opportunityId' | 'meta' | 'createdAt'>>
/** Adds a line to the timeline, credited to whoever is acting right now. */
export function logActivity(entry: Entry) {
  const { actor, runId } = currentActor(), agentId = actor === 'agent' && runId && db.select({ id: aiRuns.agentId }).from(aiRuns).where(eq(aiRuns.id, runId)).get()?.id
  const row = db.insert(activities).values({ actor, ...entry, ...(agentId ? { meta: { ...entry.meta, agentId } } : {}) }).returning({ id: activities.id }).get()
  changed('activities', 'dashboard')
  return row
}

const QUICK = 5 * 60_000
/** What is different between two versions of a record, on one line. Several quick changes by the same hand share it, and what ends up as it was is no change. */
export function logChanges(entry: Entry, was: Record<string, unknown>, now: Record<string, unknown>) {
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  const fresh = Object.fromEntries([...new Set([...Object.keys(was), ...Object.keys(now)])].filter(k => !same(was[k], now[k])).map(k => [k, { from: was[k] ?? null, to: now[k] ?? null }]))
  if (!Object.keys(fresh).length) return
  const { id } = logActivity({ ...entry, meta: { changes: fresh } }), line = db.select().from(activities).where(eq(activities.id, id)).get()!
  const on = entry.opportunityId ? eq(activities.opportunityId, entry.opportunityId) : entry.contactId ? eq(activities.contactId, entry.contactId) : eq(activities.companyId, entry.companyId!)
  const before = db.select().from(activities).where(and(eq(activities.type, entry.type), gt(activities.createdAt, Date.now() - QUICK), eq(activities.actor, line.actor), sql`${activities.id} <> ${id}`, on)).orderBy(desc(activities.createdAt)).limit(1).get()
  if (!before || before.meta.agentId !== line.meta.agentId) return
  const all = { ...before.meta.changes as typeof fresh }
  for (const [k, c] of Object.entries(fresh)) all[k] = { from: all[k] ? all[k].from : c.from, to: c.to }
  const changes = Object.fromEntries(Object.entries(all).filter(([, c]) => !same(c.from, c.to)))
  db.delete(activities).where(eq(activities.id, before.id)).run()
  if (Object.keys(changes).length) db.update(activities).set({ meta: { ...line.meta, changes } }).where(eq(activities.id, id)).run()
  else db.delete(activities).where(eq(activities.id, id)).run()
}

/** The same for thousands of people at once. */
export function logMany(entries: Entry[]) {
  const { actor } = currentActor()
  byHundreds(entries, some => db.insert(activities).values(some.map(e => ({ actor, ...e }))).run())
  if (entries.length) changed('activities', 'dashboard')
}

/** Deleting something also takes its lines out of the timeline: they would show what was removed, or link to nothing. */
export function forgetActivity(types: string[], key: 'noteId' | 'appointmentId' | 'messageId', id: string) {
  db.delete(activities).where(and(inArray(activities.type, types), sql`json_extract(${activities.meta}, ${`$.${key}`}) = ${id}`)).run()
  changed('activities')
}

/** What can come in by the dozen, such as everything that happened during a night asleep. Past a few, one line stands for all of them. */
const GROUPS = {
  messages: { say: (n: number) => `${n} people wrote to you`, link: '/conversations?view=unread' },
  answers: { say: (n: number) => `${n} good answers to your emails`, link: '/conversations?channel=campaign' },
  sign_ups: { say: (n: number) => `${n} people signed up for texts`, link: '/contacts' },
  bookings: { say: (n: number) => `${n} changes to your bookings`, link: '/calendar' },
  calls: { say: (n: number) => `${n} missed calls`, link: '/conversations?channel=call' },
  sign_in: { say: (n: number) => `${n} accounts need you to sign in again`, link: '/workflows?tab=mailboxes' },
}
type GroupName = keyof typeof GROUPS
const TOGETHER = 10 * 60_000, FEW = 3
/** The unread lines of a group, by what they are about. `all` is the one line that took their place. */
type Lately = { at: number; lines: Map<string, { id: string; who: string }>; all: string | null }
const lately = new Map<GroupName, Lately>()
const unread = (id: string | null) => !!id && !!db.select({ id: notifications.id }).from(notifications).where(and(eq(notifications.id, id), isNull(notifications.readAt))).get()
function recent(group: GroupName): Lately {
  const g = lately.get(group), now = Date.now()
  if (g && Math.abs(now - g.at) < TOGETHER && (!g.all || unread(g.all))) { if (!g.all) for (const [link, { id }] of g.lines) if (!unread(id)) g.lines.delete(link); return g }
  const fresh: Lately = { at: now, lines: new Map(), all: null }
  lately.set(group, fresh)
  return fresh
}
const everyone = (names: string[]) => { const known = [...new Set(names.filter(Boolean))]; return known.length > 4 ? `${known.slice(0, 3).join(', ')} and ${known.length - 3} more` : known.join(', ') }
const summed = (group: GroupName, g: Lately) => ({ title: GROUPS[group].say(g.lines.size), body: everyone([...g.lines.values()].map(l => l.who)), createdAt: Date.now() })
/** `group`: the same thing about the same record is one line, and many of them become one. `who` is named in that one. */
export function notify(title: string, { group, who = '', ...opts }: { body?: string; link?: string; group?: GroupName; who?: string } = {}) {
  const add = (values: typeof notifications.$inferInsert) => db.insert(notifications).values(values).returning({ id: notifications.id }).get().id
  if (!group || !opts.link) add({ title, ...opts })
  else {
    // Booked and then moved are two pieces of news, and accounts share a link. Two texts from the same person are one.
    const g = recent(group), key = group === 'bookings' || group === 'sign_in' ? `${opts.link} ${title}` : opts.link, before = g.lines.get(key)
    g.at = Date.now()
    if (g.all) { g.lines.set(key, { id: '', who }); db.update(notifications).set(summed(group, g)).where(eq(notifications.id, g.all)).run() }
    else if (before) db.update(notifications).set({ title, body: opts.body ?? null, createdAt: g.at }).where(eq(notifications.id, before.id)).run()
    else if (g.lines.size < FEW) g.lines.set(key, { id: add({ title, ...opts }), who })
    else {
      db.delete(notifications).where(inArray(notifications.id, [...g.lines.values()].map(l => l.id))).run()
      g.lines.set(key, { id: '', who })
      g.all = add({ ...summed(group, g), link: GROUPS[group].link })
    }
  }
  changed('notifications')
}
/** Takes a line out of its group, because there is something better to say about it. Returns what it said, or null when there was none. */
export function takeBack(group: GroupName, link: string): { body: string | null } | null {
  const g = recent(group), line = g.lines.get(link)
  if (!line) return null
  g.lines.delete(link)
  if (!g.all) return db.delete(notifications).where(eq(notifications.id, line.id)).returning({ body: notifications.body }).get() ?? null
  if (g.lines.size) db.update(notifications).set(summed(group, g)).where(eq(notifications.id, g.all)).run()
  else { db.delete(notifications).where(eq(notifications.id, g.all)).run(); g.all = null }
  return { body: null }
}
/** What it was about has been dealt with, so the bell has nothing new to say about it. */
export function markSeen(link: string) {
  if (db.update(notifications).set({ readAt: Date.now() }).where(and(eq(notifications.link, link), isNull(notifications.readAt))).run().changes) changed('notifications')
}
