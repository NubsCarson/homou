import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getTool, parseArgs } from '../server/ai/all-tools.ts'
import { app } from '../server/app.ts'
import { appointments, db, notifications, workflowRuns } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent } from '../server/lib/bus.ts'
import { setAccount } from '../server/lib/settings.ts'
import { stopAll } from '../server/lib/ticker.ts'
import { patchState, pointAtFakeGoogle } from '../server/providers/google-auth.ts'
import { calendarIdle } from '../server/providers/google-calendar.ts'
import { checkGoogle, startGoogle } from '../server/providers/google-sync.ts'
import { bookingDoc } from '../server/services/booking.ts'
import { bookAppointment, createCalendar, getAppointment, updateAppointment, type AppointmentInput } from '../server/services/calendars.ts'
import { createContact } from '../server/services/contacts.ts'
import { buildContext } from '../server/services/context.ts'
import { listMessages } from '../server/services/conversations.ts'
import { wake, workflowsSettled } from '../server/workflows/engine.ts'
import { onCrmEvent } from '../server/workflows/events.ts'
import { createWorkflow, publish } from '../server/workflows/store.ts'
import { newStep, newTrigger } from '../shared/workflows.ts'
import { FakeGoogle } from './google-fake.ts'

const fake = await new FakeGoogle().start()
const HOUR = 3_600_000, LINK = 'https://meet.google.com/abc-defg-hij', NEW = 'https://meet.google.com/new-made-one'
const settle = async () => { await eventsSettled(); await calendarIdle(); await eventsSettled() }
const check = async () => { await settle(); expect(await checkGoogle()).toBeNull(); await settle() }
let n = 0
const person = () => createContact({ name: 'Maya Chen', email: `place${++n}@client.test`, phone: `(415) 555-0${100 + n}` }).id
const type = (more: Partial<Parameters<typeof createCalendar>[0]> = {}) => createCalendar({ name: `Type ${++n}`, durationMin: 30, ...more })
const book = async (more: AppointmentInput = {}, cal = type({ locationType: 'phone' })) => { const a = bookAppointment({ calendarId: cal.id, contactId: person(), startAt: Math.ceil(Date.now() / HOUR) * HOUR + (72 + ++n) * HOUR, ...more }); await settle(); return getAppointment(a.id) }
const change = async (id: string, location: string | null) => { fake.calls.length = 0; updateAppointment(id, { location }); await settle(); return getAppointment(id) }
const eventOf = (id: string) => fake.events.get(getAppointment(id).googleEventId!)!
/** What a guest finds in the invitation, and whether the CRM says the same. */
const seen = (id: string) => { const { location, hangoutLink } = eventOf(id); return { here: getAppointment(id).location, place: location, link: hangoutLink } }
const asked = () => fake.calls.filter(c => c.body?.conferenceData?.createRequest).length
/** How the last change went to Google: whom it told. */
const told = () => fake.calls.filter(c => c.path.startsWith('/calendar') && c.method !== 'GET').map(c => `${c.method} ${c.query.get('sendUpdates')}`)
const meant = (id: string) => buildContext({ appointmentId: id }).appointment.meeting_location
const news = () => db.select().from(notifications).all().filter(x => /^No Google Meet link/.test(x.title)).length

beforeAll(() => { seed(); setAccount({ timezone: 'America/New_York', businessName: 'Acme' }); pointAtFakeGoogle(fake.url, { retryMs: 2, requestMs: 3000, sendMs: 3000, lookupMs: 2, paceMs: 0 }); startGoogle(); stopAll(); onEvent(onCrmEvent) })
afterAll(() => fake.stop())
beforeEach(() => { fake.calls.length = 0; fake.noMeet = fake.slowMeet = fake.failMeet = false })

