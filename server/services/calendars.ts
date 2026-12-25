import { randomBytes } from 'node:crypto'
import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'
import { and, asc, desc, eq, gt, inArray, isNull, lt, ne, notInArray, sql } from 'drizzle-orm'
import { DEFAULT_BOOKING, type BookingSettings } from '../../shared/booking.ts'
import type { BookingRules } from '../../shared/inputs.ts'
import { openSlots, type Booked, type SlotRules } from '../../shared/slots.ts'
import type { Appointment, AppointmentView, Availability, Calendar, DayKey, GoogleEvent } from '../../shared/types.ts'
import { activities, appointments, calendars, contacts, db, googleCalendars, googleEvents } from '../db/index.ts'
import { changed, currentActor, emit, runAs } from '../lib/bus.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { render } from '../lib/merge.ts'
import { getAccount, getSetting, setSetting } from '../lib/settings.ts'
import { undoWindow } from '../lib/undo.ts'
import { forgetActivity, logActivity } from './activity.ts'
import { findContact, touchContact } from './contacts.ts'
import { buildContext, inWords } from './context.ts'
import { slug } from './fields.ts'
import { inOrder } from './search.ts'

export const WEEKDAYS_9_TO_5: Availability = Object.fromEntries((['mon', 'tue', 'wed', 'thu', 'fri'] as DayKey[]).map(d => [d, [{ start: '09:00', end: '17:00' }]]))
const MINUTE = 60_000

export const listCalendars = () => db.select().from(calendars).orderBy(asc(calendars.createdAt)).all()
export function getCalendar(id: string): Calendar {
  const row = db.select().from(calendars).where(eq(calendars.id, id)).get()
  if (!row) throw notFound('Calendar')
  return row
}
function checkHours(hours: Availability | undefined) {
  if (Object.values(hours ?? {}).flat().some(r => r.end <= r.start)) throw new AppError('Closing time must be after the start time')
}
export function createCalendar(input: Partial<Calendar> & { name: string }) {
  if (!input.name.trim()) throw new AppError('Calendar needs a name')
  checkHours(input.availability)
  const base = slug(input.slug || input.name).replaceAll('_', '-') || 'calendar'
  const taken = new Set(listCalendars().map(c => c.slug))
  let unique = base
  for (let n = 2; taken.has(unique); n++) unique = `${base}-${n}`
  const row = db.insert(calendars).values({ availability: WEEKDAYS_9_TO_5, ...input, slug: unique }).returning().get()
  changed('calendars')
  return row
}
export function updateCalendar(id: string, patch: Partial<Calendar>) {
  checkHours(patch.availability)
  // Only what changed is sent, so two quick changes do not undo each other.
  const values = { ...patch, ...(patch.booking && { booking: { ...getCalendar(id).booking, ...patch.booking } }) }
  if (patch.slug !== undefined) {
    values.slug = slug(patch.slug).replaceAll('_', '-')
    if (!values.slug) throw new AppError('Use letters or numbers for the address')
    if (listCalendars().some(c => c.id !== id && c.slug === values.slug)) throw new AppError(`"${values.slug}" is already the address of another type`, { status: 409, code: 'taken' })
  }
  if (patch.googleCalendarId && !db.select().from(googleCalendars).where(and(eq(googleCalendars.id, patch.googleCalendarId), eq(googleCalendars.canWrite, true))).get()) throw new AppError('Google does not let you add events to that calendar')
  const row = db.update(calendars).set(values).where(eq(calendars.id, id)).returning().get()
  if (!row) throw notFound('Calendar')
  changed('calendars', 'appointments')
  return row
}
export function deleteCalendar(id: string) {
  if (listCalendars().length <= 1) throw new AppError('Keep at least one calendar')
  const upcoming = listAppointments({ calendarId: id, upcoming: true }).length
  // Deleting the type deletes its appointments, and nobody would be told about the upcoming ones.
  if (upcoming) throw new AppError(`This type has ${upcoming} upcoming appointment${upcoming === 1 ? '' : 's'}. Move or cancel ${upcoming === 1 ? 'it' : 'them'} first, or turn the type off.`, { status: 409, code: 'in_use' })
  db.delete(calendars).where(eq(calendars.id, id)).run()
  const { [id]: _, ...dailyLimits } = getBookingRules().dailyLimits
  saveBookingRules({ dailyLimits, ...(getSetting('primary_calendar') === id && { defaultId: listCalendars()[0].id }) })
}

