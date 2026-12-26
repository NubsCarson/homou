import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { GoogleCalendarView } from '../shared/booking.ts'
import type { MailboxView } from '../shared/campaigns.ts'
import { app } from '../server/app.ts'
import { appointments, calendars, db, googleCalendars, googleEvents, mailboxes, notifications, settings } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled } from '../server/lib/bus.ts'
import { getSetting, setAccount, setSecret, setSetting } from '../server/lib/settings.ts'
import { stopAll } from '../server/lib/ticker.ts'
import { accountIds, inAccount, patchState, pointAtFakeGoogle, state } from '../server/providers/google-auth.ts'
import { timing, useFakeCloudflare } from '../server/providers/cloud-setup.ts'
import { calendarIdle } from '../server/providers/google-calendar.ts'
import { bringInHistory, historyPending } from '../server/providers/google-mail.ts'
import { checkGoogle, startGoogle } from '../server/providers/google-sync.ts'
import { bookAppointment, freeSlots, getAppointment, listCalendars, updateAppointment } from '../server/services/calendars.ts'
import { bookingDoc } from '../server/services/booking.ts'
import { createContact } from '../server/services/contacts.ts'
import { listMessages } from '../server/services/conversations.ts'
import { dns } from '../server/services/mailboxes.ts'
import { sendMessage } from '../server/services/messages.ts'
import { FakeCloudflare } from './cloud-fake.ts'
import { APP, FakeGoogle, PERSONAL, type FakeAccount } from './google-fake.ts'

