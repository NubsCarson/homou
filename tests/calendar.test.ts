import { TZDate } from '@date-fns/tz'
import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../server/app.ts'
import { activities, appointments, calendars, db, googleEvents } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent, runAs, type CrmEvent } from '../server/lib/bus.ts'
import { getSetting, setAccount } from '../server/lib/settings.ts'
import { undoWindow } from '../server/lib/undo.ts'
import { bookAppointment, createCalendar, deleteAppointment, deleteCalendar, freeSlots, getAppointment, getBookingRules, listCalendars, listGoogleEvents, releaseAppointments, saveBookingRules, updateAppointment, updateCalendar } from '../server/services/calendars.ts'
import { createContact } from '../server/services/contacts.ts'
import type { AppointmentView, Availability, Calendar, GoogleEvent } from '../shared/types.ts'
import { openSlots, type SlotRules } from '../shared/slots.ts'
import { clashOf, closedHours, findConflicts, openHours } from '../web/src/features/calendar/hours.ts'

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const everyDay = (start: string, end: string): Availability => Object.fromEntries(DAYS.map(d => [d, [{ start, end }]]))
const events: CrmEvent[] = []
let person: string

beforeAll(() => { seed(); onEvent(e => { events.push(e) }); person = createContact({ name: 'Cal Person', email: 'cal@example.com' }).id })
beforeEach(async () => {
  // Midnight in New York on Monday, January 4 2027.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-04T05:00:00Z') })
  setAccount({ timezone: 'America/New_York' })
  saveBookingRules({ daysOff: [], dailyLimits: {} })
  db.delete(appointments).run(); db.delete(googleEvents).run()
  await eventsSettled(); events.length = 0
})
afterEach(() => { vi.useRealTimers() })

const make = (patch: Partial<Calendar> = {}) => createCalendar({ name: 'Type', durationMin: 60, intervalMin: 60, availability: everyDay('09:00', '12:00'), maxDaysAhead: 365, ...patch })
/** Local wall clock times of the open slots on one day. */
const open = (cal: Calendar, day: string, tz = 'America/New_York', ignore?: string) => {
  const from = Date.parse(`${day}T00:00Z`) - DAY
  const parts = (ms: number) => new Date(ms).toLocaleString('sv-SE', { timeZone: tz }).split(' ')
  return freeSlots(cal.id, from, from + 3 * DAY, ignore).map(parts).filter(p => p[0] === day).map(p => p[1].slice(0, 5))
}
const ny = (iso: string, offset = '-05:00') => Date.parse(`${iso}:00${offset}`)
const google = (startAt: number, endAt: number, extra: Partial<typeof googleEvents.$inferInsert> = {}) => db.insert(googleEvents).values({ id: crypto.randomUUID(), title: 'Dentist', startAt, endAt, ...extra }).returning().get()

