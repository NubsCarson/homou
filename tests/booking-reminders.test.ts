import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowGraph } from '../shared/types.ts'
import { findProblems, newStep, newTrigger } from '../shared/workflows.ts'
import { app } from '../server/app.ts'
import { appointments, db, messages, workflowRuns, workflows } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled } from '../server/lib/bus.ts'
import { setAccount, setSetting } from '../server/lib/settings.ts'
import { newsFor, tellGuest } from '../server/services/booking.ts'
import { bookAppointment, createCalendar, getAppointment, updateAppointment } from '../server/services/calendars.ts'
import { createContact, setDnd } from '../server/services/contacts.ts'
import { getReminders, setReminders } from '../server/workflows/booking-reminders.ts'
import { tick, workflowsSettled } from '../server/workflows/engine.ts'
import { onCrmEvent } from '../server/workflows/events.ts'
import { onEvent } from '../server/lib/bus.ts'
import { createWorkflow, publish, saveWorkflow, unpublish } from '../server/workflows/store.ts'
import { getWorkflow } from '../server/workflows/runs.ts'

const HOUR = 3_600_000, DAY = 24 * HOUR, NOW = Date.parse('2027-03-01T15:00:00Z'), START = Date.parse('2027-03-04T20:00:00Z') // Thursday, 3 PM in New York
beforeAll(() => { seed(); onEvent(onCrmEvent) })
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  setAccount({ timezone: 'America/New_York', businessName: 'Acme', ownerName: 'Sam Reed' })
  setSetting('practice_mode', true); setSetting('booking_reminders', null)
  for (const t of [appointments, workflowRuns, workflows, messages]) db.delete(t).run()
})
afterEach(async () => { await eventsSettled(); vi.useRealTimers() })

let n = 0
const type = (more: Partial<Parameters<typeof createCalendar>[0]> = {}) => createCalendar({ name: `Intro ${++n}`, durationMin: 30, locationType: 'phone', ...more })
const person = (more: Parameters<typeof createContact>[0] = {}) => createContact({ name: 'Maya Chen', email: `maya${++n}@client.test`, phone: `+1415777${String(1000 + n)}`, ...more })
const settle = async () => { await eventsSettled(); tick(); await workflowsSettled() }
const goTo = async (ms: number) => { vi.setSystemTime(ms); await settle() }
const out = () => db.select().from(messages).all().filter(m => m.direction === 'out').map(m => [m.channel, m.channel === 'email' ? m.subject : m.body])