/** Rules that are not part of one calendar row: days off for every type, and the most people a type takes in a day. */
export const getBookingRules = (): Omit<BookingRules, 'defaultId'> => ({ daysOff: [], dailyLimits: {}, ...getSetting<Partial<BookingRules>>('booking_rules') })
export function saveBookingRules({ defaultId, ...patch }: Partial<BookingRules>) {
  if (defaultId) setSetting('primary_calendar', getCalendar(defaultId).id)
  setSetting('booking_rules', { ...getBookingRules(), ...patch })
  changed('calendars', 'appointments')
}

const DEAD: Appointment['status'][] = ['cancelled', 'invalid']
/** The main calendar of the main Google account. Its events and appointments carry no calendar id. */
export const MAIN_CALENDAR = 'main/primary'
export const listGoogleCalendars = () => db.select().from(googleCalendars).orderBy(desc(googleCalendars.primary), inOrder(googleCalendars.name)).all()
/** An event outside the main calendar is kept as "calendar#event", because an invitation has the same id in every calendar it is in. */
const eventId = (rowId: string) => rowId.slice(rowId.lastIndexOf('#') + 1)
/** Google ids of our own appointments, so their copies in Google are not counted twice. */
const mirroredIds = () => new Set(db.select({ id: appointments.googleEventId }).from(appointments).where(sql`${appointments.googleEventId} is not null`).all().map(r => r.id!))
export function busyEvents(from: number, to: number): GoogleEvent[] {
  const mirrored = mirroredIds()
  return db.select().from(googleEvents).where(and(lt(googleEvents.startAt, to), gt(googleEvents.endAt, from), eq(googleEvents.busy, true))).all().filter(e => !mirrored.has(eventId(e.id)))
}
/** The Google calendars that block times for a type. Null is all of them. Choices that are all gone count as none made, so nobody is booked twice because of it. */
export function conflictsOf(cal: Pick<Calendar, 'conflictIds'>) {
  if (!cal.conflictIds?.length) return cal.conflictIds
  const known = listGoogleCalendars().map(g => g.id).filter(id => cal.conflictIds!.includes(id))
  return known.length ? known : null
}

export function slotRules(cal: Calendar): SlotRules {
  const { daysOff, dailyLimits } = getBookingRules()
  const { id, durationMin, intervalMin, bufferBeforeMin, bufferAfterMin, minNoticeMin, maxDaysAhead, perSlot, availability } = cal
  // Google Calendar is read a good year ahead. Later than that nobody knows what is taken.
  return { id, timezone: getAccount().timezone, durationMin, intervalMin, bufferBeforeMin, bufferAfterMin, minNoticeMin, maxDaysAhead: Math.min(maxDaysAhead, 365), perSlot, availability, daysOff: daysOff.map(d => ({ from: d.from, to: d.to })), dailyLimit: dailyLimits[id] ?? null }
}
/** Everything that takes up time, of every type, with the free time each wants around it. */
export function bookedTimes(from: number, to: number, ignoreId?: string): (Booked & { appt: Appointment })[] {
  const types = new Map(listCalendars().map(c => [c.id, c]))
  return db.select().from(appointments).where(and(lt(appointments.startAt, to), gt(appointments.endAt, from), notInArray(appointments.status, DEAD), ignoreId ? ne(appointments.id, ignoreId) : undefined)).all()
    .map(appt => ({ appt, calendarId: appt.calendarId, startAt: appt.startAt, endAt: appt.endAt, person: !!appt.contactId, beforeMin: types.get(appt.calendarId)!.bufferBeforeMin, afterMin: types.get(appt.calendarId)!.bufferAfterMin }))
}
/** Open start times between two moments, as ms timestamps. Google events that are marked busy count as taken. */
export function freeSlots(calendarId: string, from: number, to: number, ignoreAppointmentId?: string): number[] {
  const cal = getCalendar(calendarId)
  if (!cal.active && !ignoreAppointmentId) return []
  const now = Date.now(), pad = 2 * 1440 * MINUTE
  const start = Math.max(from, now) - pad, end = Math.min(to, now + cal.maxDaysAhead * 1440 * MINUTE) + pad
  const only = conflictsOf(cal)
  const busy = busyEvents(start, end).filter(e => !only || only.includes(e.calendarId ?? MAIN_CALENDAR))
  return openSlots(slotRules(cal), { booked: bookedTimes(start, end, ignoreAppointmentId), busy }, from, to, now)
}
/** What the booking page of a type is set to, with everything that was never touched filled in. */
export const bookingOf = (cal: Pick<Calendar, 'booking'>): BookingSettings => ({ ...DEFAULT_BOOKING, ...cal.booking })