describe('open times', () => {
  it('uses the account timezone, not the computer one', () => {
    const cal = make()
    expect(open(cal, '2027-01-05')).toEqual(['09:00', '10:00', '11:00'])
    setAccount({ timezone: 'Asia/Tokyo' })
    expect(open(cal, '2027-01-05', 'Asia/Tokyo')).toEqual(['09:00', '10:00', '11:00'])
    setAccount({ timezone: 'Pacific/Kiritimati' })
    expect(open(cal, '2027-01-06', 'Pacific/Kiritimati')).toEqual(['09:00', '10:00', '11:00'])
  })
  it('keeps the same wall clock hours on both daylight saving days', () => {
    const cal = make()
    for (const day of ['2027-03-13', '2027-03-14', '2027-03-15', '2027-11-06', '2027-11-07', '2027-11-08']) expect(open(cal, day), day).toEqual(['09:00', '10:00', '11:00'])
  })
  it('handles midnight closing on 23 and 25 hour days', () => {
    const cal = make({ availability: everyDay('22:00', '24:00') })
    for (const day of ['2027-03-14', '2027-11-07', '2027-01-05']) expect(open(cal, day), day).toEqual(['22:00', '23:00'])
    const night = make({ availability: everyDay('00:00', '05:00') })
    expect(open(night, '2027-03-14')).toEqual(['00:00', '01:00', '03:00', '04:00'])
    expect(open(night, '2027-11-07')).toHaveLength(6)
  })
  it('agrees with a slow and simple way of counting, everywhere and on every day of the year', () => {
    const zones = ['America/New_York', 'Europe/Berlin', 'Australia/Lord_Howe', 'Africa/Casablanca', 'America/St_Johns', 'Pacific/Chatham', 'America/Santiago', 'Asia/Kathmandu', 'Asia/Tehran', 'Africa/Cairo', 'Atlantic/Azores', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']
    let seed = 7
    const pick = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n, hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
    for (const timezone of zones) for (let round = 0; round < 2; round++) {
      const start = pick(18) * 60 + 30 * pick(2), rules: SlotRules = { id: 'a', timezone, durationMin: 15 + 15 * pick(5), intervalMin: 15 + 15 * pick(3), bufferBeforeMin: 5 * pick(4), bufferAfterMin: 5 * pick(4), minNoticeMin: 0, maxDaysAhead: 365, perSlot: 1, dailyLimit: null, daysOff: [], availability: everyDay(hhmm(start), hhmm(Math.min(1440, start + 180))) }
      const now = Date.parse('2027-01-01T00:00Z'), busy = Array.from({ length: 200 }, () => { const at = now + pick(365 * 96) * 15 * MIN; return { startAt: at, endAt: at + 15 * MIN * (1 + pick(12)) } })
      const slow: number[] = [], clock = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, timeStyle: 'short' })
      for (let day = -1; day <= 366; day++) {
        const d = new Date(now + day * DAY)
        // A time that comes twice means the first.
        const at = (time: string) => { const [h, m] = time.split(':').map(Number), t = new TZDate(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, 0, timezone).getTime(); return [60, 30].map(min => t - min * MIN).find(e => clock.format(e) === clock.format(t)) ?? t }
        const [{ start: opens, end: closes }] = rules.availability.mon!
        for (let s = at(opens); s + rules.durationMin * MIN <= at(closes); s += rules.intervalMin * MIN) if (s >= now && s <= now + 365 * DAY && !busy.some(b => b.startAt < s + (rules.durationMin + rules.bufferAfterMin) * MIN && b.endAt > s - rules.bufferBeforeMin * MIN)) slow.push(s)
      }
      expect(openSlots(rules, { booked: [], busy }, now, now + 400 * DAY, now), timezone).toEqual([...new Set(slow)].sort((x, y) => x - y))
    }
  }, 30_000)
  it('supports several ranges a day, in order and without repeats', () => {
    const cal = make({ availability: { tue: [{ start: '14:00', end: '16:00' }, { start: '09:00', end: '11:00' }, { start: '10:00', end: '12:00' }] } })
    expect(open(cal, '2027-01-05')).toEqual(['09:00', '10:00', '11:00', '14:00', '15:00'])
    expect(open(cal, '2027-01-06')).toEqual([])
  })
  it('honors minimum notice and how far ahead', () => {
    vi.setSystemTime(ny('2027-01-05T08:30'))
    expect(open(make({ minNoticeMin: 60 }), '2027-01-05')).toEqual(['10:00', '11:00'])
    const cal = make({ maxDaysAhead: 2 })
    expect(open(cal, '2027-01-06')).toHaveLength(3)
    expect(open(cal, '2027-01-08')).toEqual([])
  })
  it('keeps free time around new and existing appointments', () => {
    const strict = make({ bufferBeforeMin: 60 }), plain = make()
    bookAppointment({ calendarId: strict.id, contactId: person, startAt: ny('2027-01-05T10:00') })
    // The booked one needs 9:00 to 10:00 clear before it, whichever type is being booked next.
    expect(open(plain, '2027-01-05')).toEqual(['11:00'])
    expect(open(strict, '2027-01-05')).toEqual([])
    const roomy = make({ availability: everyDay('00:00', '24:00'), durationMin: 60, bufferAfterMin: 720 })
    expect(open(roomy, '2027-01-04').at(-1)).toBe('21:00')
  })
  it('blocks times taken in Google, except free and cancelled ones', () => {
    const cal = make()
    google(ny('2027-01-05T09:30'), ny('2027-01-05T10:30'))
    google(ny('2027-01-05T11:00'), ny('2027-01-05T12:00'), { busy: false })
    expect(open(cal, '2027-01-05')).toEqual(['11:00'])
    google(ny('2027-01-06T00:00'), ny('2027-01-07T00:00'), { allDay: true })
    expect(open(cal, '2027-01-06')).toEqual([])
    expect(open(cal, '2027-01-07')).toHaveLength(3)
  })
  it('does not let an appointment block itself through its copy in Google', () => {
    const cal = make()
    const e = google(ny('2027-01-05T09:00'), ny('2027-01-05T10:00'))
    const a = bookAppointment({ calendarId: cal.id, contactId: person, startAt: ny('2027-01-05T09:00'), googleEventId: e.id })
    expect(open(cal, '2027-01-05')).toEqual(['10:00', '11:00'])
    expect(open(cal, '2027-01-05', undefined, a.id)).toEqual(['09:00', '10:00', '11:00'])
    updateAppointment(a.id, { status: 'cancelled' })
    expect(open(cal, '2027-01-05')).toEqual(['09:00', '10:00', '11:00'])
    expect(listGoogleEvents(ny('2027-01-05T00:00'), ny('2027-01-06T00:00'))).toEqual([])
  })
  it('stops at the daily limit, counted per local day and only for people', () => {
    const cal = make({ availability: everyDay('09:00', '24:00') })
    saveBookingRules({ dailyLimits: { [cal.id]: 2 } })
    bookAppointment({ calendarId: cal.id, title: 'Lunch', startAt: ny('2027-01-05T12:00') })
    const first = bookAppointment({ calendarId: cal.id, contactId: person, startAt: ny('2027-01-05T09:00') })
    expect(open(cal, '2027-01-05')).not.toHaveLength(0)
    // 11 PM in New York is already the next day in UTC.
    bookAppointment({ calendarId: cal.id, contactId: person, startAt: ny('2027-01-05T23:00') })
    expect(open(cal, '2027-01-05')).toEqual([])
    expect(open(cal, '2027-01-06')).toHaveLength(15)
    expect(open(make(), '2027-01-05')).not.toHaveLength(0)
    expect(open(cal, '2027-01-05', undefined, first.id)).toContain('10:00')
    updateAppointment(first.id, { status: 'cancelled' })
    expect(open(cal, '2027-01-05')).toContain('10:00')
  })
  it('skips days off and types that are turned off', () => {
    const cal = make()
    saveBookingRules({ daysOff: [{ from: '2027-01-05', to: '2027-01-06', label: 'Trip' }] })
    expect([open(cal, '2027-01-05'), open(cal, '2027-01-06'), open(cal, '2027-01-07')].map(d => d.length)).toEqual([0, 0, 3])
    updateCalendar(cal.id, { active: false })
    expect(open(cal, '2027-01-07')).toEqual([])
  })
  it('lets several people share a time, but never with a blocked time', () => {
    const cal = make({ perSlot: 2 })
    const at = ny('2027-01-05T09:00')
    bookAppointment({ calendarId: cal.id, contactId: person, startAt: at, onlyIfFree: true })
    bookAppointment({ calendarId: cal.id, contactId: person, startAt: at, onlyIfFree: true })
    expect(() => bookAppointment({ calendarId: cal.id, contactId: person, startAt: at, onlyIfFree: true })).toThrow(/not open/)
    bookAppointment({ calendarId: cal.id, title: 'Busy', startAt: ny('2027-01-05T10:00') })
    expect(open(cal, '2027-01-05')).toEqual(['11:00'])
  })
})