describe('before Google is connected', () => {
  const planned: Record<string, string> = {}
  it('says where it is, and promises guests no link', async () => {
    const cal = type({ locationType: 'google_meet' })
    planned.byType = (await book({}, cal)).id
    planned.chosen = (await book({ location: 'Google Meet' })).id
    planned.mine = (await book({ contactId: null, location: 'Google Meet' })).id
    // From before one could choose, when only the type said it.
    planned.old = (await book({}, cal)).id
    db.update(appointments).set({ location: null }).where(eq(appointments.id, planned.old)).run()
    planned.none = (await book({ location: '' }, cal)).id
    planned.cafe = (await book({ location: 'Cafe' }, cal)).id
    for (const k of ['byType', 'chosen', 'mine', 'old']) expect(getAppointment(planned[k]).location, k).toBe('Google Meet')
    expect(bookingDoc().appointments.find(a => a.id === planned.byType)!.place).toBe('')
  })
  it('makes the links once it is connected, and only those', async () => {
    await fake.connect(app); await check()
    for (const k of ['byType', 'chosen', 'mine', 'old']) expect(getAppointment(planned[k]).location, k).toBe(LINK)
    expect([getAppointment(planned.none).location, eventOf(planned.none).hangoutLink]).toEqual(['', undefined])
    expect([getAppointment(planned.cafe).location, eventOf(planned.cafe).location, eventOf(planned.cafe).hangoutLink]).toEqual(['Cafe', 'Cafe', undefined])
  })
})

describe('the place of one appointment', () => {
  beforeAll(() => patchState({ inviteGuests: true }))
  it('can be Google Meet whatever its type says, also with nobody but yourself', async () => {
    for (const more of [{ location: 'Google Meet' }, { location: 'Google Meet', contactId: null }]) {
      const a = await book(more)
      expect([a.location, eventOf(a.id).hangoutLink, eventOf(a.id).location, meant(a.id)]).toEqual([LINK, LINK, '', LINK])
    }
  })
  it('from a location to Google Meet gets a link, and the guest hears of it', async () => {
    const a = await book({ location: '12 Harbor Street' })
    expect(eventOf(a.id)).toMatchObject({ location: '12 Harbor Street' })
    expect((await change(a.id, 'Google Meet')).location).toBe(NEW)
    expect(eventOf(a.id)).toMatchObject({ location: '', hangoutLink: NEW })
    expect(told()).toEqual(['PATCH all'])
    expect(meant(a.id)).toBe(NEW)
    expect(bookingDoc().appointments.find(x => x.id === a.id)!.place).toBe(NEW)
    await check(); await check()
    expect(getAppointment(a.id).location).toBe(NEW)
  })
  it('from nowhere to Google Meet is news for the guest too', async () => {
    const a = await book({ location: '' })
    expect((await change(a.id, 'Google Meet')).location).toBe(NEW)
    expect(told()).toEqual(['PATCH all'])
  })
  it('away from Google Meet takes the link off, here and at Google', async () => {
    for (const to of ['12 Harbor Street', 'Phone call', '', 'https://example.zoom.us/j/1', 'https://meet.google.com/own-room-abc']) {
      const a = await book({ location: 'Google Meet' })
      expect(a.location, to).toBe(LINK)
      expect((await change(a.id, to)).location).toBe(to)
      expect([eventOf(a.id).location, eventOf(a.id).hangoutLink], to).toEqual([to, undefined])
      expect(told(), to).toEqual(['PATCH all'])
      await check(); await check()
      expect([getAppointment(a.id).location, meant(a.id)], to).toEqual([to, to])
    }
  })
  it('stays as it is when Google Meet is chosen again, or something else changes', async () => {
    const a = await book({ location: 'Google Meet' })
    expect((await change(a.id, 'Google Meet')).location).toBe(LINK)
    expect(told()).toEqual([])
    updateAppointment(a.id, { title: 'New name' }); await settle()
    expect(eventOf(a.id)).toMatchObject({ summary: 'New name', hangoutLink: LINK })
    expect(getAppointment(a.id).location).toBe(LINK)
  })
  it('keeps a Meet link that somebody added in Google next to a real place', async () => {
    const a = await book({ location: 'Office' })
    fake.putEvent({ id: a.googleEventId!, hangoutLink: NEW }); await check()
    expect((await change(a.id, 'Cafe')).location).toBe('Cafe')
    expect(eventOf(a.id)).toMatchObject({ location: 'Cafe', hangoutLink: NEW })
  })
  it('is what was chosen last, also when Google was still answering', async () => {
    const a = await book({ location: 'Office' })
    fake.onCall = key => { if (key.startsWith('PATCH /calendar')) { fake.onCall = null; updateAppointment(a.id, { location: 'Cafe' }) } }
    await change(a.id, 'Google Meet'); await settle()
    expect(getAppointment(a.id).location).toBe('Cafe')
    expect(eventOf(a.id)).toMatchObject({ location: 'Cafe', hangoutLink: undefined })
  })
  it('says so when Google makes no links, and then has none', async () => {
    const a = await book({ location: 'Office' }), before = news()
    fake.noMeet = true
    expect((await change(a.id, 'Google Meet')).location).toBe('')
    expect(getAppointment(a.id).syncError).toBeNull()
    expect(news()).toBe(before + 1)
    updateAppointment(a.id, { title: 'Again' }); await settle()
    expect(news()).toBe(before + 1)
    fake.noMeet = false; fake.failMeet = true
    expect((await book({ location: 'Google Meet' })).location).toBe('')
    expect(news()).toBe(before + 2)
  })
  it('stays Google Meet while Google takes its time with the link', async () => {
    fake.slowMeet = true
    const a = await book({ location: 'Google Meet' })
    await check(); await check()
    expect(getAppointment(a.id).location).toBe('Google Meet')
    fake.putEvent({ id: a.googleEventId!, hangoutLink: LINK }); await check()
    expect(getAppointment(a.id).location).toBe(LINK)
  })
  it('goes when it is taken off in Google, and does not come back by itself', async () => {
    const a = await book({}, type({ locationType: 'google_meet' }))
    fake.putEvent({ id: a.googleEventId!, hangoutLink: undefined }); await check()
    updateAppointment(a.id, { title: 'Later' }); await settle()
    expect([getAppointment(a.id).location, eventOf(a.id).hangoutLink]).toEqual(['', undefined])
  })
})