export type AppointmentInput = Partial<Omit<Appointment, 'id' | 'createdAt' | 'updatedAt' | 'syncError'>>
const select = () => db.select({ appt: appointments, cal: calendars, first: contacts.firstName, last: contacts.lastName, email: contacts.email }).from(appointments).innerJoin(calendars, eq(calendars.id, appointments.calendarId)).leftJoin(contacts, eq(contacts.id, appointments.contactId))
type Row = ReturnType<ReturnType<typeof select>['all']>[number]
const view = (r: Row): AppointmentView => ({ ...r.appt, contactName: `${r.first ?? ''} ${r.last ?? ''}`.trim() || r.email, calendarName: r.cal.name, calendarColor: r.cal.color })

export function listAppointments(q: { from?: number; to?: number; contactId?: string; calendarId?: string; upcoming?: boolean } = {}) {
  return select().where(and(q.from ? gt(appointments.endAt, q.from) : undefined, q.to ? lt(appointments.startAt, q.to) : undefined, q.contactId ? eq(appointments.contactId, q.contactId) : undefined,
    q.calendarId ? eq(appointments.calendarId, q.calendarId) : undefined, q.upcoming ? and(gt(appointments.endAt, Date.now()), notInArray(appointments.status, DEAD)) : undefined)).orderBy(asc(appointments.startAt)).all().map(view)
}
export const listGoogleEvents = (from: number, to: number) => {
  const seen = mirroredIds()
  // An event that is in two calendars is one event.
  return db.select().from(googleEvents).where(and(lt(googleEvents.startAt, to), gt(googleEvents.endAt, from))).orderBy(sql`${googleEvents.calendarId} is not null`).all().filter(e => { const id = eventId(e.id); return !seen.has(id) && !!seen.add(id) })
}
export const findAppointment = (id: string | null | undefined) => { const r = id ? select().where(eq(appointments.id, id)).get() : null; return r ? view(r) : null }
export function getAppointment(id: string) {
  const row = findAppointment(id)
  if (!row) throw notFound('Appointment')
  return row
}
export const zoneName = (timezone: string) => new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longGeneric' }).formatToParts().find(p => p.type === 'timeZoneName')!.value
const knownZone = (timezone: string | null | undefined) => { try { return timezone ? new Intl.DateTimeFormat('en-US', { timeZone: timezone }).resolvedOptions().timeZone : null } catch { return null } }
export function appointmentRecord(a: AppointmentView) {
  const { timezone } = getAccount(), known = a.guestTimezone ?? knownZone(a.contactId && db.select({ zone: contacts.timezone }).from(contacts).where(eq(contacts.id, a.contactId)).get()?.zone), theirs = known ?? timezone
  const start = new TZDate(a.startAt, timezone), there = new TZDate(a.startAt, theirs)
  return {
    id: a.id, title: a.title, calendar_id: a.calendarId, status: a.status, start_time: a.startAt, end_time: a.endAt,
    only_start_date: format(start, 'EEEE, MMMM d'), only_start_time: format(start, 'h:mm a'),
    // Someone in another timezone reads this and not your clock. When nobody knows where they are, it says whose clock it is.
    guest_date: format(there, 'EEEE, MMMM d'), guest_time: `${format(there, 'h:mm a')}${known && there.getTimezoneOffset() === start.getTimezoneOffset() ? '' : ` (${zoneName(theirs)})`}`, meeting_location: a.location, notes: a.notes,
    // Name and email come first, and are on the contact already.
    answers: a.source === 'booking' ? a.answers?.slice(2).map(x => `${x.label}: ${x.value}`).join('\n') || null : null,
  } as Record<string, any>
}

