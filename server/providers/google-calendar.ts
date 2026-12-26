import { createHash } from 'node:crypto'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { and, eq, gt, inArray, isNotNull, isNull, lt, notInArray, or, sql } from 'drizzle-orm'
import { isMeetLink, MEET, waitsForMeet, type GoogleCalendar, type GoogleCalendarView } from '../../shared/booking.ts'
import { eventIdFor, eventIsBusy, eventTimes, type EventTimes } from '../../shared/slots.ts'
import type { Appointment, Dnd } from '../../shared/types.ts'
import { appointments, calendars, db, googleCalendars, googleEvents, withDeleted } from '../db/index.ts'
import { FIRST_ID } from '../../shared/team.ts'
import { changed, currentActor, runAs, type CrmEvent } from '../lib/bus.ts'
import { notFound } from '../lib/errors.ts'
import { getAccount, getSetting, setSetting } from '../lib/settings.ts'
import { notify as tellOwner } from '../services/activity.ts'
import { guestEmail, guestNote } from '../services/booking.ts'
import { accountOwners, changeHeld, findAppointment, getCalendar, listGoogleCalendars, MAIN_CALENDAR, updateAppointment, whereFor, type AppointmentInput } from '../services/calendars.ts'
import { findContact } from '../services/contacts.ts'
import { mailboxOf } from '../services/mailboxes.ts'
import { alone, memberOf, nameOf, team } from '../services/members.ts'
import { htmlToText } from '../services/messages.ts'
import { accountIds, calendarAccounts, call, CALENDAR_LIST, GoogleError, inAccount, MAIN, mainAccount, patchState, state, urls, type GoogleState } from './google-auth.ts'

const DAY = 86_400_000
const DEAD: Appointment['status'][] = ['cancelled', 'invalid']
type GoogleCalendarEvent = Omit<EventTimes, 'attendees'> & {
  summary?: string; description?: string; location?: string; hangoutLink?: string; htmlLink?: string
  organizer?: { self?: boolean }
  conferenceData?: { createRequest?: { status?: { statusCode?: 'pending' | 'success' | 'failure' } } }
  attendees?: { email: string; self?: boolean; resource?: boolean; responseStatus?: string }[]
  extendedProperties?: { private?: { crmNotes?: string } }
}
/** How Google is getting on with the link that was asked for. */
const linkOf = (e: GoogleCalendarEvent) => e.conferenceData?.createRequest?.status?.statusCode
const guestsOf = (e: GoogleCalendarEvent) => (e.attendees ?? []).filter(p => !p.self && !p.resource)