describe('one place at a time, and one that works', () => {
  const later = async (id: string) => { updateAppointment(id, { startAt: getAppointment(id).startAt + HOUR }); await settle(); await check() }
  it('when the link was taken off in Google and the time changes here before the next look', async () => {
    const a = await book({ location: 'Google Meet' })
    fake.putEvent({ id: a.googleEventId!, hangoutLink: undefined }); await later(a.id)
    expect(seen(a.id)).toEqual({ here: '', place: '', link: undefined })
  })
  it('when Google got another link by hand and the time changes here before the next look', async () => {
    const a = await book({ location: 'Google Meet' })
    fake.putEvent({ id: a.googleEventId!, hangoutLink: NEW }); await later(a.id)
    expect(seen(a.id)).toEqual({ here: NEW, place: '', link: NEW })
  })
  it('when a link was added in Google and the time changes here before the next look', async () => {
    const a = await book({ location: '' })
    fake.putEvent({ id: a.googleEventId!, hangoutLink: NEW }); await later(a.id)
    expect(seen(a.id)).toEqual({ here: NEW, place: '', link: NEW })
  })
  it('keeps a Meet link of your own that you put in yourself', async () => {
    const own = 'https://meet.google.com/own-room-abc', a = await book({ location: '' })
    await change(a.id, own); await later(a.id)
    expect(seen(a.id)).toEqual({ here: own, place: own, link: undefined })
  })
  it('is on again after it was cancelled, with a link that belongs to it', async () => {
    const a = await book({ location: 'Google Meet' })
    updateAppointment(a.id, { status: 'cancelled' }); await settle()
    // Google only promises the id of an event that was deleted.
    fake.putEvent({ id: a.googleEventId!, hangoutLink: undefined })
    updateAppointment(a.id, { status: 'confirmed' }); await settle(); await check()
    expect(seen(a.id)).toEqual({ here: NEW, place: '', link: NEW })
  })
  it('when the event is gone from Google altogether', async () => {
    const a = await book({ location: 'Google Meet' })
    fake.events.delete(a.googleEventId!); fake.calls.length = 0; await later(a.id)
    expect([seen(a.id), asked()]).toEqual([{ here: LINK, place: '', link: LINK }, 1])
  })
  it('asks for one link only, also when the time changes while Google makes it', async () => {
    fake.slowMeet = true
    const a = await book({ location: 'Google Meet' }); await later(a.id)
    expect([asked(), getAppointment(a.id).location]).toEqual([1, 'Google Meet'])
  })
  it('stops a link that is still being made when it happens somewhere else now', async () => {
    fake.slowMeet = true
    const a = await book({ location: 'Google Meet' })
    await change(a.id, 'Office')
    expect(eventOf(a.id)).toMatchObject({ location: 'Office', conferenceData: undefined })
  })
  it('says so when Google gives up on a link after a while', async () => {
    fake.slowMeet = true
    const a = await book({ location: 'Google Meet' }), before = news()
    fake.slowMeet = false; fake.failMeet = true
    fake.putEvent({ id: a.googleEventId!, conferenceData: { createRequest: { status: { statusCode: 'failure' } } } }); await check(); await check()
    expect([getAppointment(a.id).location, news()]).toEqual(['', before + 1])
  })
  it('stays nowhere when blocked time becomes a meeting with somebody, as the window says', async () => {
    const a = await book({ contactId: null }, type({ locationType: 'google_meet' }))
    updateAppointment(a.id, { contactId: person() }); await settle()
    expect(seen(a.id)).toEqual({ here: '', place: '', link: undefined })
  })
})