const DAY = 86_400_000, HOUR = 3_600_000, LIST = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly'
const fake = await new FakeGoogle().start()
const ann = fake.add('ann@one.test'), amy = fake.add('amy@one.test'), bob = fake.add('bob@two.test'), cat = fake.add('cat@gmail.com')
const two = fake.strict('two.test')
let n = 0
const person = () => createContact({ name: 'Maya Chen', email: `maya${++n}@client.test` })
const json = async (method: string, path: string, body?: unknown) => (await app.request(`http://localhost:4747/api${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' })).json() as Promise<any>
const list = (): Promise<MailboxView[]> => json('GET', '/mailboxes')
const boxOf = async (who: FakeAccount) => (await list()).find(m => m.email === who.email)!
const settle = async () => { await eventsSettled(); await calendarIdle(); await eventsSettled() }
const check = async () => { await settle(); const problems = []; for (const id of accountIds()) problems.push(await inAccount(id, checkGoogle)); await settle(); return problems }
const reset = async () => { for (const m of await list()) await json('DELETE', `/mailboxes/${m.id}?deleteMail=true`); db.delete(appointments).run(); db.delete(googleEvents).run(); db.delete(googleCalendars).run(); db.delete(settings).where(eq(settings.key, 'google')).run() }

beforeAll(() => {
  seed(); setAccount({ timezone: 'America/Los_Angeles', ownerName: 'Robin' })
  pointAtFakeGoogle(fake.url, { retryMs: 2, requestMs: 3000, sendMs: 3000, lookupMs: 2, paceMs: 0 })
  dns.txt = async () => []; dns.mx = async () => []
  startGoogle(); stopAll()
})
afterAll(() => fake.stop())
beforeEach(async () => { await settle(); for (const a of fake.accounts) a.calm(); fake.calls.length = 0 })

describe('mailboxes from several Workspaces', () => {
  it('are blocked only where the administrator has not allowed the app, and connect once they did', async () => {
    await fake.setUp(app)
    expect(await fake.signIn(app, {}, ann)).toMatchObject({ state: 'connected' })
    // Google shows this on its own page and never comes back, so the CRM only knows that it is still waiting.
    expect(await fake.signIn(app, { email: bob.email })).toEqual({ state: 'waiting', account: null, email: null, why: null, says: 'Error 400: admin_policy_enforced' })
    expect((await list()).map(m => m.email)).toEqual([ann.email])
    two.trusted.add(APP.id)
    expect(await fake.signIn(app, { email: bob.email })).toMatchObject({ state: 'connected', email: bob.email })
    expect(await fake.signIn(app, {}, cat)).toMatchObject({ state: 'connected', email: cat.email })
    expect(new Set((await list()).map(m => m.email))).toEqual(new Set([ann.email, bob.email, cat.email]))
  })
  it('keeps a pasted list until each address is connected', async () => {
    expect(await json('PUT', '/mailboxes/wanted', { emails: [' AMY@one.test ', 'amy@one.test', ann.email, 'not an address', 'dan@three.test'] })).toEqual([amy.email, 'dan@three.test'])
    expect(await fake.signIn(app, { email: amy.email })).toMatchObject({ state: 'connected', email: amy.email })
    expect(await json('GET', '/mailboxes/wanted')).toEqual(['dan@three.test'])
    // Another one was picked at Google than the one that was asked for. That one is connected, and the first is still missing.
    await json('DELETE', `/mailboxes/${(await boxOf(amy)).id}`)
    expect(await fake.signIn(app, { email: 'dan@three.test' }, amy)).toMatchObject({ state: 'connected', email: amy.email })
    expect(await json('GET', '/mailboxes/wanted')).toEqual(['dan@three.test'])
    expect(await json('PUT', '/mailboxes/wanted', { emails: [] })).toEqual([])
  })
  it('says when Google will end a sign-in because the app is not published', async () => {
    fake.published = false
    const { id } = await boxOf(ann)
    expect(await fake.signIn(app, { account: id })).toMatchObject({ state: 'connected' })
    expect((await json('GET', '/google/status')).app.done.published).toBe(false)
    const told = () => db.select().from(notifications).all().filter(x => x.title === 'Publish your Google app').map(x => x.body)
    expect(told()).toEqual([expect.stringMatching(/^Until you do, Google signs every account out after 7 days, .+@.+ on [A-Z][a-z]+ \d+\./)])
    expect((await boxOf(ann)).endsAt! / DAY).toBeCloseTo(Date.now() / DAY + 7, 1)
    // A week later.
    inAccount(id, () => patchState({ endsAt: Date.now() - 1 })); ann.revoked = true; ann.expireTokens()
    await check()
    expect(await boxOf(ann)).toMatchObject({ fix: 'sign_in', problem: expect.stringMatching(/after 7 days.*Publish it first/) })
    fake.published = true
    expect(await fake.signIn(app, { account: id })).toMatchObject({ state: 'connected' })
    expect(await boxOf(ann)).toMatchObject({ problem: null, endsAt: null })
    expect((await json('GET', '/google/status')).app.done.published).toBe(true)
  })
  it('knows it by the day it happens too, when Google says nothing beforehand', async () => {
    const { id } = await boxOf(ann), lose = async (days: number) => { inAccount(id, () => patchState({ signedInAt: Date.now() - days * DAY, endsAt: null, problem: null })); ann.revoked = true; ann.expireTokens(); await check() }
    await lose(7.02)
    expect(await boxOf(ann)).toMatchObject({ fix: 'sign_in', problem: expect.stringMatching(/after 7 days.*Publish it first/) })
    expect((await json('GET', '/google/status')).app.done.published).toBe(false)
    expect(await fake.signIn(app, { account: id })).toMatchObject({ state: 'connected' })
    // Any other day it is something else, such as a new password.
    await lose(30)
    expect(await boxOf(ann)).toMatchObject({ fix: 'sign_in', problem: expect.stringMatching(/needs you to sign in again/) })
    expect(await fake.signIn(app, { account: id })).toMatchObject({ state: 'connected' })
    expect(await boxOf(ann)).toMatchObject({ problem: null, endsAt: null })
  })
  it('brings in 90 days of older mail from each of them, only with people who are here', async () => {
    const c = person(), at = Date.now() - 20 * DAY
    bob.write(c.email!, 'From last month', { subject: 'Old', at }); bob.write('stranger@else.test', 'Nobody here', { at }); bob.write(c.email!, 'Too old', { at: at - 100 * DAY })
    amy.write(c.email!, 'To Amy', { subject: 'Older', at: at - DAY })
    expect((await boxOf(bob)).importing).toBe(true)
    for (const who of [ann, amy, bob, cat]) await inAccount((await boxOf(who)).id, async () => { while (historyPending()) await bringInHistory(() => false) })
    expect(listMessages({ contactId: c.id, limit: 50 }).map(m => [m.body, m.toAddress])).toEqual([['To Amy', amy.email], ['From last month', bob.email]])
    expect(await boxOf(bob)).toMatchObject({ importing: false })
    expect(await json('GET', `/mailboxes/${(await boxOf(bob)).id}/mail`)).toEqual({ count: 1 })
    expect(db.select().from(notifications).all().filter(x => /emailed you/.test(x.title))).toHaveLength(0)
  })
})

describe('without a main account', () => {
  const hand = (contactId: string, extra = {}) => sendMessage({ contactId, channel: 'email', subject: 'Hi', body: 'x', ...extra })
  it('writes to someone new from the first mailbox, or the one that was chosen', async () => {
    expect((await list()).map(m => m.main)).toEqual([true, false, false, false])
    expect(await json('GET', '/connections')).toMatchObject({ google: { connected: true, email: ann.email, calendar: false } })
    const annId = (await boxOf(ann)).id, bobId = (await boxOf(bob)).id
    expect(await hand(person().id)).toMatchObject({ status: 'sent', simulated: false, mailboxId: annId, fromAddress: ann.email })
    expect(await json('PATCH', `/mailboxes/${bobId}`, { main: true })).toMatchObject({ main: true })
    expect((await list())[0]).toMatchObject({ email: bob.email, main: true })
    expect(await hand(person().id)).toMatchObject({ mailboxId: bobId, fromAddress: bob.email })
    // Even in practice mode this is the real thing, as with any connected account.
    setSetting('practice_mode', true)
    expect(await hand(person().id)).toMatchObject({ simulated: false, fromAddress: bob.email })
    setSetting('practice_mode', false)
  })
  it('starts an answer from the address they wrote to, and remembers another choice for that person', async () => {
    const c = person(), annId = (await boxOf(ann)).id, bobId = (await boxOf(bob)).id, catId = (await boxOf(cat)).id
    const from = async (threadId?: string) => (await json('GET', `/mailboxes/from?contactId=${c.id}${threadId ? `&threadId=${threadId}` : ''}`)).id
    expect(await from()).toBe(bobId)
    ann.write(c.email!, 'Hello Ann', { subject: 'A question' })
    await check()
    const theirs = listMessages({ contactId: c.id, limit: 5 })[0]
    expect([await from(), await from(theirs.threadId!)]).toEqual([annId, annId])
    // It waits a few seconds for Undo, and is remembered from the start.
    const mine = await hand(c.id, { mailboxId: catId, threadId: theirs.threadId, subject: 'Re: A question', scheduledAt: Date.now() + 60_000 })
    expect([await from(), await from(theirs.threadId!)]).toEqual([catId, catId])
    await json('DELETE', `/messages/${mine.id}/scheduled`)
    expect(await from()).toBe(annId)
    await hand(c.id, { mailboxId: catId })
    expect(await from()).toBe(catId)
    await new Promise(r => setTimeout(r, 5))
    bob.write(c.email!, 'Now to Bob', { subject: 'Another one' })
    await check()
    expect(await from()).toBe(bobId)
    // The mailbox they know is gone.
    await json('DELETE', `/mailboxes/${bobId}`)
    expect(await from()).toBe(annId)
    expect(await hand(c.id)).toMatchObject({ fromAddress: ann.email })
    expect(await fake.signIn(app, { email: bob.email })).toMatchObject({ state: 'connected', account: bobId })
  })
})

describe('calendars of any account', () => {
  const at = (days: number, hour = 12) => { const d = new Date(Date.now() + days * DAY); d.setUTCHours(hour + 8, 0, 0, 0); return d.getTime() }
  const event = (id: string, startAt: number, more = {}) => ({ id, summary: id, start: { dateTime: new Date(startAt).toISOString() }, end: { dateTime: new Date(startAt + HOUR).toISOString() }, ...more })
  const google = (): Promise<GoogleCalendarView[]> => json('GET', '/calendars/google')
  const eventId = (id: string) => `crm${id.replaceAll('-', '')}`
  // Open on every day, or it matters which day of the week the tests run on.
  beforeAll(() => { db.update(calendars).set({ availability: Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map(d => [d, [{ start: '09:00', end: '17:00' }]])) }).run() })
  it('count once the account shares its calendar, which asks Google for that account only', async () => {
    const annBox = await boxOf(ann)
    expect(annBox).toMatchObject({ syncCalendar: false, calendarAllowed: false })
    expect(await google()).toEqual([])
    expect(await json('PATCH', `/mailboxes/${annBox.id}`, { syncCalendar: true })).toMatchObject({ code: 'sign_in' })
    let asked = ''
    ann.addCalendar('team@group.test', 'Team')
    ann.putEvent(event('dentist', at(3)))
    expect(await fake.signIn(app, { account: annBox.id, calendar: true }, ann, link => { asked = new URL(link).searchParams.get('scope')!; return fake.approve(link, ann) })).toMatchObject({ state: 'connected' })
    expect(asked).toContain('calendar.events')
    await check(); await google(); await settle()
    expect((await google()).map(g => [g.name, g.account, g.on, g.home])).toEqual([[ann.email, ann.email, true, true], ['Team', ann.email, false, false]])
    expect(await json('GET', '/calendars/google/access')).toEqual({ connected: true, all: true })
    expect(await json('GET', '/connections')).toMatchObject({ google: { calendar: true } })
    expect(freeSlots(listCalendars()[0].id, at(3), at(3) + 1)).toEqual([])
  })
  it('get appointments, follow changes and block times, each in its own account', async () => {
    const type = listCalendars()[0], c = person(), a = bookAppointment({ calendarId: type.id, contactId: c.id, startAt: at(5) })
    await check()
    const id = eventId(a.id), annId = (await boxOf(ann)).id
    expect(ann.events.get(id)).toMatchObject({ summary: a.title })
    expect(getAppointment(a.id)).toMatchObject({ googleEventId: id, googleCalendarId: `${annId}/${ann.email}` })
    ann.putEvent(event(id, at(6), { summary: a.title }))
    await check()
    expect(getAppointment(a.id).startAt).toBe(at(6))
    expect(bookingDoc().calendars[0].home).toBe(`${annId}/${ann.email}`)

    // A second account shares its calendar. What is planned stays where it is.
    cat.putEvent(event('gym', at(8)))
    const catId = (await boxOf(cat)).id
    expect(await fake.signIn(app, { account: catId, calendar: true })).toMatchObject({ state: 'connected' })
    await check()
    expect(cat.events.has(id)).toBe(false)
    expect(freeSlots(type.id, at(8), at(8) + 1)).toEqual([])
    const home = (await google()).find(g => g.account === cat.email)!.id
    db.update(calendars).set({ googleCalendarId: home }).where(eq(calendars.id, type.id)).run()
    const b = bookAppointment({ calendarId: type.id, contactId: c.id, startAt: at(9) })
    await check()
    expect([cat.events.has(eventId(b.id)), ann.events.has(eventId(b.id))]).toEqual([true, false])

    // Ann has to sign in again. That holds up nothing of the other one, and hers goes out afterwards.
    ann.revoked = true; ann.expireTokens()
    updateAppointment(a.id, { title: 'Hers' }); updateAppointment(b.id, { title: 'His' })
    await check()
    expect(cat.events.get(eventId(b.id))!.summary).toBe('His')
    expect(ann.events.get(id)!.summary).toBe(a.title)
    expect([(await boxOf(ann)).fix, (await boxOf(cat)).problem]).toEqual(['sign_in', null])
    expect(await fake.signIn(app, { account: annId })).toMatchObject({ state: 'connected' })
    await check()
    expect(ann.events.get(id)!.summary).toBe('Hers')
  })
  it('go to the main account when nothing else is chosen, also after another one became the main one', async () => {
    const type = listCalendars()[0]
    db.update(calendars).set({ googleCalendarId: null }).where(eq(calendars.id, type.id)).run()
    await json('PATCH', `/mailboxes/${(await boxOf(cat)).id}`, { main: true })
    expect((await google()).find(g => g.home)!.account).toBe(cat.email)
    const a = bookAppointment({ calendarId: type.id, contactId: person().id, startAt: at(12) })
    await check()
    expect(cat.events.has(eventId(a.id))).toBe(true)
  })
  it('stop counting when that is switched off, and find their appointments again', async () => {
    const type = listCalendars()[0], catId = (await boxOf(cat)).id, planned = db.select().from(appointments).all().find(a => a.startAt === at(12))!
    db.update(calendars).set({ conflictIds: [`${catId}/${cat.email}`] }).where(eq(calendars.id, type.id)).run()
    const before = cat.events.size
    expect(await json('PATCH', `/mailboxes/${catId}`, { syncCalendar: false })).toMatchObject({ syncCalendar: false, calendarAllowed: true })
    await check()
    expect((await google()).map(g => g.account)).toEqual([ann.email, ann.email])
    expect(getAppointment(planned.id)).toMatchObject({ googleEventId: null, googleCalendarId: null, status: 'confirmed' })
    // What it blocked is free again. A choice that is gone counts as none made, so Ann's calendar still blocks.
    expect(freeSlots(type.id, at(8), at(8) + 1)).toHaveLength(1)
    expect(freeSlots(type.id, at(3), at(3) + 1)).toEqual([])
    expect(await json('PATCH', `/mailboxes/${catId}`, { syncCalendar: true })).toMatchObject({ syncCalendar: true })
    await check(); await check()
    expect(getAppointment(planned.id)).toMatchObject({ googleEventId: eventId(planned.id), googleCalendarId: `${catId}/${cat.email}` })
    expect(cat.events.size).toBe(before)
    db.update(calendars).set({ conflictIds: null }).where(eq(calendars.id, type.id)).run()
  })
  it('say when only the main one of an account may be seen', async () => {
    const amyBox = await boxOf(amy)
    amy.grant = ['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/calendar.events']
    expect(await fake.signIn(app, { account: amyBox.id, calendar: true })).toMatchObject({ state: 'connected' })
    await check()
    expect(await json('GET', '/calendars/google/access')).toEqual({ connected: true, all: false, ask: amyBox.id })
    expect((await google()).filter(g => g.account === amy.email).map(g => g.name)).toEqual([amy.email])
    amy.grant = null
    expect(await fake.signIn(app, { account: amyBox.id })).toMatchObject({ state: 'connected' })
    expect(inAccount(amyBox.id, state).scopes).toContain(LIST)
    expect(await json('GET', '/calendars/google/access')).toEqual({ connected: true, all: true })
  })
})

it('lets the booking page look at the calendars of the account that gets the appointments', async () => {
  const cloudflare = await new FakeCloudflare().start()
  useFakeCloudflare(cloudflare.url); Object.assign(timing, { retry: 1, look: 1, looks: 3, push: 1, request: 2_000 })
  try {
    expect(await json('POST', '/cloud/connect', { token: cloudflare.addToken([cloudflare.addAccount()]) })).toMatchObject({ connected: true, calendarLive: false })
    const link = new URL((await json('POST', '/cloud/calendar')).url)
    expect([link.searchParams.get('client_id'), link.searchParams.get('login_hint')]).toEqual([APP.id, cat.email])
    const end = (who: FakeAccount, at: URL) => app.request(`http://localhost:4747/api/google/callback?${new URLSearchParams(fake.approve(at.href, who))}`, { headers: { host: 'localhost:4747' } }, { door: 'home' })
    expect((await end(ann, link)).headers.get('location')).toBe('/settings/connections?calendar=error&why=wrong_account#cloud')
    expect((await end(cat, new URL((await json('POST', '/cloud/calendar')).url))).headers.get('location')).toBe('/settings/connections?calendar=live#cloud')
    expect(await json('GET', '/cloud/status')).toMatchObject({ calendarLive: true })
    // Only what belongs to that account. The others go by what the CRM last told the page.
    expect(Object.values(bookingDoc().google)).toEqual([cat.email])
    expect(Object.keys(bookingDoc().google)[0]).toBe(bookingDoc().calendars[0].home)
    await json('POST', '/cloud/disconnect', { remove: true })
  } finally { cloudflare.stop() }
})