/** Whoever has it can move or cancel that one appointment, so it is long enough that nobody guesses it. */
const newManageToken = () => randomBytes(16).toString('base64url')
/** For appointments from before there were booking links. */
export function manageTokenOf(a: Pick<Appointment, 'id' | 'manageToken'>) {
  if (a.manageToken) return a.manageToken
  const manageToken = newManageToken()
  return db.update(appointments).set({ manageToken }).where(and(eq(appointments.id, a.id), isNull(appointments.manageToken))).returning().get()?.manageToken ?? getAppointment(a.id).manageToken!
}

/** Writing down or tidying up one that is over is not news, so no workflow or agent starts because of it. */
const newsUntil = (at: number) => (at < Date.now() ? { ...currentActor(), depth: 99 } : currentActor())

/** `id`: only for a booking from the public page, which already has one. */
export function bookAppointment(input: AppointmentInput & { id?: string; calendarId: string; startAt: number; onlyIfFree?: boolean }) {
  const { onlyIfFree, ...values } = input
  const cal = getCalendar(input.calendarId)
  const endAt = input.endAt ?? input.startAt + cal.durationMin * MINUTE
  if (endAt <= input.startAt) throw new AppError('The end time must be after the start time')
  if (onlyIfFree && !freeSlots(cal.id, input.startAt, input.startAt).includes(input.startAt)) throw new AppError('That time is not open any more. Pick another one.', { status: 409, code: 'slot_taken' })
  const { actor } = currentActor()
  const ctx = { ...inWords(buildContext({ contactId: input.contactId })), calendar: { name: cal.name } }
  // Without a person it is blocked time, so the type's wording for people does not apply.
  const forPerson = (template: string | null) => (input.contactId ? render(template, ctx).trim() : '')
  const location = input.location ?? (!input.contactId ? null : cal.locationType === 'phone' ? 'Phone call' : cal.locationType === 'custom' ? cal.locationValue : null)
  const row = db.insert(appointments).values({
    ...values, endAt, location, title: input.title?.trim() || forPerson(cal.titleTemplate) || cal.name, notes: input.notes ?? (forPerson(cal.notesTemplate) || null),
    status: input.status ?? (cal.autoConfirm ? 'confirmed' : 'unconfirmed'), manageToken: input.manageToken ?? (input.contactId ? newManageToken() : null), source: input.source ?? (actor === 'workflow' || actor === 'agent' ? actor : 'me'),
  }).returning().get()
  logActivity({ type: 'appointment_booked', title: `Appointment booked: ${row.title}`, contactId: row.contactId, opportunityId: row.opportunityId, meta: { appointmentId: row.id, startAt: row.startAt } })
  if (row.contactId) touchContact(row.contactId)
  runAs(newsUntil(row.startAt), () => emit('appointment.booked', { contactId: row.contactId, appointmentId: row.id, opportunityId: row.opportunityId, data: { calendarId: row.calendarId } }))
  changed('appointments', 'dashboard')
  return getAppointment(row.id)
}

// ---- Changes made by hand ----

/** `before` is the appointment as automations and Google last heard of it. */
type Held = { before: AppointmentView; timer?: NodeJS.Timeout; activityIds: string[] }
const held = new Map<string, Held>()
/** While a change can still be undone, Google is not told and its older copy does not replace it. */
export const changeHeld = (id: string) => held.has(id)

