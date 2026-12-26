import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { MailboxView } from '../shared/campaigns.ts'
import { isOwn } from '../shared/campaigns.ts'
import { MY_ACCOUNT, type ConnectionCard } from '../shared/connections.ts'
import type { NeedStates } from '../shared/needs.ts'
import { FIRST_ID } from '../shared/team.ts'
import { findTool } from '../server/ai/all-tools.ts'
import { lookAt } from '../server/ai/screen.ts'
import { app } from '../server/app.ts'
import { contacts, db, mailboxes, members, notifications, settings, sqlite } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled } from '../server/lib/bus.ts'
import { getSetting, removeSetting, setAccount, setSetting } from '../server/lib/settings.ts'
import { stopAll } from '../server/lib/ticker.ts'
import { accountIds, inAccount, mainAccount, patchState, pointAtFakeGoogle } from '../server/providers/google-auth.ts'
import { calendarIdle } from '../server/providers/google-calendar.ts'
import { bringInHistory, historyPending } from '../server/providers/google-mail.ts'
import { checkGoogle, startGoogle } from '../server/providers/google-sync.ts'
import { createContact } from '../server/services/contacts.ts'
import { listMessages } from '../server/services/conversations.ts'
import { dns, mailRules } from '../server/services/mailboxes.ts'
import { sendMessage } from '../server/services/messages.ts'
import { boxFor } from '../server/workflows/boxes.ts'
import { FakeGoogle, type FakeAccount } from './google-fake.ts'
import { ask, signIn } from './team-world.ts'