describe('who else has to know the place', () => {
  it('AI books and changes it with the same words, and reads the link', async () => {
    const run = async (name: string, args: object) => { const tool = getTool(name)!; return String(await tool.run(parseArgs(tool, args), {} as any)) }
    const cal = type({ locationType: 'phone', minNoticeMin: 0, availability: Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map(d => [d, [{ start: '00:00', end: '24:00' }]])) }), contactId = person()
    const said = await run('book_appointment', { calendarId: cal.id, contactId, startAt: new Date(Math.ceil(Date.now() / HOUR) * HOUR + 500 * HOUR).toISOString(), location: 'google meet' }), id = /appointmentId ([\w-]+)/.exec(said)![1]
    await settle()
    expect(getAppointment(id).location).toBe(LINK)
    expect(await run('update_appointment', { appointmentId: id, location: 'Cafe' })).toContain('Cafe')
    await settle()
    expect(eventOf(id)).toMatchObject({ location: 'Cafe', hangoutLink: undefined })
  })
  it('a confirmation by text waits the moment until the link is there', async () => {
    const cal = type({ locationType: 'google_meet' }), t = newTrigger('appointment_booked'), sms = newStep({ triggers: [], steps: [] }, 'send_sms')
    const w = createWorkflow({ name: 'Confirm', graph: { triggers: [{ ...t, config: { ...t.config, calendarId: cal.id } }], steps: [{ ...sms, config: { ...sms.config, body: 'Join here: {{appointment.meeting_location}}' } }] }, settings: { window: null } } as any)
    publish(w.id)
    fake.slowMeet = true
    const a = await book({}, cal), texts = () => listMessages({ contactId: a.contactId!, limit: 20 }).map(m => m.body)
    await workflowsSettled()
    expect(texts()).toEqual([])
    fake.putEvent({ id: a.googleEventId!, hangoutLink: LINK }); await check()
    wake(db.select().from(workflowRuns).get()!.id); await workflowsSettled()
    expect(texts()).toEqual([`Join here: ${LINK}`])
  })
})