describe('booking', () => {
  it('lets the owner override, but not callers that ask for an open time', () => {
    const cal = make()
    const startAt = ny('2027-01-05T10:00')
    bookAppointment({ calendarId: cal.id, contactId: person, startAt })
    expect(() => bookAppointment({ calendarId: cal.id, contactId: person, startAt, onlyIfFree: true })).toThrow(/not open/)
    expect(bookAppointment({ calendarId: cal.id, contactId: person, startAt })).toMatchObject({ startAt, endAt: startAt + HOUR })
    expect(() => bookAppointment({ calendarId: cal.id, contactId: person, startAt: ny('2027-01-05T20:00'), onlyIfFree: true })).toThrow(/not open/)
    expect(() => bookAppointment({ calendarId: cal.id, startAt, endAt: startAt })).toThrow(/after the start/)
  })
  it('fills in the title, place and notes for a person, and leaves blocked time plain', () => {
    const cal = make({ name: 'Intro call', locationType: 'phone', notesTemplate: 'Email: {{contact.email}}' })
    expect(bookAppointment({ calendarId: cal.id, contactId: person, startAt: ny('2027-01-05T09:00') })).toMatchObject({ title: 'Intro call with Cal Person', location: 'Phone call', notes: 'Email: cal@example.com', status: 'confirmed', contactName: 'Cal Person' })
    expect(bookAppointment({ calendarId: cal.id, startAt: ny('2027-01-05T10:00') })).toMatchObject({ title: 'Intro call', location: '', notes: null })
  })
  it('keeps the length when only the start moves, and says so once', async () => {
    const a = bookAppointment({ calendarId: make().id, contactId: person, startAt: ny('2027-01-05T10:00') })
    await eventsSettled(); events.length = 0
    expect(updateAppointment(a.id, { startAt: a.startAt + DAY })).toMatchObject({ startAt: a.startAt + DAY, endAt: a.endAt + DAY })
    expect(() => updateAppointment(a.id, { endAt: a.startAt })).toThrow(/after the start/)
    updateAppointment(a.id, { startAt: a.startAt + DAY, notes: a.notes })
    await eventsSettled()
    expect(events.map(e => [e.type, e.data.moved])).toEqual([['appointment.updated', true]])
  })
  it('does not call a new length a move, but still passes it on', async () => {
    const a = bookAppointment({ calendarId: make().id, contactId: person, startAt: ny('2027-01-05T10:00') })
    await eventsSettled(); events.length = 0
    updateAppointment(a.id, { startAt: a.startAt, endAt: a.endAt + HOUR })
    await eventsSettled()
    expect(events.map(e => [e.type, e.data.moved])).toEqual([['appointment.updated', false]])
  })
  it('stays quiet when one that is over is deleted', async () => {
    const past = bookAppointment({ calendarId: make().id, contactId: person, startAt: ny('2027-01-01T10:00') })
    await eventsSettled(); events.length = 0
    deleteAppointment(past.id)
    await eventsSettled()
    expect(events).toMatchObject([{ data: { to: 'cancelled', deleted: true }, depth: 99 }])
  })
  it('reports status changes, and deleting counts as cancelling', async () => {
    const a = bookAppointment({ calendarId: make().id, contactId: person, startAt: ny('2027-01-05T10:00') })
    await eventsSettled(); events.length = 0
    updateAppointment(a.id, { status: 'showed' })
    deleteAppointment(a.id)
    await eventsSettled()
    expect(events.map(e => e.data.to)).toEqual(['showed', 'cancelled'])
    expect(() => getAppointment(a.id)).toThrow(/not found/)
  })
})