function announce(a: AppointmentView, before: AppointmentView) {
  const link = { contactId: a.contactId, appointmentId: a.id, opportunityId: a.opportunityId }
  if (a.status !== before.status) emit('appointment.status_changed', { ...link, data: { from: before.status, to: a.status, calendarId: a.calendarId } })
  // A new length is for Google and for waits after the end. Only a new start counts as moved, and not for one that is off.
  if ((['startAt', 'endAt', 'title', 'location', 'notes', 'contactId', 'calendarId'] as const).some(k => a[k] !== before[k])) runAs(newsUntil(a.startAt), () => emit('appointment.updated', { ...link, data: { moved: a.startAt !== before.startAt && !DEAD.includes(a.status), calendarId: a.calendarId } }))
}
function release(id: string) {
  const from = held.get(id), a = findAppointment(id)
  clearTimeout(from?.timer)
  held.delete(id)
  if (from && a) runAs({ actor: 'me', depth: 0 }, () => announce(a, from.before))
}
/** For when the CRM closes: nothing that was changed may be forgotten. */
export const releaseAppointments = () => { for (const id of [...held.keys()]) release(id) }

export function updateAppointment(id: string, patch: AppointmentInput) {
  const byHand = currentActor().actor === 'me' && undoWindow.ms > 0
  if (!byHand) release(id)
  const before = getAppointment(id)
  const values = { ...patch }
  if (patch.startAt && !patch.endAt) values.endAt = patch.startAt + (before.endAt - before.startAt)
  if ((values.endAt ?? before.endAt) <= (values.startAt ?? before.startAt)) throw new AppError('The end time must be after the start time')
  db.update(appointments).set(values).where(eq(appointments.id, id)).run()
  const after = getAppointment(id)
  const logged: string[] = []
  if (after.startAt !== before.startAt || after.endAt !== before.endAt) logged.push(logActivity({ type: 'appointment_moved', title: `Appointment moved: ${after.title}`, contactId: after.contactId, meta: { appointmentId: id, from: before.startAt, to: after.startAt } }).id)
  if (after.status !== before.status) logged.push(logActivity({ type: 'appointment_status', title: `${after.title}: ${after.status.replace('_', '-')}`, contactId: after.contactId, meta: { appointmentId: id, from: before.status, to: after.status } }).id)
  const first = held.get(id)
  if (!byHand || (!first && !logged.length)) announce(after, before)
  // Anything else that is edited meanwhile goes along with the change that is held.
  else if (logged.length) {
    const from: Held = first ?? { before, activityIds: [] }
    clearTimeout(from.timer)
    from.activityIds.push(...logged)
    if (after.status === from.before.status && after.startAt === from.before.startAt && after.endAt === from.before.endAt) {
      held.delete(id)
      db.delete(activities).where(inArray(activities.id, from.activityIds)).run()
      changed('activities')
      announce(after, from.before)
    } else {
      from.timer = setTimeout(release, undoWindow.ms, id)
      held.set(id, from)
    }
  }
  changed('appointments', 'dashboard')
  return after
}
export function deleteAppointment(id: string) {
  const now = getAppointment(id), from = held.get(id)
  clearTimeout(from?.timer)
  held.delete(id)
  // A change nobody has heard of yet never happened for them.
  const a = from ? { ...now, status: from.before.status, startAt: from.before.startAt, endAt: from.before.endAt } : now
  // Cancel first so the Google event is removed and reminders stop.
  if (!DEAD.includes(a.status)) runAs(newsUntil(a.endAt), () => emit('appointment.status_changed', { contactId: a.contactId, appointmentId: id, data: { from: a.status, to: 'cancelled', calendarId: a.calendarId, googleEventId: a.googleEventId, googleCalendarId: a.googleCalendarId, source: a.source, deleted: true, record: appointmentRecord(a), calendarName: a.calendarName, dnd: findContact(a.contactId)?.dnd } }))
  db.delete(appointments).where(eq(appointments.id, id)).run()
  forgetActivity(['appointment_booked', 'appointment_moved', 'appointment_status'], 'appointmentId', id)
  changed('appointments', 'dashboard')
}