function appointmentFor(eventId: string) {
  const hex = /^crm([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(eventId)
  return withDeleted(() => db.select().from(appointments).where(or(eq(appointments.googleEventId, eventId), hex ? eq(appointments.id, hex.slice(1).join('-')) : undefined)).get())
}

/** Only one calendar job per account at a time, so reading from Google never crosses a change on its way there. */
const lines = new Map<string, Promise<unknown>>()
function inTurn(account: string, job: () => Promise<unknown>) {
  // Appointments and what Google still has to hear are kept in one place, whichever account they are about.
  const mine = (lines.get(account) ?? Promise.resolve()).then(() => inAccount(MAIN, job))
  lines.set(account, mine.catch(() => {}))
  return mine
}
export const calendarIdle = (account?: string) => (account ? lines.get(account) ?? Promise.resolve() : Promise.all(lines.values()))

/** Notes which appointments Google needs to hear about. Changes that came from Google are not sent back. */
export const watchAppointments = (e: CrmEvent) => inAccount(MAIN, () => {
  if (!e.appointmentId || !e.type.startsWith('appointment.') || e.actor === 'sync' || !calendarAccounts().length) return
  // Whoever booked is only invited once their request is accepted.
  const accepted = e.type === 'appointment.status_changed' && e.data.from === 'unconfirmed' && e.data.to === 'confirmed' && isBooking(findAppointment(e.appointmentId))
  // Marking someone as showed or no-show changes nothing in Google.
  if (e.type === 'appointment.status_changed' && !e.data.deleted && !accepted && DEAD.includes(e.data.from) === DEAD.includes(e.data.to)) return
  // Noted down for somebody who was deleted. It is off already, and what still has to be taken off stays in line.
  if (!e.data.deleted && !findAppointment(e.appointmentId)) return
  if (e.data.given) leaveOld(e.appointmentId)
  queue({ id: e.appointmentId, ...(accepted && { tell: true }), ...(e.data.deleted && { deletedEventId: e.data.googleEventId ?? eventIdFor(e.appointmentId), calendar: e.data.googleCalendarId ?? undefined, tell: isBooking(e.data as Appointment), quiet: noEmail(e.data.dnd) }), ...(e.data.quiet && { quiet: true }), ...(e.data.place && { place: true }) })
  for (const account of calendarAccounts()) inTurn(account, () => sendChanges(account)).catch(() => { /* Stays in the outbox, and the next check reports the problem. */ })
})
/** Somebody else of the team has it now. It goes out of the calendar it was in, and what follows puts it into theirs. */
function leaveOld(id: string) {
  const a = findAppointment(id)!, old = a.googleCalendarId ?? MAIN_CALENDAR, home = homeFor(a)
  if (a.googleEventId && home?.id === old) return
  // Without a calendar to go to, Google has no new invitation for the guest. Then it does not cancel the old one either, and the CRM writes to them.
  if (a.googleEventId) queue({ id, moved: true, deletedEventId: a.googleEventId, calendar: old, tell: isBooking(a), quiet: !home || noEmail(findContact(a.contactId)?.dnd) })
  // Given back before Google heard of it: there it is still where it was.
  const { outbox } = state(), back = home && (outbox as Job[]).find(o => o.moved && o.id === id && o.calendar === home.id)
  if (back) patchState({ outbox: outbox.filter(o => o !== back) })
  if (back || a.googleEventId) db.update(appointments).set({ googleEventId: back?.deletedEventId ?? null, googleCalendarId: back && !inMain(home!) ? home!.id : null, syncError: null, /* The link to join goes with its event, and the next one brings a new one. A room of their own is not such a link. */ ...(!back && isMeetLink(a.location) && a.location !== whereFor(getCalendar(a.calendarId), a.assignedId) && { location: MEET }) }).where(eq(appointments.id, id)).run()
}
/** Booked by the person themselves on the public page. They expect Google's invitation, whatever is set for the ones you book. */
const isBooking = (a: Pick<Appointment, 'source'> | null) => a?.source === 'booking'

// ---- Which calendar ----

const listed = (id: string | null | undefined) => (id ? db.select().from(googleCalendars).where(eq(googleCalendars.id, id)).get() : undefined)
/** The account's own calendar is there from the start, also when Google was not asked to list the others. */
function primaryOf(account: string): GoogleCalendar {
  const { email } = inAccount(account, state)
  return (account === MAIN ? listed(MAIN_CALENDAR) : db.select().from(googleCalendars).where(and(eq(googleCalendars.accountId, account), eq(googleCalendars.primary, true))).get())
    ?? db.insert(googleCalendars).values({ id: account === MAIN ? MAIN_CALENDAR : `${account}/${email}`, accountId: account, calendarId: account === MAIN ? 'primary' : email!, name: email ?? 'Main calendar', primary: true, canWrite: true, on: true }).returning().get()
}
/**
 * Where the appointments of somebody go unless their type says otherwise: the calendar of the main account, or of the first one that shares its calendar. Out of their own
 * accounts, and for the first person also the team's. A teammate without a calendar uses the one the whole team shares, if the main account is the team's.
 */
export function homeCalendar(memberId: string | null = FIRST_ID): GoogleCalendar | undefined {
  const sharing = calendarAccounts(), main = mainAccount(), ownerOf = accountOwners(), who = memberId ?? FIRST_ID
  const own = sharing.filter(id => ownerOf(id) === who), shared = sharing.filter(id => ownerOf(id) === null)
  const from = alone() ? sharing : who === FIRST_ID ? sharing.filter(id => own.includes(id) || shared.includes(id)) : own.length ? own : shared.filter(id => id === main)
  const account = [main, memberOf(who)?.mailboxId].find(id => id && from.includes(id)) ?? from[0]
  return account ? primaryOf(account) : undefined
}
/** Where a new event of an appointment goes. What its type says only counts for whoever that calendar belongs to, and one of the team's for everybody. */
export function homeFor(a: Pick<Appointment, 'calendarId' | 'assignedId'>) {
  const said = listed(getCalendar(a.calendarId).googleCalendarId), whose = said && accountOwners()(said.accountId)
  return said && (alone() || whose === null || whose === (a.assignedId ?? FIRST_ID)) ? said : homeCalendar(a.assignedId)
}
/** Where an appointment's event is, or where a new one goes. */
const homeOf = (a: Appointment) =>
  (a.googleEventId ? listed(a.googleCalendarId ?? MAIN_CALENDAR) ?? homeCalendar(a.assignedId) : listed(a.googleCalendarId) ?? homeFor(a))
const inMain = (g: Pick<GoogleCalendar, 'id'>) => g.id === MAIN_CALENDAR
/** One request about the events of a calendar, signed in as the account it belongs to. */
const ask = <T = any>(g: GoogleCalendar, path: string, options?: Parameters<typeof call>[1]) =>
  inAccount(g.accountId, () => call<T>(`${inMain(g) ? urls.calendar : `${urls.calendars}/${encodeURIComponent(g.calendarId)}/events`}${path}`, options))

type Listed = { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; primary?: boolean; accessRole?: string; deleted?: boolean }
/** When each account was last asked which calendars it has. */
const lookedAt = new Map<string, number>()
/** Looks which calendars an account has now. Ones that are gone in Google go here too. */
async function findCalendars(account: string) {
  primaryOf(account)
  await inAccount(account, async () => {
    if (!state().scopes.includes(CALENDAR_LIST)) return
    const items: Listed[] = []
    for (let pageToken: string | undefined = ''; pageToken !== undefined;) {
      const page: { items?: Listed[]; nextPageToken?: string } = await call(`${urls.calendarList}?${new URLSearchParams({ maxResults: '250', ...(pageToken && { pageToken }) })}`)
      items.push(...page.items ?? [])
      pageToken = page.nextPageToken
    }
    // It may have stopped sharing its calendar while Google was answering.
    if (!calendarAccounts().includes(account)) return
    const seen = new Set<string>()
    for (const c of items) if (!c.deleted) {
      const id = account === MAIN && c.primary ? MAIN_CALENDAR : `${account}/${c.id}`
      const values = { accountId: account, calendarId: c.id, name: c.summaryOverride || c.summary || c.id, color: c.backgroundColor ?? null, primary: !!c.primary, canWrite: ['owner', 'writer', 'writerWithoutPrivateAccess'].includes(c.accessRole ?? '') }
      seen.add(id)
      db.insert(googleCalendars).values({ id, ...values, on: values.primary }).onConflictDoUpdate({ target: googleCalendars.id, set: values }).run()
    }
    for (const g of calendarsOf(account)) if (!seen.has(g.id) && !inMain(g)) dropCalendar(g.id)
  })
  lookedAt.set(account, Date.now())
  changed('calendars')
}
const calendarsOf = (account: string) => db.select().from(googleCalendars).where(eq(googleCalendars.accountId, account)).all()
function dropCalendar(id: string) {
  db.delete(googleEvents).where(eventsOf({ id })).run()
  db.update(calendars).set({ googleCalendarId: null }).where(eq(calendars.googleCalendarId, id)).run()
  db.delete(googleCalendars).where(eq(googleCalendars.id, id)).run()
  changed('calendars', 'appointments')
}
const eventsOf = (g: Pick<GoogleCalendar, 'id'>) => (inMain(g) ? isNull(googleEvents.calendarId) : eq(googleEvents.calendarId, g.id))

/** Alone every account is yours. */
const isYours = (whose: string | null, by: string | null) => !by || whose === by || whose === null
/** The calendars of every account that shares them, straight away. A fresh look at Google follows by itself. */
export function googleCalendarList(): GoogleCalendarView[] {
  const sharing = calendarAccounts()
  if (!sharing.length) return []
  for (const id of sharing) {
    primaryOf(id)
    if (Date.now() - (lookedAt.get(id) ?? 0) > 60_000 && !inAccount(id, state).problem) { lookedAt.set(id, Date.now()); findCalendars(id).catch(() => { /* The next check says what is wrong. */ }) }
  }
  const { by } = currentActor(), ownerOf = accountOwners(), home = homeCalendar(by)?.id
  // With a team, only your own and the team's: what a colleague's calendars are called is theirs.
  return listGoogleCalendars().filter(g => sharing.includes(g.accountId) && isYours(ownerOf(g.accountId), by)).map(g => ({ ...g, syncToken: null, account: inAccount(g.accountId, state).email ?? '', home: g.id === home, mine: !by || ownerOf(g.accountId) === by || (ownerOf(g.accountId) === null && by === FIRST_ID) }))
}
/** `all` is false while Google only shows the main calendar of an account, `ask`, because it was never allowed to list the others. */
export function calendarAccess(): { connected: boolean; all: boolean; ask?: string } {
  const { by } = currentActor(), ownerOf = accountOwners(), yours = (id: string) => isYours(ownerOf(id), by), sharing = calendarAccounts().filter(yours)
  const ask = sharing.find(id => !inAccount(id, state).scopes.includes(CALENDAR_LIST))
  return { connected: accountIds().some(yours), all: sharing.length > 0 && !ask, ...(ask && { ask }) }
}
export function switchCalendar(id: string, on: boolean): GoogleCalendar {
  const g = listed(id)
  if (!g) throw notFound('Google calendar')
  if (g.on !== on) {
    db.update(googleCalendars).set({ on, syncToken: null }).where(eq(googleCalendars.id, id)).run()
    if (inMain(g)) inAccount(MAIN, () => patchState({ calendarToken: null }))
    if (!on) db.delete(googleEvents).where(eventsOf(g)).run()
    changed('calendars', 'appointments')
    if (on) syncCalendar(g.accountId).catch(() => { /* The next check says what is wrong. */ })
  }
  return { ...listed(id)!, syncToken: null }
}
/** `moved`: the appointment was given to somebody else, and this takes it out of the calendar it was in before. */
type Job = GoogleState['outbox'][number] & { moved?: boolean }
function queue(...items: Omit<Job, 'key'>[]) {
  // One job for each appointment, and one more for every calendar it was given away from.
  const at = (o: Omit<Job, 'key'>) => (o.moved ? `${o.id} ${o.calendar}` : o.id), waiting = new Map(state().outbox.map(o => [at(o), o]))
  // Someone who still has to be told stays on the list when more changes come after, and so does another place.
  for (const i of items) { const was = waiting.get(at(i)); waiting.set(at(i), { key: crypto.randomUUID(), ...i, ...(was?.tell && { tell: true }), ...(was?.place && { place: true }) }) }
  patchState({ outbox: [...waiting.values()] })
}
/** Called once an account shares its calendar. What is planned goes there when it is the only one, or the first one of a teammate. */
export const calendarShared = () => inAccount(MAIN, () => {
  const sharing = calendarAccounts()
  // Kept from an account that left while no other one shared a calendar.
  for (const g of listGoogleCalendars()) if (!sharing.includes(g.accountId)) dropCalendar(g.id)
  if (!alone() || sharing.length === 1) queue(...db.select().from(appointments).where(and(gt(appointments.endAt, Date.now()), notInArray(appointments.status, DEAD))).all()
    // With a team it is somebody's calendar, and only gets what is theirs and is in none yet.
    .filter(a => alone() || (!a.googleEventId && homeFor(a))).map(({ id }) => ({ id, place: true })))
})

/** The calendar a change belongs in. Undefined when that one is gone, or the appointment is. */
function placeOf(o: GoogleState['outbox'][number]) {
  if (o.deletedEventId) return listed(o.calendar ?? MAIN_CALENDAR)
  const a = findAppointment(o.id)
  return a ? homeOf(a) : undefined
}
/** Each account only sends what belongs in its own calendars, so one that is signed out holds up nobody else. */
async function sendChanges(account: string) {
  // What can still be undone waits for the next check.
  const first = () => state().outbox.find(o => !changeHeld(o.id) && (placeOf(o)?.accountId ?? account) === account)
  for (let next = first(); next; next = first()) {
    const { key, id, deletedEventId, quiet, tell, place: elsewhere } = next, place = placeOf(next)
    if (place) try { await (deletedEventId ? remove(place, deletedEventId, notify(quiet, tell)) : send(id, place, quiet, tell, elsewhere)) } catch (err) {
      if (!(err instanceof GoogleError) || err.code !== 'rejected') throw err
      db.update(appointments).set({ syncError: `Google Calendar did not accept this: ${err.message}` }).where(eq(appointments.id, id)).run()
      changed('appointments')
    } else if (!deletedEventId) {
      // With a teammate who has no Google Calendar. All they miss is a link to join, so only that is said.
      const a = findAppointment(id)
      db.update(appointments).set({ syncError: a && !DEAD.includes(a.status) && waitsForMeet(a.location) ? `${nameOf(a.assignedId)} has not connected one, so there is no link to join` : null }).where(eq(appointments.id, id)).run()
      changed('appointments')
    }
    patchState({ outbox: state().outbox.filter(o => o.key !== key) })
  }
}
/** How many meetings that somebody else has by now still have to go out of the calendars of this account. */
export const stillInCalendar = (account: string) => inAccount(MAIN, () => state().outbox.filter(o => (o as Job).moved && listed(o.calendar)?.accountId === account).length)
const noEmail = (dnd: Dnd | undefined) => !!(dnd?.all || dnd?.email)
const notify = (quiet = false, tell = false) => `sendUpdates=${(state().inviteGuests || tell) && !quiet ? 'all' : 'none'}`
const orNull = (...expected: number[]) => (err: unknown) => { if (err instanceof GoogleError && expected.includes(err.status)) return null; throw err }
const remove = (g: GoogleCalendar, eventId: string, mail: string) => ask(g, `/${eventId}?${mail}`, { method: 'DELETE' }).catch(orNull(404, 410))

// Guests can read the description, so the notes are only in it while nobody else is invited. The mark next to it, which
// guests cannot see, tells what the CRM last wrote there, or that the notes were left out.
const LEFT_OUT = 'left out'
const markOf = (description: string | null | undefined) => createHash('sha256').update(flat(description)).digest('hex')
const markIn = (e: GoogleCalendarEvent) => e.extendedProperties?.private?.crmNotes
const withMark = (crmNotes: string) => ({ extendedProperties: { private: { crmNotes } } })
const withNotes = (notes: string | null) => ({ description: notes ?? '', ...withMark(markOf(notes)) })
/** The description without our notes. What was written in Google for the guests stays. */
function forGuests(e: GoogleCalendarEvent, notes: string | null) {
  const mark = markIn(e), text = flat(e.description), ours = flat(notes)
  if (mark === LEFT_OUT) return e.description
  if (!mark || mark === markOf(text)) return ''
  return ours && text.includes(ours) ? text.replace(ours, () => '').trim() : e.description
}

/** Every address somebody of the team can be invited with. */
const teamAddresses = () => team().flatMap(p => [mailboxOf(p.id)?.email, p.email].flatMap(e => e?.toLowerCase() ?? []))
async function send(id: string, g: GoogleCalendar, quiet = false, tell = false, elsewhere = false) {
  const a = findAppointment(id)
  if (!a) return
  const contact = findContact(a.contactId)
  if (contact?.sample) return
  const booking = isBooking(a)
  quiet ||= noEmail(contact?.dnd)
  if (DEAD.includes(a.status)) return void await remove(g, a.googleEventId ?? eventIdFor(id), notify(quiet, booking))
  const read = (eventId: string) => ask<GoogleCalendarEvent>(g, `/${eventId}`).catch(orNull(404, 410)), there = a.googleEventId ? await read(a.googleEventId) : null
  // Google has another link by now, or none: somebody changed it there, or it went with its event, and then a new one comes.
  if (a.googleEventId && !elsewhere && isMeetLink(a.location) && !there?.location && there?.hangoutLink !== a.location) {
    const left = there?.hangoutLink ?? (there && there.status !== 'cancelled' ? '' : MEET)
    db.update(appointments).set({ location: left }).where(and(eq(appointments.id, id), eq(appointments.location, a.location!))).run()
    a.location = left
  }
  const { timezone } = getAccount()
  const when = (ms: number) => ({ dateTime: new Date(ms).toISOString(), timeZone: timezone, date: null })
  const wantsMeet = waitsForMeet(a.location), place = wantsMeet ? '' : a.location ?? ''
  const event = { summary: a.title, location: place, start: when(a.startAt), end: when(a.endAt), status: 'confirmed' }
  const email = guestEmail(a) ?? contact?.email
  // A request that nobody accepted yet only holds the time.
  const guest = (state().inviteGuests || booking) && !(booking && a.status === 'unconfirmed') && email && !noEmail(contact?.dnd) ? [{ email, displayName: contact!.name }] : undefined
  // The others of the team who are in it have it in their own calendar as well.
  const mates = alone() ? [] : a.withIds.flatMap(id => { const p = memberOf(id), at = mailboxOf(id)?.email ?? p?.email; return at ? [{ email: at, displayName: p!.name }] : [] }), invited = guest || mates.length ? [...guest ?? [], ...mates] : undefined

  let refused = false
  const noLink = () => { refused = true; tellOwner(`No Google Meet link for ${a.title}`, { to: [a.assignedId ?? FIRST_ID], body: 'Google makes no Meet links in this calendar. Add a place yourself, or choose another one for this type in Settings.', link: `/calendar?appointment=${id}` }) }
  const write = (path: string, method: 'POST' | 'PATCH', body: object, meet: boolean): Promise<GoogleCalendarEvent> => ask<GoogleCalendarEvent>(g, path, { method, body: { ...body, ...(meet && { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } }) } }).then(e => { if (meet && linkOf(e) === 'failure') noLink(); return e }, err => {
    if (!meet || !(err instanceof GoogleError) || err.status !== 400 || !/conference/i.test(err.message)) throw err
    // Meet is switched off for this account or calendar. The appointment and the invitation matter more than the link.
    noLink()
    return write(path, method, body, false)
  })
  const change = async (now: GoogleCalendarEvent | null) => {
    if (!now) return null
    const join = tell && guest && !guestsOf(now).some(p => p.email.toLowerCase() === guest[0].email.toLowerCase()) ? guest : []
    // Whoever of the team is not in it any more is off the list, and everybody else on it stays.
    const old = alone() ? [] : now.attendees ?? [], addresses = new Set(old.length ? teamAddresses() : []), wanted = new Set(mates.map(m => m.email.toLowerCase())), stays = old.filter(p => p.self || !addresses.has(p.email.toLowerCase()) || wanted.has(p.email.toLowerCase()) || p.email.toLowerCase() === email?.toLowerCase())
    const added = [...join, ...mates.filter(m => !stays.some(p => p.email.toLowerCase() === m.email.toLowerCase()))], list = added.length || stays.length !== old.length
    const description = forGuests(now, a.notes)
    const notes = list ? { ...(join.length || !guestsOf(now).length ? { description: guestNote(a) } : {}), ...withMark(LEFT_OUT), attendees: [...(alone() ? now.attendees ?? [] : stays), ...added] }
      : guestsOf(now).length ? { ...(description !== now.description && { description }), ...withMark(LEFT_OUT) } : withNotes(a.notes)
    // Its own link is not a place at Google. That goes once it happens somewhere else, but one that somebody added there next to a place stays.
    const own = now.hangoutLink, making = !own && linkOf(now) === 'pending', location = own === place ? '' : place
    const needsLink = wantsMeet && !own && !making, dropsLink = (!!own || making) && !wantsMeet && own !== place && !now.location && (!!place || (elsewhere && a.location !== null))
    // Changing only your notes is nothing to email the guests about.
    const was = eventTimes(now, timezone)
    const same = !list && !needsLink && !dropsLink && now.status !== 'cancelled' && now.summary === event.summary && (now.location ?? '') === location && was.startAt === a.startAt && was.endAt === a.endAt
    return write(`/${now.id}?conferenceDataVersion=1&${notify(quiet || same, booking)}`, 'PATCH', { ...event, location, ...notes, ...(dropsLink && { conferenceData: null }) }, needsLink).catch(orNull(404, 410))
  }
  const create = (eventId: string) => write(`?conferenceDataVersion=1&${notify(quiet, booking && !!guest)}`, 'POST', { ...event, ...(invited ? { description: guestNote(a), ...withMark(LEFT_OUT) } : withNotes(a.notes)), id: eventId, attendees: invited }, wantsMeet).catch(orNull(409))
  const own = eventIdFor(id)
  const saved = await change(there) ?? await create(own) ?? (a.googleEventId ? null : await change(await read(own))) ?? await create(own + crypto.randomUUID().slice(0, 8))
  if (!saved) throw new GoogleError('rejected', 'the event could not be created')
  // It was given to somebody else while Google was answering, so it is in the wrong calendar already.
  const now = findAppointment(id)
  if (now && now.assignedId !== a.assignedId && homeFor(now)?.id !== g.id) return queue({ id, moved: true, deletedEventId: saved.id, calendar: g.id, tell: booking, quiet: quiet || !homeFor(now) })
  const link = refused ? '' : (wantsMeet || a.location === null) && saved.hangoutLink
  // Written directly: this is housekeeping, not a change that should set off automations. Another place may have been chosen meanwhile.
  db.update(appointments).set({ googleEventId: saved.id, googleCalendarId: inMain(g) ? null : g.id, syncError: null, ...(typeof link === 'string' && now?.location === a.location && { location: link }) }).where(eq(appointments.id, id)).run()
  changed('appointments')
}

const flat = (s: string | null | undefined) => htmlToText(s ?? '').replace(/\s+/g, ' ')

function takeIn(e: GoogleCalendarEvent, g: GoogleCalendar) {
  const { outbox } = state(), { timezone } = getAccount()
  const a = appointmentFor(e.id), key = inMain(g) ? e.id : `${g.id}#${e.id}`
  const forget = () => { db.delete(googleEvents).where(or(eq(googleEvents.id, key), sql`instr(${googleEvents.id}, ${`${key}_`}) = 1`)).run() }
  const gone = e.status === 'cancelled'
  // The invitation to one of our own events, seen from another calendar. One of ours that lost its place is found again in the calendar it is in.
  if (a && (a.googleCalendarId ?? MAIN_CALENDAR) !== g.id && (a.googleEventId || gone || e.organizer?.self === false)) return forget()
  // Our own change is still on its way, and it wins.
  if (outbox.some(o => o.deletedEventId === e.id || (a && o.id === a.id))) return
  if (a && changeHeld(a.id)) return queue({ id: a.id })
  // Its person was deleted, and taking it off Google did not go through, such as when the CRM was closed right then.
  if (a && !findAppointment(a.id)) return gone || DEAD.includes(a.status) ? forget() : queue({ id: a.id, deletedEventId: e.id, calendar: a.googleCalendarId ?? undefined, quiet: true })
  if (!a) {
    // An appointment made to repeat in Google comes back as separate events. The first one is the appointment itself.
    const isCopy = !gone && e.id.includes('_') && appointmentFor(e.id.split('_')[0])?.startAt === eventTimes(e, timezone).startAt
    // A cancelled series also takes away its single events, whose IDs start with the series ID.
    if (gone || isCopy || e.eventType === 'workingLocation' || !g.on) return forget()
    const values = {
      title: e.summary || (g.canWrite ? '(No title)' : 'Busy'), ...eventTimes(e, timezone), allDay: !!e.start!.date, link: e.htmlLink ?? null,
      busy: eventIsBusy(e), attendees: guestsOf(e).map(p => p.email).slice(0, 50), calendarId: inMain(g) ? null : g.id,
    }
    db.insert(googleEvents).values({ id: key, ...values }).onConflictDoUpdate({ target: googleEvents.id, set: values }).run()
    return
  }
  if (gone) {
    if (!DEAD.includes(a.status) && a.endAt > Date.now()) updateAppointment(a.id, { status: 'cancelled' })
    return
  }
  // Cancelled here while Google was not connected.
  if (DEAD.includes(a.status)) return queue({ id: a.id })
  const guests = guestsOf(e).length > 0, leftOut = markIn(e) === LEFT_OUT
  // Someone was invited in Google, so the notes come out. Or nobody is any more, so they go back in. Not worth an email.
  if (guests !== leftOut) queue({ id: a.id, quiet: true })
  // A description next to notes that were left out was written for the guests. It joins the notes instead of replacing them.
  const known = leftOut ? flat(a.notes).includes(flat(e.description)) || flat(e.description) === flat(guestNote(a)) : flat(a.notes) === flat(e.description)
  // While Google has not made the link yet, it knows of no place, and that is no change.
  const waits = waitsForMeet(a.location)
  // It gave up on it. One more try, and then it says so.
  if (waits && linkOf(e) === 'failure') queue({ id: a.id })
  const { startAt, endAt } = eventTimes(e, timezone), location = e.location || e.hangoutLink || (waits ? a.location : null)
  const quiet = { ...(a.googleEventId !== e.id && { googleEventId: e.id, googleCalendarId: inMain(g) ? null : g.id }), ...((!a.location || waits) && !e.location && e.hangoutLink && { location: e.hangoutLink }) }
  if (Object.keys(quiet).length) db.update(appointments).set(quiet).where(eq(appointments.id, a.id)).run()
  const patch: AppointmentInput = {
    ...((startAt !== a.startAt || endAt !== a.endAt) && { startAt, endAt }), ...(e.summary && e.summary !== a.title && { title: e.summary }),
    ...(!guests && !known && { notes: [leftOut && a.notes, htmlToText(e.description ?? '')].filter(Boolean).join('\n\n') || null }), ...(!quiet.location && location !== (a.location || null) && { location }),
  }
  if (Object.keys(patch).length) updateAppointment(a.id, patch)
}

/** When each calendar besides the main one was last read from the start. */
const READS = 'google_calendar_reads'
const lastRead = (g: GoogleCalendar) => (inMain(g) ? state().calendarReadAt : getSetting<Record<string, number>>(READS)?.[g.id] ?? 0)
function saveToken(g: GoogleCalendar, token: string | null, readAt?: number) {
  if (inMain(g)) return patchState({ calendarToken: token, ...(readAt && { calendarReadAt: readAt }) })
  db.update(googleCalendars).set({ syncToken: token }).where(eq(googleCalendars.id, g.id)).run()
  if (readAt) setSetting(READS, { ...Object.fromEntries(Object.entries(getSetting<Record<string, number>>(READS) ?? {}).filter(([id]) => listed(id))), [g.id]: readAt })
}

async function readChanges(g: GoogleCalendar) {
  const token = inMain(g) ? state().calendarToken : g.syncToken, now = Date.now()
  // Repeating events are only filled in for the window asked for, so ask afresh every week to move it along.
  const full = !token || now - lastRead(g) > 7 * DAY
  const from = now - 90 * DAY, to = now + 400 * DAY
  const items: GoogleCalendarEvent[] = []
  let next: string | undefined
  try {
    for (let pageToken: string | undefined = ''; pageToken !== undefined;) {
      const page: { items?: GoogleCalendarEvent[]; nextPageToken?: string; nextSyncToken?: string } = await ask(g, `?${new URLSearchParams({
        singleEvents: 'true', maxResults: '2500', ...(full ? { timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString() } : { syncToken: token }), ...(pageToken && { pageToken }),
      })}`)
      items.push(...page.items ?? [])
      pageToken = page.nextPageToken
      next = page.nextSyncToken
    }
  } catch (err) {
    // The bookmark is too old for Google, so read everything again.
    if (full || !(err instanceof GoogleError) || !['gone', 'rejected'].includes(err.code)) throw err
    saveToken(g, null)
    return readChanges({ ...g, syncToken: null })
  }
  // Lets a change made here in the meantime reach the outbox first, so it is not undone below.
  await nextTurn()
  const current = listed(g.id)
  // Switched off or on while Google was answering. What came back is for how it was before.
  if (!current || current.on !== g.on) return
  const quietly = (job: () => void) => runAs({ actor: 'sync', depth: 0 }, job)
  quietly(() => db.transaction(() => {
    if (full) db.delete(googleEvents).where(eventsOf(g)).run()
    for (const e of items) takeIn(e, g)
  }))
  if (full) {
    const seen = new Set(items.map(e => e.id))
    const missing = db.select().from(appointments).where(and(isNotNull(appointments.googleEventId), inMain(g) ? isNull(appointments.googleCalendarId) : eq(appointments.googleCalendarId, g.id), gt(appointments.endAt, now), lt(appointments.startAt, to), notInArray(appointments.status, DEAD))).all().filter(a => !seen.has(a.googleEventId!))
    for (const a of missing) {
      const event = await ask<GoogleCalendarEvent>(g, `/${a.googleEventId}`).catch(orNull(404, 410))
      await nextTurn()
      quietly(() => takeIn(event ?? { id: a.googleEventId!, status: 'cancelled' }, g))
    }
  }
  saveToken(g, next ?? null, full ? now : undefined)
  if (items.length || full) changed('appointments')
}

/** An account's calendars that matter: the main one, the ones that are switched on, and any other that appointments go to, so a change made there is noticed. */
function followed(account: string) {
  const targets = new Set([...db.select({ id: calendars.googleCalendarId }).from(calendars).all(), ...db.selectDistinct({ id: appointments.googleCalendarId }).from(appointments).where(gt(appointments.endAt, Date.now())).all(), { id: homeCalendar(accountOwners()(account))?.id }].map(r => r.id))
  primaryOf(account)
  return calendarsOf(account).filter(g => inMain(g) || g.on || targets.has(g.id)).sort((a, b) => Number(b.primary) - Number(a.primary))
}
/** Ours first, then theirs, so an edit made here is never overwritten by the older copy in Google. */
export const syncCalendar = (account: string) => inTurn(account, async () => {
  if (!calendarAccounts().includes(account)) return
  await sendChanges(account)
  let problem: unknown
  if (Date.now() - (lookedAt.get(account) ?? 0) > 3_600_000) await findCalendars(account).catch(err => { problem = err })
  for (const g of followed(account)) try { await readChanges(g) } catch (err) {
    // Deleted in Google, or not shared any more. The others carry on.
    if (err instanceof GoogleError && err.code === 'gone' && !inMain(g)) dropCalendar(g.id)
    else problem ??= err
  }
  await sendChanges(account)
  if (problem) throw problem
})

/** Forgets the copy of an account's calendars. Appointments stay, and find their Google event again by ID if it comes back. */
export function forgetCalendar(account: string) {
  const theirs = calendarsOf(account), ids = theirs.map(g => g.id), last = !calendarAccounts().some(id => id !== account)
  db.delete(googleEvents).where(or(account === MAIN ? isNull(googleEvents.calendarId) : undefined, inArray(googleEvents.calendarId, ids))).run()
  db.update(appointments).set({ googleEventId: null, syncError: null, ...(!last && { googleCalendarId: null }) })
    .where(and(or(isNotNull(appointments.googleEventId), isNotNull(appointments.syncError)), or(account === MAIN ? isNull(appointments.googleCalendarId) : undefined, inArray(appointments.googleCalendarId, ids)))).run()
  // Which ones are switched on is kept for when the same account comes back. While others share theirs, it would only look as if it still counts.
  if (last) {
    db.update(googleCalendars).set({ syncToken: null }).where(eq(googleCalendars.accountId, account)).run()
    db.update(googleCalendars).set({ name: 'Main calendar' }).where(eq(googleCalendars.id, MAIN_CALENDAR)).run()
  } else for (const id of ids) dropCalendar(id)
  lookedAt.delete(account)
  inAccount(MAIN, () => patchState({ ...(account === MAIN && { calendarToken: null }), ...(last && { outbox: [] }) }))
  changed('appointments', 'calendars')
}