describe('undoing a change made by hand', () => {
  beforeEach(() => { undoWindow.ms = 40 })
  afterEach(() => { undoWindow.ms = 0 })
  const settle = async (ms = 90) => { await new Promise(resolve => setTimeout(resolve, ms)); await eventsSettled() }
  const heard = () => events.map(e => (e.type === 'appointment.updated' ? `${e.actor} updated${e.data.moved ? ', moved' : ''}` : `${e.actor} ${e.data.from}>${e.data.to}`))
  const book = async (day = '2027-01-05') => { const a = bookAppointment({ calendarId: make().id, contactId: person, startAt: ny(`${day}T10:00`) }); await eventsSettled(); events.length = 0; return a }
  const lines = (id: string) => db.select().from(activities).where(eq(activities.contactId, person)).all().filter(a => (a.meta as any)?.appointmentId === id).map(a => a.type)

  it('tells nobody about a change that was taken back', async () => {
    const a = await book()
    updateAppointment(a.id, { status: 'cancelled' })
    updateAppointment(a.id, { status: 'confirmed' })
    updateAppointment(a.id, { startAt: a.startAt + DAY })
    updateAppointment(a.id, { endAt: a.endAt + DAY + HOUR })
    updateAppointment(a.id, { startAt: a.startAt, endAt: a.endAt })
    await settle()
    expect(heard()).toEqual([])
    expect(lines(a.id)).toEqual(['appointment_booked'])
  })
  it('tells them once, from where it started to where it ended up', async () => {
    const a = await book()
    updateAppointment(a.id, { startAt: a.startAt + DAY })
    updateAppointment(a.id, { startAt: a.startAt + 2 * DAY })
    updateAppointment(a.id, { status: 'unconfirmed' })
    await eventsSettled()
    expect(heard()).toEqual([])
    await settle()
    expect(heard()).toEqual(['me confirmed>unconfirmed', 'me updated, moved'])
  })
  it('does not call one moved that was cancelled right after', async () => {
    const a = await book()
    updateAppointment(a.id, { startAt: a.startAt + DAY })
    updateAppointment(a.id, { status: 'cancelled' })
    await settle()
    expect(heard()).toEqual(['me confirmed>cancelled', 'me updated'])
  })
  it('does not lose a new title when the move around it is taken back, and does not hold a title alone', async () => {
    const a = await book()
    updateAppointment(a.id, { startAt: a.startAt + DAY })
    updateAppointment(a.id, { title: 'Second visit' })
    updateAppointment(a.id, { startAt: a.startAt })
    await eventsSettled()
    expect(heard()).toEqual(['me updated'])
    updateAppointment(a.id, { title: 'Third visit' })
    await eventsSettled()
    expect(heard()).toEqual(['me updated', 'me updated'])
  })
  it('does not wait for automations, and passes on what was done by hand first', async () => {
    const a = await book()
    updateAppointment(a.id, { startAt: a.startAt + DAY })
    runAs({ actor: 'workflow', depth: 1 }, () => updateAppointment(a.id, { status: 'cancelled' }))
    await eventsSettled()
    expect(heard()).toEqual(['me updated, moved', 'workflow confirmed>cancelled'])
    await settle()
    expect(heard()).toHaveLength(2)
  })
  it('passes everything on when the CRM closes', async () => {
    const a = await book()
    updateAppointment(a.id, { status: 'no_show' })
    releaseAppointments()
    await eventsSettled()
    expect(heard()).toEqual(['me confirmed>no_show'])
  })
  it('deleting one that was just changed cancels the time everyone knows', async () => {
    const [a, b] = [await book(), await book('2027-01-06')]
    updateAppointment(a.id, { status: 'cancelled' }); deleteAppointment(a.id)
    updateAppointment(b.id, { startAt: b.startAt + DAY }); deleteAppointment(b.id)
    await settle()
    expect(events.map(e => [e.appointmentId, e.data.from, e.data.to, e.data.deleted, e.data.record.start_time])).toEqual([[a.id, 'confirmed', 'cancelled', true, a.startAt], [b.id, 'confirmed', 'cancelled', true, b.startAt]])
  })
})