describe('remind people before', () => {
  it('makes a workflow, reminds who is booked already and who books later, and stops with one switch', async () => {
    const cal = type(), other = type(), [early, late] = [person(), person({ name: 'Tom Lee' })]
    bookAppointment({ calendarId: cal.id, contactId: early.id, startAt: START }); await settle()
    expect(getReminders(cal.id)).toMatchObject({ on: false, workflow: null, changed: false, channel: 'email', before: [{ amount: 1, unit: 'days' }, { amount: 1, unit: 'hours' }], others: [] })
    const now = setReminders(cal.id, { on: true, channel: 'email' })
    expect(now).toMatchObject({ on: true, changed: false, workflow: { name: `Reminders for ${cal.name}` } })
    expect(findProblems(getWorkflow(now.workflow!.id).draft)).toEqual([])
    await settle()
    bookAppointment({ calendarId: cal.id, contactId: late.id, startAt: START + 2 * HOUR }); bookAppointment({ calendarId: other.id, contactId: late.id, startAt: START + 5 * HOUR })
    await settle()
    expect(out()).toEqual([])
    await goTo(START - DAY + 1000)
    expect(out()).toEqual([['email', `Reminder: ${cal.name}, Thursday, March 4 at 3:00 PM (Eastern Time)`]])
    await goTo(START - DAY + 2 * HOUR + 1000)
    await goTo(START - HOUR + 1000)
    expect(out()).toHaveLength(3)
    setReminders(cal.id, { on: false })
    await goTo(START + HOUR + 1000)
    expect(out()).toHaveLength(3)
    expect(getReminders(cal.id)).toMatchObject({ on: false, workflow: { id: now.workflow!.id } })
    expect(getWorkflow(now.workflow!.id).status).toBe('draft')
  })
  it('starts over at another time and stops when it is cancelled', async () => {
    const cal = type(), p = person(), a = bookAppointment({ calendarId: cal.id, contactId: p.id, startAt: START }); await settle()
    setReminders(cal.id, { on: true, channel: 'sms', before: [{ amount: 1, unit: 'days' }, { amount: 1, unit: 'hours' }] }); await settle()
    await goTo(START - DAY + 1000)
    expect(out()).toHaveLength(1)
    updateAppointment(a.id, { startAt: START + 3 * DAY }); await settle()
    await goTo(START - HOUR + 1000)
    expect(out()).toHaveLength(1)
    await goTo(START + 2 * DAY + 1000)
    expect(out().at(-1)).toEqual(['sms', 'Hi Maya, a reminder of our appointment on Sunday, March 7 at 3:00 PM (Eastern Time). Reply here if you need another time.'])
    updateAppointment(a.id, { status: 'cancelled' }); await settle()
    await goTo(START + 3 * DAY)
    expect(out()).toHaveLength(2)
  })
  it('waits with a request until it is confirmed, and says the time on their clock', async () => {
    const cal = type({ autoConfirm: false }), p = person(), a = bookAppointment({ calendarId: cal.id, contactId: p.id, startAt: START, guestTimezone: 'Europe/Berlin' })
    setReminders(cal.id, { on: true, channel: 'sms', before: [{ amount: 2, unit: 'days' }] }); await settle()
    expect(db.select().from(workflowRuns).all()).toEqual([])
    updateAppointment(a.id, { status: 'confirmed' }); await settle()
    await goTo(START - 2 * DAY + 1000)
    expect(out()).toEqual([['sms', 'Hi Maya, a reminder of our appointment on Thursday, March 4 at 9:00 PM (Central European Time). Reply here if you need another time.']])
  })
  it('sends nothing twice when the times change, and keeps words that were written by hand', async () => {
    const cal = type(), p = person(); bookAppointment({ calendarId: cal.id, contactId: p.id, startAt: START }); await settle()
    const { workflow } = setReminders(cal.id, { on: true, channel: 'sms' }); await settle()
    await goTo(START - DAY + 1000)
    expect(out()).toHaveLength(1)
    const w = getWorkflow(workflow!.id), graph: WorkflowGraph = { ...w.draft, steps: w.draft.steps.map(s => (s.id === 'send_sms_2' ? { ...s, config: { ...s.config, body: 'Call you in an hour!' } } : s)) }
    saveWorkflow(w.id, { graph })
    expect(getReminders(cal.id).changed).toBe(false)
    expect(setReminders(cal.id, { before: [{ amount: 1, unit: 'days' }, { amount: 3, unit: 'hours' }, { amount: 1, unit: 'hours' }, { amount: 60, unit: 'minutes' }] }).before).toEqual([{ amount: 1, unit: 'days' }, { amount: 3, unit: 'hours' }, { amount: 1, unit: 'hours' }])
    await settle()
    expect(out()).toHaveLength(1)
    await goTo(START - 3 * HOUR + 1000); await goTo(START - HOUR + 1000)
    expect(out().slice(1).map(x => x[1])).toEqual(['See you at 3:00 PM (Eastern Time), Maya!', 'Call you in an hour!'])
  })
  it('says when the workflow was changed beyond this, and which others remind too', () => {
    const cal = type(), { workflow } = setReminders(cal.id, { on: true }), draft = getWorkflow(workflow!.id).draft
    saveWorkflow(workflow!.id, { graph: { ...draft, steps: [...draft.steps, newStep(draft, 'add_tag')] } })
    expect(getReminders(cal.id)).toMatchObject({ on: true, changed: true })
    const trigger = newTrigger('appointment_booked'), wait = newStep({ triggers: [], steps: [] }, 'wait'), sms = newStep({ triggers: [], steps: [] }, 'send_sms')
    const mine = createWorkflow({ name: 'My own reminders', graph: { triggers: [trigger], steps: [{ ...wait, config: { ...wait.config, mode: 'appointment', direction: 'before', offset: { amount: 1, unit: 'days' } } }, { ...sms, config: { ...sms.config, body: 'Hi' } }] } })
    expect(getReminders(cal.id).others).toEqual([])
    publish(mine.id)
    expect(getReminders(cal.id).others).toEqual([{ id: mine.id, name: 'My own reminders' }])
    // Thrown away in the workflows: the switch is off again and makes a new one.
    db.delete(workflows).where(eq(workflows.id, workflow!.id)).run()
    expect(getReminders(cal.id)).toMatchObject({ on: false, workflow: null })
    unpublish(mine.id, true)
  })
  it('is there for the settings screen', async () => {
    const cal = type(), ask = async (method: string, body?: unknown) => { const r = await app.request(`http://localhost:4747/api/calendars/${cal.id}/reminders`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' }); return [r.status, await r.json() as any] as const }
    expect((await ask('GET'))[1]).toMatchObject({ on: false })
    expect((await ask('PATCH', { on: true, channel: 'both', before: [{ amount: 1, unit: 'weeks' }] }))[1]).toMatchObject({ on: true, channel: 'both', before: [{ amount: 1, unit: 'weeks' }] })
    expect((await ask('PATCH', { before: [] }))[0]).toBe(400)
  })
})

describe('telling someone that you moved or cancelled it', () => {
  it('writes what changed, in the way they can be reached', async () => {
    const cal = type(), p = person(), a = bookAppointment({ calendarId: cal.id, contactId: p.id, startAt: START })
    expect(newsFor(a.id, { cancelled: true })).toEqual({ channel: 'email', subject: `Cancelled: ${cal.name}, Thursday, March 4 at 3:00 PM (Eastern Time)`, body: 'Hi Maya,\n\nOur appointment on Thursday, March 4 at 3:00 PM (Eastern Time) will not take place, sorry about that.', also: null, practice: true })
    expect(newsFor(a.id, { startAt: START + DAY })).toMatchObject({ channel: 'email', subject: `New time: ${cal.name}, Friday, March 5 at 3:00 PM (Eastern Time)`, body: 'Hi Maya,\n\nOur appointment has a new time: Friday, March 5 at 3:00 PM (Eastern Time). Before, it was Thursday, March 4 at 3:00 PM (Eastern Time).\n\nIf that does not suit you, just reply.' })
    const text = bookAppointment({ calendarId: cal.id, contactId: person({ email: undefined }).id, startAt: START })
    expect(newsFor(text.id, { cancelled: true })).toMatchObject({ channel: 'sms', subject: null, body: 'Hi Maya, our appointment on Thursday, March 4 at 3:00 PM (Eastern Time) will not take place, sorry about that.' })
    setDnd(p.id, { email: true })
    expect(newsFor(a.id, { cancelled: true })).toMatchObject({ channel: 'sms' })
  })
  it('stays out of it when there is nothing to tell, or nobody to tell it to', () => {
    const cal = type(), p = person(), a = bookAppointment({ calendarId: cal.id, contactId: p.id, startAt: START })
    expect([newsFor(a.id, { startAt: START }), newsFor(a.id, {}), newsFor(a.id, { startAt: NOW - DAY }), newsFor('nope', { cancelled: true })]).toEqual([null, null, null, null])
    expect(newsFor(bookAppointment({ calendarId: cal.id, startAt: START }).id, { cancelled: true })).toBeNull()
    expect(newsFor(bookAppointment({ calendarId: cal.id, contactId: p.id, startAt: NOW - DAY }).id, { cancelled: true })).toBeNull()
    updateAppointment(a.id, { status: 'cancelled' })
    expect(newsFor(a.id, { cancelled: true })).toBeNull()
    const quiet = bookAppointment({ calendarId: cal.id, contactId: person().id, startAt: START })
    setDnd(quiet.contactId!, { all: true })
    expect(newsFor(quiet.id, { cancelled: true })).toBeNull()
    // Without a connection and without practice nothing can go out.
    setSetting('practice_mode', false)
    expect(newsFor(bookAppointment({ calendarId: cal.id, contactId: person().id, startAt: START }).id, { cancelled: true })).toBeNull()
  })
  it('sends it as the owner wrote it, and warns when a workflow says it too', async () => {
    const cal = type(), p = person(), a = bookAppointment({ calendarId: cal.id, contactId: p.id, startAt: START })
    const t = newTrigger('appointment_status'), sms = newStep({ triggers: [], steps: [] }, 'send_sms'), w = createWorkflow({ name: 'Sorry', graph: { triggers: [{ ...t, config: { ...t.config, status: 'cancelled' } }], steps: [{ ...sms, config: { ...sms.config, body: 'Sorry' } }] } })
    expect(newsFor(a.id, { cancelled: true })!.also).toBeNull()
    publish(w.id)
    expect(newsFor(a.id, { cancelled: true })!.also).toBe('Sorry')
    expect(newsFor(a.id, { startAt: START + DAY })!.also).toBeNull()
    await tellGuest(a.id, { channel: 'email', subject: 'Off', body: 'Hi <b>,\n\nSee https://a.test/b?x=1&y=2' })
    const [m] = db.select().from(messages).where(eq(messages.contactId, p.id)).all()
    expect(m).toMatchObject({ subject: 'Off', source: 'me', html: '<p>Hi &lt;b&gt;,</p><p>See <a href="https://a.test/b?x=1&amp;y=2">https://a.test/b?x=1&amp;y=2</a></p>' })
    expect(getAppointment(a.id).status).toBe('confirmed')
  })
})