/** Everybody's own account stands under My profile, what is there once for the business under Connections, and every one is asked whose emails come in. */
const fake = await new FakeGoogle('robin@acme.test').start(), second = fake.add('robin@home.test'), info = fake.add('info@acme.test'), cold = fake.add('hello@send.test'), kims = fake.add('kim@acme.test'), adas = fake.add('ada@acme.test')
const json = async <T = any>(method: string, path: string, body?: unknown): Promise<T> => (await app.request(`http://localhost:4747/api${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' })).json() as Promise<T>
const list = () => json<MailboxView[]>('GET', '/mailboxes'), boxOf = async (who: FakeAccount) => (await list()).find(m => m.email === who.email)!
const me = async () => json<{ id: string; alone: boolean }>('GET', '/me'), own = async (id?: string) => { const who = id ? { id, alone: false } : await me(); return (await list()).filter(m => isOwn(m, who)).map(m => m.email).sort() }
const settle = async () => { await eventsSettled(); await calendarIdle(); await eventsSettled() }
const check = async () => { await settle(); for (const id of accountIds()) await inAccount(id, checkGoogle); await settle() }
const older = async () => { for (const id of accountIds()) await inAccount(id, async () => { while (historyPending()) await bringInHistory(() => false) }); await settle() }
const card = async () => (await json<ConnectionCard[]>('GET', '/connections/cards')).find(c => c.key === 'google')!, states = () => json<NeedStates>('GET', '/connections/needs')
/** Where the buttons are: My profile says `mine` and asks for the calendar, the others only want email. */
const mine = { mine: 'true', calendar: true } as { calendar: boolean }
const news = () => db.select().from(notifications).all().filter(n => /sign in again/.test(n.title)).map(n => [n.memberId, n.link])
const signedOut = async (who: FakeAccount) => { db.delete(notifications).run(); who.revoked = true; who.expireTokens(); await check(); who.revoked = false; return news() }

beforeAll(() => {
  seed(); setAccount({ timezone: 'America/Los_Angeles', ownerName: 'Robin Reed' })
  pointAtFakeGoogle(fake.url, { retryMs: 2, requestMs: 3000, sendMs: 3000, lookupMs: 2, paceMs: 0 })
  dns.txt = async () => []; dns.mx = async () => []
  startGoogle(); stopAll()
})
afterAll(() => fake.stop())
beforeEach(async () => { await settle(); for (const a of fake.accounts) a.calm() })

describe('somebody alone', () => {
  it('has the Google app first and their own account after it, and everything leads to what is still missing', async () => {
    expect([(await card()).state, (await states()).google, (await states()).google_calendar]).toEqual(['off', 'off', 'off'])
    await fake.setUp(app)
    expect(await card()).toMatchObject({ state: 'started', detail: 'The Google app is ready. Your own account is still missing.', problem: null })
    expect([(await states()).google, (await states()).google_calendar]).toEqual(['soon', 'soon'])
    expect(await fake.signIn(app, mine, fake)).toMatchObject({ state: 'connected', account: 'main' })
    expect(await card()).toMatchObject({ state: 'on', detail: fake.email, problem: null })
    expect([(await states()).google, (await states()).google_calendar]).toEqual(['on', 'on'])
    expect(await boxOf(fake)).toMatchObject({ memberId: FIRST_ID, main: true, syncCalendar: true })
  })
  it('sees under My profile what they connected there, and not what only automations send from', async () => {
    await fake.signIn(app, mine, second); await fake.signIn(app, {}, info); await fake.signIn(app, {}, cold)
    expect(await own()).toEqual([second.email, fake.email].sort())
    expect(await boxOf(info)).toMatchObject({ memberId: null, syncCalendar: false })
    // It stays theirs without its calendar too.
    await json('PATCH', `/mailboxes/${(await boxOf(second)).id}`, { syncCalendar: false }); await settle()
    expect(await own()).toContain(second.email)
    await json('PATCH', `/mailboxes/${(await boxOf(second)).id}`, { syncCalendar: true })
  })
  it('finds there what was connected before there was such a place, without signing in again', async () => {
    db.update(mailboxes).set({ memberId: null }).run()
    expect(await own()).toEqual([second.email, fake.email].sort())
    expect((await list()).every(m => m.connected && !m.problem)).toBe(true)
  })
  it('can be taken there by Ask AI', () => { expect(findTool('open_screen')!.description).toMatch(/\/settings\/<profile \([^)]*email and calendar\)/); expect(lookAt(MY_ACCOUNT).text).toContain('Name: Robin Reed') })
  it('hears where to sign in again: at their own account, or among the mailboxes', async () => {
    expect(await signedOut(second)).toEqual([[null, MY_ACCOUNT]])
    expect((await card()).problem).toMatchObject({ fix: { label: 'Sign in again', account: { email: second.email } }, inside: false })
    expect(await signedOut(info)).toEqual([[null, `/workflows?tab=mailboxes&box=${(await boxOf(info)).id}`]])
    expect((await card()).problem).toMatchObject({ fix: { label: 'See all of them', url: '/workflows?tab=mailboxes' } })
    for (const a of [second, info]) await fake.signIn(app, { account: (await boxOf(a)).id }, a)
    await check()
    expect((await card()).problem).toBeNull()
  })
  it('finds each one where it was after its calendar was switched on or off, and after it became the main one', async () => {
    const id = async (a: FakeAccount) => (await boxOf(a)).id, shared = async () => { const mine = await own(); return (await list()).map(m => m.email).filter(e => !mine.includes(e)).sort() }
    expect([(await boxOf(second)).memberId, await shared()]).toEqual([null, [cold.email, info.email].sort()])
    await json('PATCH', `/mailboxes/${await id(second)}`, { syncCalendar: false }); await settle(); expect(await shared()).toEqual([cold.email, info.email].sort())
    await json('PATCH', `/mailboxes/${await id(second)}`, { syncCalendar: true })
    expect(await fake.signIn(app, { account: await id(info), calendar: true }, info)).toMatchObject({ state: 'connected' }); expect(await boxOf(info)).toMatchObject({ syncCalendar: true })
    await json('PATCH', `/mailboxes/${await id(cold)}`, { main: true }); expect(await shared()).toEqual([cold.email, info.email].sort())
    await json('PATCH', '/mailboxes/main', { main: true }); expect(await shared()).toEqual([cold.email, info.email].sort())
  })
  it('is told what is missing when the account is there and the app is not', async () => {
    const app = getSetting('google_app'), secret = db.select().from(settings).where(eq(settings.key, 'google_app_secret')).get()!
    removeSetting('google_app_secret')
    expect((await card()).problem).toMatchObject({ text: expect.stringMatching(/Your account is here, but your Google app has no secret/), inside: true })
    setSetting('google_app', app); db.insert(settings).values(secret).run()
    expect((await card()).problem).toBeNull()
  })
})

describe('whose emails come in', () => {
  it('starts the same for the first one and for every later one, and each asks once', async () => {
    for (const a of [fake, second, info, cold]) expect(await boxOf(a), a.email).toMatchObject({ newContactsFromMail: false, knownOnly: true, asksWhose: true })
    const known = createContact({ name: 'Ann Known', email: 'ann@client.test' })
    for (const a of [fake, cold]) { a.write(`Before <old.${a.email.split('@')[0]}@else.test>`, 'Last week', { at: Date.now() - 7 * 86_400_000 }); a.write('Ann Known <ann@client.test>', `Hi ${a.email}`); a.write(`Stranger <to.${a.email.split('@')[0]}@else.test>`, 'Hello') }
    await check(); await older()
    expect(listMessages({ contactId: known.id }).map(m => m.body).sort()).toEqual([`Hi ${cold.email}`, `Hi ${fake.email}`])
    const strangers = () => db.select().from(contacts).all().map(c => c.email).filter(e => e?.endsWith('@else.test'))
    expect(strangers()).toEqual([])
    // Either answer ends the question.
    expect(await json('PATCH', '/mailboxes/main', { newContactsFromMail: true })).toMatchObject({ newContactsFromMail: true, asksWhose: false })
    expect(await json('PATCH', `/mailboxes/${(await boxOf(cold)).id}`, { newContactsFromMail: false })).toMatchObject({ newContactsFromMail: false, asksWhose: false })
    for (const a of [fake, cold]) { a.write(`Other <new.${a.email.split('@')[0]}@else.test>`, 'Hello'); a.write('Shop <news@shop.test>', 'Sale', { headers: 'List-Unsubscribe: <mailto:x@shop.test>' }) }
    await check(); await older()
    // Also who wrote while the question was still open, but nobody from before it was connected.
    expect(strangers().sort()).toEqual(['new.robin@else.test', 'to.robin@else.test'])
    expect(db.select().from(notifications).all().map(n => n.title).filter(t => /emailed you/.test(t) && !/Ann/.test(t))).toEqual(['Other emailed you'])
    expect(db.select().from(contacts).where(eq(contacts.email, 'news@shop.test')).all()).toEqual([])
  })
  it('does not ask again after signing in again, and never about what was connected before', async () => {
    await fake.signIn(app, { account: 'main' }, fake)
    expect((await boxOf(fake)).asksWhose).toBe(false)
    const old = getSetting<Record<string, unknown>>(`google:${(await boxOf(info)).id}`)!
    delete old.asksWhose; setSetting(`google:${(await boxOf(info)).id}`, old)
    expect((await boxOf(info)).asksWhose).toBe(false)
  })
  it('stays as it is for both when another mailbox becomes the main one', async () => {
    const id = (await boxOf(cold)).id, rules = () => ['main', id].map(x => mailRules(x).everyone)
    // The way it was kept for mailboxes that were added before.
    db.update(mailboxes).set({ knownOnly: false }).where(eq(mailboxes.id, id)).run()
    expect(rules()).toEqual([true, true])
    await json('PATCH', `/mailboxes/${id}`, { main: true }); expect([mainAccount(), rules()]).toEqual([id, [true, true]])
    await json('PATCH', '/mailboxes/main', { newContactsFromMail: false })
    const other = (await boxOf(info)).id
    await json('PATCH', `/mailboxes/${other}`, { main: true }); expect([rules(), mailRules(other).everyone]).toEqual([[false, true], false])
    await json('PATCH', '/mailboxes/main', { main: true }); expect([rules(), mailRules(other).everyone]).toEqual([[false, true], false])
  })
  it('begins anew with another account in the same place, and goes on when only the key was lost', async () => {
    await json('PATCH', '/mailboxes/main', { newContactsFromMail: true })
    removeSetting('google_tokens'); expect(await fake.signIn(app, { account: 'main' }, fake)).toMatchObject({ state: 'connected' })
    expect(await boxOf(fake)).toMatchObject({ newContactsFromMail: true, asksWhose: false })
    await json('DELETE', '/mailboxes/main'); const other = fake.add('robin.new@acme.test')
    expect(await fake.signIn(app, mine, other)).toMatchObject({ state: 'connected', account: 'main' })
    expect(await boxOf(other)).toMatchObject({ newContactsFromMail: false, knownOnly: true, asksWhose: true })
    await json('DELETE', '/mailboxes/main'); await fake.signIn(app, mine, fake); await json('PATCH', '/mailboxes/main', { newContactsFromMail: false })
  })
  it('is known to the inbox, together with whether anything came in at all', async () => {
    expect((await json('GET', '/conversations/counts')).mail).toBe(true)
    sqlite.exec("update messages set provider = 'practice' where provider = 'gmail' and direction = 'in'")
    expect((await json('GET', '/conversations/counts')).mail).toBe(false)
  })
})

describe('the switch of a mailbox for automations', () => {
  it('stops only automations: writing by hand, incoming email and the calendar go on', async () => {
    const { id } = await boxOf(second), c = createContact({ name: 'Bea Hand', email: 'bea@client.test' }), w = { settings: { email: { mailboxes: [id] } }, id: 'w', practice: false } as never
    expect(boxFor(w, c.id, false)).toEqual({ id })
    await json('PATCH', `/mailboxes/${id}`, { paused: true })
    expect(boxFor(w, c.id, false)).toMatchObject({ wait: expect.stringContaining('is paused') })
    expect(await sendMessage({ contactId: c.id, channel: 'email', subject: 'By hand', body: 'x', mailboxId: id })).toMatchObject({ status: 'sent', mailboxId: id })
    second.write('Bea Hand <bea@client.test>', 'Got it'); await check()
    expect(listMessages({ contactId: c.id }).map(m => m.direction)).toEqual(['out', 'in'])
    second.putEvent({ id: 'lunch', status: 'confirmed', summary: 'Lunch', start: { dateTime: new Date(Date.now() + 3_600_000).toISOString() }, end: { dateTime: new Date(Date.now() + 7_200_000).toISOString() } })
    const titles = async () => (await json<{ title: string }[]>('GET', `/appointments/google?from=${Date.now()}&to=${Date.now() + 86_400_000}`)).map(e => e.title)
    inAccount(id, () => patchState({ calendarReadAt: 0 })); await check()
    expect(await titles()).toContain('Lunch')
    await json('PATCH', `/mailboxes/${id}`, { paused: false })
  })
})

describe('once there is a team', () => {
  let kim = '', ada = ''
  /** The browser of a teammate at the door for the team. */
  const connect = async (who: string, account: FakeAccount, own = true) => {
    const tag = crypto.randomUUID(), page = await ask(who, 'GET', `/google/open?${new URLSearchParams({ tag, ...(own && { mine: 'true', calendar: 'true' }) })}`), answer = fake.approve(page.headers.get('location')!, account)
    await app.request(`http://localhost:4747/api/google/callback?${new URLSearchParams(answer)}`, { headers: { host: 'localhost:4747', cookie: page.headers.get('set-cookie')!.split(';')[0] } }, { door: 'home' })
    return json('GET', `/google/open/${tag}`)
  }
  beforeAll(async () => {
    db.update(mailboxes).set({ memberId: null }).run()
    const { added } = await json('POST', '/team', { people: [{ name: 'Kim Lee', email: 'kim@acme.test' }], role: 'member', sees: 'all', rights: { automations: true } }); kim = added[0].id
    ada = (await json('POST', '/team', { people: [{ name: 'Ada Admin', email: 'ada@acme.test' }], role: 'admin', sees: 'all' })).added[0].id
    db.update(members).set({ status: 'active' }).run(); for (const id of [FIRST_ID, kim, ada]) signIn(id)
  })
  it('everything that stood under My profile is still the owner\'s, and the rest is the team\'s', async () => {
    expect(await own(FIRST_ID)).toEqual([second.email, fake.email].sort())
    for (const a of [info, cold]) expect((await boxOf(a)).memberId).toBeNull()
    // Nobody reads the titles in a private calendar because somebody was added.
    expect((await (await ask(kim, 'GET', `/appointments/google?from=${Date.now()}&to=${Date.now() + 86_400_000}`)).json() as { title: string }[]).map(e => e.title)).not.toContain('Lunch')
  })
  it('a teammate and an admin connect their own the same way, are asked the same, and hear themselves when it needs them', async () => {
    expect([await connect(kim, kims), await connect(ada, adas)]).toMatchObject([{ state: 'connected' }, { state: 'connected' }])
    expect([await own(kim), await own(ada)]).toEqual([[kims.email], [adas.email]])
    for (const [who, a] of [[kim, kims], [ada, adas]] as const) {
      expect(await boxOf(a)).toMatchObject({ newContactsFromMail: false, asksWhose: true })
      expect(await signedOut(a)).toEqual([[who, MY_ACCOUNT]])
      expect(await (await ask(who, 'PATCH', `/mailboxes/${(await boxOf(a)).id}`, { newContactsFromMail: true })).json()).toMatchObject({ newContactsFromMail: true, asksWhose: false })
    }
    // Not even the owner answers for them.
    expect((await ask(FIRST_ID, 'PATCH', `/mailboxes/${(await boxOf(kims)).id}`, { newContactsFromMail: false })).status).toBe(403)
  })
  it('tells a teammate whose inbox is empty, also when others got email long ago', async () => {
    fake.write('Ann Known <ann@client.test>', 'For the owner'); await check()
    db.update(contacts).set({ assignedId: FIRST_ID }).run()
    const mail = async (who: string, whose: string) => (await (await ask(who, 'GET', `/conversations/counts${whose && `?who=${whose}`}`)).json() as { mail: boolean }).mail
    expect([await mail(kim, 'both'), await mail(kim, ''), await mail(FIRST_ID, 'both')]).toEqual([false, true, true])
  })
  it('nobody takes an inbox of the team for their own by connecting it once more', async () => {
    expect(await connect(ada, info)).toMatchObject({ state: 'failed', why: 'taken' })
    expect(await connect(ada, info, false)).toMatchObject({ state: 'connected' })
    // Signing the owner's in again from anywhere leaves it the owner's.
    await fake.signIn(app, { account: (await boxOf(second)).id }, second)
    expect([(await boxOf(info)).memberId, (await boxOf(second)).memberId]).toEqual([null, FIRST_ID])
  })
  it('who may write automations sends them from the team\'s mailboxes, their own and what is open to them', async () => {
    const make = async (who: string, boxes: string[]) => { const res = await ask(who, 'POST', '/workflows', { name: 'Outreach', list: true }), { id, settings: s } = await res.json() as any; return { starts: s.email.mailboxes, saved: await ask(who, 'PATCH', `/workflows/${id}`, { settings: { email: { mailboxes: boxes } } }) } }
    const [team, sender, hers, his] = await Promise.all([info, cold, kims, second].map(boxOf))
    const mineToo = await make(kim, [team.id, sender.id, hers.id])
    expect(mineToo.saved.status).toBe(200); expect((await mineToo.saved.json() as any).settings.email.mailboxes).toEqual([team.id, sender.id, hers.id])
    // A new list begins with all of them.
    expect(mineToo.starts.toSorted()).toEqual([team.id, sender.id, hers.id].sort())
    expect((await make(kim, [his.id])).saved.status).toBe(403)
    await json('PATCH', `/mailboxes/${his.id}`, { othersSend: true })
    expect((await make(kim, [his.id])).saved.status).toBe(200)
  })
})