describe('data from an older copy of the CRM', () => {
  /** What was saved when the main account had an app of its own, and the mailboxes had another. */
  async function older(both: boolean) {
    await reset()
    db.delete(settings).where(eq(settings.key, 'google_app')).run(); db.delete(settings).where(eq(settings.key, 'google_app_secret')).run()
    const main = { clientId: PERSONAL.id, app: 'personal', email: fake.email, ownAddresses: [fake.email], connectedAt: 1, syncMail: true, syncCalendar: true, signatureFromCrm: true, inviteGuests: false, historyDoneTo: [Date.now(), 'x'] }
    const access = fake.newToken(['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/calendar.events'], PERSONAL.id)
    setSetting('google', main); setSecret('google_secret', PERSONAL.secret); setSecret('google_tokens', { refreshToken: fake.refreshTokens.at(-1), accessToken: access, expiresAt: Date.now() + HOUR })
    if (!both) return
    setSetting('google_app', { clientId: APP.id }); setSecret('google_app_secret', APP.secret)
    const annAccess = ann.newToken(['https://www.googleapis.com/auth/gmail.modify'], APP.id)
    db.insert(mailboxes).values({ id: 'box-1', email: ann.email }).run()
    setSetting('google:box-1', { app: 'work', signedWith: APP.id, scopes: ['https://www.googleapis.com/auth/gmail.modify'], email: ann.email, ownAddresses: [ann.email], connectedAt: 2, syncMail: true, syncCalendar: false, historyDoneTo: [0, ''] }); setSecret('google_tokens:box-1', { refreshToken: ann.refreshTokens.at(-1), accessToken: annAccess, expiresAt: Date.now() + HOUR })
  }
  it('goes on working with the app it had, which then asks for one that lets everyone in', async () => {
    await older(false)
    expect(await json('GET', '/google/status')).toMatchObject({ connected: true, email: fake.email, syncCalendar: true, app: { ready: true, personal: true, clientId: PERSONAL.id } })
    fake.expireTokens(); fake.refreshes = 0
    expect(await check()).toEqual([null])
    expect(fake.refreshes).toBe(1)
    expect((await fake.signIn(app, {}, ann)).says).toBe('Error 403: client_user_mismatch')
    // A new app for everyone. The main account stays signed in with the old one until it signs in again.
    expect(await (await fake.setUp(app)).json()).toMatchObject({ ready: true, personal: false, clientId: APP.id })
    fake.expireTokens()
    expect(await check()).toEqual([null])
    expect(await fake.signIn(app, {}, ann)).toMatchObject({ state: 'connected' })
    expect(getSetting('google_secret')).toBe(PERSONAL.secret)
    expect(await fake.signIn(app, { account: 'main' })).toMatchObject({ state: 'connected' })
    expect(getSetting('google_secret')).toBeNull()
    fake.expireTokens()
    expect(await check()).toEqual([null, null])
  })
  it('uses the app of the mailboxes for everyone when there were two', async () => {
    await older(true)
    expect(await json('GET', '/google/status')).toMatchObject({ app: { ready: true, personal: false, clientId: APP.id } })
    fake.expireTokens(); ann.expireTokens()
    expect(await check()).toEqual([null, null])
    let used = ''
    expect(await fake.signIn(app, { account: 'main' }, fake, link => { used = new URL(link).searchParams.get('client_id')!; return fake.approve(link, fake) })).toMatchObject({ state: 'connected' })
    expect(used).toBe(APP.id)
    expect(accountIds()).toEqual(['main', 'box-1'])
    // Its old secret stopped working. Signing in again solves that, without another secret.
    await older(true); fake.expireTokens(); fake.secrets.set(PERSONAL.id, 'GOCSPX-changed-since-then')
    expect(await check()).toEqual(['sign_in', null])
    expect(await json('GET', '/google/status')).toMatchObject({ app: { ready: true } })
    expect(await fake.signIn(app, { account: 'main' })).toMatchObject({ state: 'connected' })
    expect(await check()).toEqual([null, null])
  })
  it('moves on to a new app one account at a time', async () => {
    await reset()
    await fake.setUp(app)
    for (const who of [ann, cat]) await fake.signIn(app, {}, who)
    const next = { id: '554433221100-another0000.apps.googleusercontent.com', secret: 'GOCSPX-another-secret-3' }
    fake.secrets.set(next.id, next.secret)
    expect(await (await fake.setUp(app, next)).json()).toMatchObject({ ready: true, clientId: next.id })
    ann.expireTokens(); cat.expireTokens()
    expect(await check()).toEqual([null, null])
    await fake.signIn(app, { account: (await boxOf(ann)).id })
    expect(Object.keys(getSetting<object>('google_old_apps')!)).toEqual([APP.id])
    await fake.signIn(app, { account: (await boxOf(cat)).id })
    expect(getSetting('google_old_apps')).toBeNull()
    ann.expireTokens(); cat.expireTokens()
    expect(await check()).toEqual([null, null])
  })
})