describe('appointment types', () => {
  it('will not delete one with upcoming appointments, and tidies up after the default', () => {
    const cal = make()
    const a = bookAppointment({ calendarId: cal.id, contactId: person, startAt: ny('2027-01-05T10:00') })
    saveBookingRules({ defaultId: cal.id, dailyLimits: { [cal.id]: 3 } })
    expect(getSetting('primary_calendar')).toBe(cal.id)
    expect(() => deleteCalendar(cal.id)).toThrow(/1 upcoming appointment/)
    updateAppointment(a.id, { status: 'cancelled' })
    deleteCalendar(cal.id)
    expect(getSetting('primary_calendar')).toBe(listCalendars()[0].id)
    expect(getBookingRules().dailyLimits).toEqual({})
    expect(db.select().from(calendars).all().some(c => c.id === cal.id)).toBe(false)
  })
  it('refuses hours that end before they start', () => {
    const cal = make()
    expect(() => updateCalendar(cal.id, { availability: { mon: [{ start: '17:00', end: '09:00' }] } })).toThrow(/after the start/)
  })
  it('says what is wrong in words, and offers nothing later than Google is read', async () => {
    const cal = make(), patch = async (body: unknown) => (await app.request(`http://localhost:4747/api/calendars/${cal.id}`, { method: 'PATCH', headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }, { door: 'home' })).json() as Promise<any>
    expect((await patch({ booking: { redirectUrl: 'https://not an address' } })).error).toBe('This does not look like a web address')
    expect((await patch({ durationMin: 2 })).error).toMatch(/^durationMin: /)
    expect((await patch({ maxDaysAhead: 366 })).error).toMatch(/^maxDaysAhead: /)
    // From a copy where more was allowed.
    db.update(calendars).set({ maxDaysAhead: 730 }).where(eq(calendars.id, cal.id)).run()
    expect(freeSlots(cal.id, Date.now() + 364 * DAY, Date.now() + 700 * DAY).at(-1)).toBeLessThanOrEqual(Date.now() + 365 * DAY)
  })
  it('saves rules through the API and checks them', async () => {
    const req = (method: string, body?: unknown) => app.request('http://localhost:4747/api/calendars/rules', { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' })
    const cal = make()
    expect((await req('PATCH', { daysOff: [{ from: 'tomorrow', to: '2027-01-01' }] })).status).toBe(400)
    expect((await req('PATCH', { daysOff: [{ from: '2027-01-08', to: '2027-01-02' }] })).status).toBe(400)
    expect((await req('PATCH', { defaultId: 'nope' })).status).toBe(404)
    expect((await req('PATCH', { daysOff: [{ from: '2027-01-02', to: '2027-01-08' }], dailyLimits: { [cal.id]: 4 } })).status).toBe(200)
    expect(await (await req('GET')).json()).toEqual({ daysOff: [{ from: '2027-01-02', to: '2027-01-08' }], dailyLimits: { [cal.id]: 4 }, listPage: false })
  })
})

describe('what the calendar screen draws', () => {
  const from = ny('2027-01-05T00:00'), to = ny('2027-01-07T00:00')
  it('joins the hours of every type and skips days off', () => {
    const types = [{ availability: everyDay('09:00', '12:00') }, { availability: { tue: [{ start: '11:00', end: '15:00' }, { start: '17:00', end: '24:00' }] } }]
    expect(openHours(types, [], from, to, 'America/New_York')).toEqual([[ny('2027-01-05T09:00'), ny('2027-01-05T15:00')], [ny('2027-01-05T17:00'), ny('2027-01-06T00:00')], [ny('2027-01-06T09:00'), ny('2027-01-06T12:00')]])
    expect(openHours(types, [{ from: '2027-01-05', to: '2027-01-05' }], from, to, 'America/New_York')).toEqual([[ny('2027-01-06T09:00'), ny('2027-01-06T12:00')]])
  })
  it('shades everything outside those hours', () => {
    expect(closedHours([[from + 9 * HOUR, from + 12 * HOUR]], from, from + DAY)).toEqual([[from, from + 9 * HOUR], [from + 12 * HOUR, from + DAY]])
    expect(closedHours([], from, to)).toEqual([[from, to]])
  })
  it('warns about real overlaps only', () => {
    const appt = (id: string, h: number, status = 'confirmed') => ({ id, title: id, startAt: from + h * HOUR, endAt: from + (h + 1) * HOUR, status }) as AppointmentView
    const event = (title: string, busy: boolean) => ({ title, busy, startAt: from + 9 * HOUR, endAt: from + 11 * HOUR }) as GoogleEvent
    const time = { id: 'me', startAt: from + 10 * HOUR, endAt: from + 11 * HOUR }
    expect(findConflicts(time, [appt('me', 10), appt('gone', 10, 'cancelled'), appt('touching', 11), appt('clash', 10)], [event('free', false), event('dentist', true)]).map(c => c.title)).toEqual(['clash', 'dentist'])
  })
  it('marks a booking that slipped in over something else, but not people who share a time', () => {
    const appt = (id: string, extra: Partial<AppointmentView> = {}) => ({ id, title: id, calendarId: 'c', contactId: 'x', source: 'booking', status: 'confirmed', startAt: from + 10 * HOUR, endAt: from + 11 * HOUR, ...extra }) as AppointmentView
    const event = (calendarId: string | null) => ({ title: 'dentist', busy: true, calendarId, startAt: from + 10 * HOUR, endAt: from + 11 * HOUR }) as GoogleEvent
    const type = { id: 'c', perSlot: 1, conflictIds: null }
    expect(clashOf(appt('a'), [appt('a'), appt('b')], [], [type])?.title).toBe('b')
    expect(clashOf(appt('a'), [appt('a'), appt('b')], [], [{ ...type, perSlot: 2 }])).toBeUndefined()
    expect(clashOf(appt('a', { source: 'me' }), [appt('b')], [], [type])).toBeUndefined()
    expect(clashOf(appt('a'), [], [event(null)], [type])?.title).toBe('dentist')
    expect(clashOf(appt('a'), [], [event('main/family')], [{ ...type, conflictIds: ['main/primary'] }])).toBeUndefined()
  })
})
