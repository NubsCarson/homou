import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { MailboxView } from '../shared/campaigns.ts'
import type { SendAs, Speaker, SpeakerAnswer } from '../shared/team.ts'
import { FIRST_ID } from '../shared/team.ts'
import type { ConversationView, MessageView } from '../shared/types.ts'
import { app } from '../server/app.ts'
import { sqlite } from '../server/db/index.ts'
import { eventsSettled, runAs } from '../server/lib/bus.ts'
import { removeSetting, setAccount, setSetting } from '../server/lib/settings.ts'
import { stopAll } from '../server/lib/ticker.ts'
import { accountIds, inAccount, mainAccount, pointAtFakeGoogle, state } from '../server/providers/google-auth.ts'
import { calendarIdle } from '../server/providers/google-calendar.ts'
import { historyPending } from '../server/providers/google-mail.ts'
import { checkGoogle, googleStatus, startGoogle } from '../server/providers/google-sync.ts'
import { changeState, getState, timing as phoneTiming, useFakeTwilio } from '../server/providers/twilio-api.ts'
import { syncNow } from '../server/providers/twilio-sync.ts'
import { connectionCards } from '../server/services/connection-tests.ts'
import { noteConsent } from '../server/services/consent.ts'
import { eyesOf, memberOf, savePerson } from '../server/services/members.ts'
import { dns, listMailboxes } from '../server/services/mailboxes.ts'
import { deliverDue, receiveMessage, sendMessage } from '../server/services/messages.ts'
import { speakerFor, type SpeakerQuestion } from '../server/services/speaker.ts'
import { SID, startFakeTwilio, TOKEN } from './fake-twilio.ts'
import { APP, FakeGoogle, type FakeAccount } from './google-fake.ts'
import { ADA, ask, changeKim, DAY, KIM, makeTeam, NOW, put, SAM, SETS, SHARED, WORD, withDigits } from './team-world.ts'

/** Email and the inbox of several people: who a message goes out from, who has read what, whose mailbox is whose. */
const ONE = '+14155550100', KIMS = '+14155550134', SAMS = '+14155550135'
const get = <T = Record<string, any>>(q: string, ...v: unknown[]) => sqlite.prepare(q).get(...v) as T
const all = <T = Record<string, any>>(q: string, ...v: unknown[]) => sqlite.prepare(q).all(...v) as T[]
const run = (q: string, ...v: unknown[]) => sqlite.prepare(q).run(...v)
const as = <T>(id: string, fn: () => T) => runAs({ actor: 'me', by: id, eyes: eyesOf(memberOf(id)!), looks: false, depth: 0 }, fn)
const robot = <T>(fn: () => T, more = {}) => runAs({ actor: 'workflow', by: null, eyes: null, looks: false, depth: 1, ...more }, fn)
const json = async <T = any>(res: Response | Promise<Response>, status = 200) => { const r = await res; expect(r.status, await r.clone().text()).toBe(status); return r.json() as Promise<T> }
const news = (id: string) => all<{ title: string }>('select title from notifications where member_id = ? and read_at is null order by created_at, rowid', id).map(n => n.title).filter(t => !/private notice/.test(t))
const settle = async () => { await eventsSettled(); await calendarIdle(); await eventsSettled() }
const check = async () => { await settle(); for (const id of accountIds()) await inAccount(id, checkGoogle); await settle() }

const google = await new FakeGoogle('olive@acme.test').start(), kims = google.add('kim@acme.test'), sams = google.add('sam@acme.test'), shared = google.add('info@acme.test')
let twilio: Awaited<ReturnType<typeof startFakeTwilio>>
/** The browser of a teammate: it keeps its cookies, and asks at the door for the team. */
async function signIn(who: string, account: FakeAccount, { back = 'http://localhost:4747', other = false, ...query }: { back?: string; other?: boolean; mine?: string; calendar?: string } = {}) {
  const tag = crypto.randomUUID(), host = new URL(back).host, away = !host.startsWith('localhost')
  const page = await ask(who, 'GET', `/google/open?${new URLSearchParams({ tag, mine: 'true', ...query })}`, undefined, away ? { host, cookie: `__Host-crm=${tokenOf(who)}` } : {}), link = page.headers.get('location')
  expect(link, await page.clone().text()).toBeTruthy()
  const cookie = page.headers.get('set-cookie')!.split(';')[0], answer = google.approve(link!, account)
  await app.request(`${back}/api/google/callback?${new URLSearchParams(answer)}`, { headers: { host, ...(!other && { cookie }) } }, { door: away ? 'team' : 'home' })
  return { link: new URL(link!), cookie: page.headers.get('set-cookie')!, ...(await json(ask(FIRST_ID, 'GET', `/google/open/${tag}`))) }
}
const tokens = new Map<string, string>()
const tokenOf = (id: string) => tokens.get(id)!
const boxOf = (a: FakeAccount) => listMailboxes().find(m => m.email === a.email)!

beforeAll(async () => {
  makeTeam('all')
  removeSetting('practice_mode'); for (const key of ['google_tokens', `google_tokens:${SETS.kim.box}`, `google_tokens:${SETS.sam.box}`]) removeSetting(key)
  sqlite.exec("delete from google_events; delete from google_calendars; delete from mailboxes; update contacts set sample = 0; delete from messages where status = 'scheduled'")
  setAccount({ emailSignature: 'Olive Owner, Acme' })
  pointAtFakeGoogle(google.url, { retryMs: 2, requestMs: 3000, sendMs: 3000, lookupMs: 2, paceMs: 0 })
  dns.txt = async () => []; dns.mx = async () => []
  startGoogle(); stopAll()
  await google.connect(app)
  run("update mailboxes set member_id = 'owner' where id = 'main'")
  Object.assign(phoneTiming, { buildPoll: 1, lookups: [5, 5], sendTimeout: 300, retry: 1 })
  twilio = await startFakeTwilio(); useFakeTwilio(twilio.url)
  const home = (path: string, body: unknown) => app.request(`http://localhost:4747/api/phone${path}`, { method: 'POST', headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }, { door: 'home' })
  await json(home('/connect', { accountSid: SID, authToken: TOKEN }))
  for (const n of [ONE, KIMS, SAMS]) await json(home('/use', { sid: twilio.addNumber(n).sid, takeOver: true }))
  changeState(s => { for (const l of s.lines) l.readyAt = Date.now() - 600_000 })
  twilio.messaging = [{ sid: 'MGregistered', numbers: twilio.numbers.map(x => x.sid), campaign: 'VERIFIED' }]
  await syncNow()
  expect(getState()!.lines).toHaveLength(3)
  put('numbers', { number: KIMS, member_id: KIM }); put('numbers', { number: SAMS, member_id: SAM })
  await settle()
}, 60_000)
afterAll(async () => { google.stop(); await twilio.close() })
beforeEach(() => { sqlite.exec('savepoint one'); google.calls.length = 0 })
afterEach(async () => { await settle(); sqlite.exec('rollback to one; release one') })

const { kim, sam, nobody } = new Proxy({} as typeof SETS, { get: (_, k: 'kim') => new Proxy({}, { get: (_t, f: 'contact') => SETS[k][f] }) })
const addressOf = (who: 'kim' | 'sam' | 'nobody') => `${WORD[who].toLowerCase()}@example.com`
const wrote = (to: FakeAccount, from: string, more = {}) => to.write(from, 'What does it cost?', { subject: 'A question', ...more })
const text = (contactId: string, more = {}) => sendMessage({ contactId, channel: 'sms', body: 'Hello', to: '+16285550123', ...more })
const email = (contactId: string, more = {}) => sendMessage({ contactId, channel: 'email', subject: 'Hi', body: 'Hello', ...more })

describe('who a message goes out from', () => {
  const asks = (q: Omit<SpeakerQuestion, 'channel'> & { channel?: SpeakerQuestion['channel'] }) => speakerFor({ channel: 'email', ...q })
  it('is the writer\'s own number, then the one they know, and says which one they wrote to', () => {
    run("insert into messages (id, conversation_id, contact_id, channel, direction, status, provider, from_address, to_address, source, created_at) values ('in1', ?, ?, 'sms', 'in', 'received', 'twilio', '+16285550123', ?, 'contact', ?)", kim.conversation, kim.contact, ONE, NOW)
    const from = (id: string, picked?: string) => as(id, () => speakerFor({ contactId: kim.contact, channel: 'sms', picked }))
    expect(from(KIM)).toMatchObject({ memberId: KIM, number: KIMS, name: 'Kim Lee', theirs: ONE, note: null })
    expect(from(KIM, ONE)).toMatchObject({ memberId: KIM, number: ONE })
    // The owner has none, so it is the one they know. Nobody but an admin takes somebody else's.
    expect(from(FIRST_ID)).toMatchObject({ memberId: FIRST_ID, number: ONE, name: 'Olive Owner' })
    expect(from(FIRST_ID)).not.toHaveProperty('theirs')
    expect(() => from(KIM, SAMS)).toThrow('Sam Rivera\'s number')
    expect(from(ADA, SAMS)).toMatchObject({ memberId: ADA, number: SAMS })
    expect(as(KIM, () => speakerFor({ contactId: nobody.contact, channel: 'voice' }))).toMatchObject({ number: KIMS })
    // Somebody who only knows Sam's number does not hear from it when the owner writes.
    run("update messages set to_address = ? where id = 'in1'", SAMS)
    expect(from(FIRST_ID)).toMatchObject({ number: ONE, theirs: SAMS })
    // All of them taken: nothing is left, and that is said.
    put('numbers', { number: ONE, member_id: SAM })
    expect(from(ADA)).toEqual({ nothing: 'You have no number yet.' })
  })
  it('takes the next number and says so when their own cannot text', () => {
    changeState(s => { s.lines.find(l => l.number === KIMS)!.goneAt = NOW })
    try { expect(as(KIM, () => speakerFor({ contactId: kim.contact, channel: 'sms' }))).toMatchObject({ number: ONE, note: expect.stringMatching(/so this goes out from \(415\) 555-0100/) }) } finally { changeState(s => { delete s.lines.find(l => l.number === KIMS)!.goneAt }) }
  })
  it('is never the owner\'s mailbox when a teammate has none, and nothing leaves', async () => {
    expect(as(KIM, () => asks({ contactId: kim.contact }))).toEqual({ nothing: 'You have no mailbox yet.' })
    expect(await json(ask(KIM, 'GET', `/speaker?contactId=${kim.contact}&channel=email`))).toEqual({ nothing: 'You have no mailbox yet.' })
    const said = await json(ask(KIM, 'POST', '/messages', { contactId: kim.contact, channel: 'email', subject: 'Hi', body: 'Hello' }), 409)
    expect(said).toMatchObject({ error: 'You have no mailbox yet.', code: 'not_connected' })
    expect(google.count(/messages\/send/)).toBe(0)
    // One click for an office with one address: the others may send from it.
    await json(ask(FIRST_ID, 'PATCH', '/mailboxes/main', { othersSend: true }))
    expect(as(KIM, () => asks({ contactId: kim.contact }))).toMatchObject({ memberId: KIM, mailboxId: 'main', name: 'Kim Lee', signature: '' })
  })
  it('goes by the thread, then what they know, then the writer\'s own, then the main one', async () => {
    await signIn(KIM, kims); await signIn(SAM, sams); await signIn(FIRST_ID, shared, { mine: 'false' })
    const [k, s, team] = [boxOf(kims).id, boxOf(sams).id, boxOf(shared).id], box = (id: string, q = {}) => (as(id, () => asks({ contactId: nobody.contact, ...q })) as { mailboxId: string }).mailboxId
    expect(get('select member_id from mailboxes where id = ?', team)).toEqual({ member_id: null })
    expect([box(KIM), box(SAM), box(FIRST_ID), box(ADA)]).toEqual([k, s, 'main', 'main'])
    const came = (id: string, at: string | null, thread: string) => put('messages', { id, conversation_id: nobody.conversation, contact_id: nobody.contact, channel: 'email', direction: 'in', status: 'received', provider: 'gmail', provider_id: id, thread_id: thread, mailbox_id: at, source: 'contact', created_at: Date.now() + (n += 1000) })
    let n = 0
    came('a', team, 't-team')
    expect([box(KIM), box(SAM), box(FIRST_ID)]).toEqual([team, team, team])
    came('b', s, 't-sam')
    // Sam's is not Kim's to send from. The customer wrote there, and the box says so.
    expect(as(KIM, () => asks({ contactId: nobody.contact }))).toMatchObject({ mailboxId: k, theirs: s })
    expect([box(KIM, { threadId: 't-team' }), box(KIM, { threadId: 't-sam' }), box(SAM), box(ADA, { threadId: 't-sam' })]).toEqual([team, k, s, s])
    run('update mailboxes set others_send = 1 where id = ?', s)
    expect([box(KIM, { threadId: 't-sam' }), box(KIM)]).toEqual([s, k])
    run('update mailboxes set others_send = 0 where id = ?', s)
    expect(() => as(KIM, () => asks({ contactId: nobody.contact, picked: s }))).toThrow('Only Sam Rivera sends from that mailbox')
    expect(await json(ask(KIM, 'POST', '/messages', { contactId: nobody.contact, channel: 'email', body: 'x', mailboxId: s }), 403)).toMatchObject({ code: 'no_right' })
  })
  it('puts mailbox, name, signature and writer together, on the way out and in the CRM', async () => {
    await signIn(KIM, kims)
    savePerson(KIM, { signature: 'Kim at Acme' })
    const m = await as(KIM, () => email(kim.contact)), raw = kims.sent().at(-1)!.raw
    expect(m).toMatchObject({ status: 'sent', memberId: KIM, mailboxId: boxOf(kims).id, fromAddress: 'kim@acme.test' })
    expect(raw).toMatch(/^From: Kim Lee <kim@acme\.test>/m)
    expect(raw).toContain('Kim at Acme'); expect(raw).not.toContain('Olive')
    expect(get('select member_id from email_sends where message_id = ?', m.id)).toEqual({ member_id: KIM })
    // {{user.x}} is whoever writes.
    expect(await json(ask(KIM, 'POST', '/messages/fill', { contactId: kim.contact, texts: ['{{user.first_name}}'] }))).toMatchObject({ texts: ['Kim'] })
    // An admin who helps out sends as themselves, whatever stands on that mailbox.
    run("update mailboxes set name = 'Kim from Acme', signature = 'Only Kim' where id = ?", boxOf(kims).id)
    await as(ADA, () => email(kim.contact, { mailboxId: boxOf(kims).id }))
    expect(kims.sent().at(-1)!.raw).toMatch(/^From: Ada Admin </m); expect(kims.sent().at(-1)!.raw).not.toContain('Only Kim')
    await as(KIM, () => email(kim.contact))
    expect(kims.sent().at(-1)!.raw).toMatch(/^From: Kim from Acme </m)
  })
  it('stays the same when it is tried again later, whoever does that', async () => {
    await signIn(KIM, kims)
    kims.trouble(/\/send/, { status: 400, body: { error: { code: 400, message: 'No', errors: [] } } })
    const m = await as(KIM, () => email(kim.contact))
    expect(m.status).toBe('failed')
    expect(await json<MessageView>(ask(SAM, 'POST', `/messages/${m.id}/retry`), 404)).toBeTruthy()
    expect(await json<MessageView>(ask(ADA, 'POST', `/messages/${m.id}/retry`))).toMatchObject({ status: 'sent', memberId: KIM, fromAddress: 'kim@acme.test' })
    expect(kims.sent().at(-1)!.raw).toMatch(/^From: Kim Lee </m)
  })
  it('is what an automation was told, and otherwise what it says for that', async () => {
    await signIn(KIM, kims)
    const box = boxOf(kims).id, from = (contactId: string, sendAs?: SendAs, channel: 'email' | 'sms' = 'email'): SpeakerAnswer => robot(() => speakerFor({ contactId, channel, as: sendAs }))
    expect(from(kim.contact, { kind: 'assigned', otherwise: 'skip' })).toMatchObject({ memberId: KIM, mailboxId: box, name: 'Kim Lee', note: null })
    expect(from(kim.contact, { kind: 'assigned', otherwise: 'skip' }, 'sms')).toMatchObject({ memberId: KIM, number: KIMS })
    expect(from(sam.contact, { kind: 'assigned', otherwise: 'skip' })).toEqual({ skip: 'Sam Rivera has no mailbox, so this was skipped' })
    expect(from(nobody.contact, { kind: 'assigned', otherwise: 'skip' })).toEqual({ skip: 'Nobody is assigned, so this was skipped' })
    expect(from(sam.contact, { kind: 'assigned', otherwise: { id: KIM } })).toMatchObject({ memberId: KIM, mailboxId: box, note: expect.stringMatching(/Sam Rivera has no mailbox/) })
    expect(from(sam.contact, { kind: 'member', id: SAM, otherwise: 'usual' })).toMatchObject({ mailboxId: 'main', note: 'Sam Rivera has no mailbox, so this goes out the usual way' })
    // Told nothing, it is the way it always was, whoever set it off.
    for (const by of [null, KIM]) expect(robot(() => speakerFor({ contactId: nobody.contact, channel: 'email' }), { by })).toMatchObject({ memberId: FIRST_ID, mailboxId: 'main', name: 'Olive Owner', signature: 'Olive Owner, Acme' })
    // It is written down as whom, and the source still says it was an automation.
    expect(await robot(() => email(kim.contact, { as: { kind: 'member', id: KIM, otherwise: 'skip' } }))).toMatchObject({ source: 'workflow', memberId: KIM, mailboxId: box })
    await expect(robot(() => email(sam.contact, { as: { kind: 'assigned', otherwise: 'skip' } }))).rejects.toMatchObject({ code: 'skipped' })
    // What was chosen when it was asked or planned stays, together with the person.
    const kept = robot(() => speakerFor({ contactId: sam.contact, channel: 'email', picked: 'main', as: { kind: 'member', id: KIM, otherwise: 'usual' } }))
    expect(kept).toMatchObject({ memberId: KIM, mailboxId: 'main', name: 'Kim Lee' })
    expect(robot(() => speakerFor({ contactId: sam.contact, channel: 'sms', picked: [ONE], as: { kind: 'member', id: KIM, otherwise: 'usual' } }))).toMatchObject({ memberId: KIM, number: ONE, name: 'Kim Lee' })
    // Trouble with the sign-in is no reason to write from somebody else.
    run("update settings set value = json_set(value, '$.problem', 'sign_in') where key = ?", `google:${box}`)
    expect(from(kim.contact, { kind: 'assigned', otherwise: 'usual' })).toMatchObject({ mailboxId: box })
  })
  it('is not somebody who is paused, by text the same as by email, or one customer would hear from two people', () => {
    const from = (contactId: string, as: SendAs, channel: 'sms' | 'email') => robot(() => speakerFor({ contactId, channel, as })), usual = { kind: 'assigned', otherwise: 'usual' } as const
    changeKim({ status: 'paused' })
    try {
      for (const channel of ['sms', 'email'] as const) {
        expect(from(SETS.kim.contact, usual, channel)).toMatchObject({ memberId: channel === 'sms' ? null : FIRST_ID, note: 'Kim Lee is not here right now, so this goes out the usual way' })
        expect(from(SETS.kim.contact, { kind: 'member', id: KIM, otherwise: 'skip' }, channel)).toEqual({ skip: 'Kim Lee is not here right now, so this was skipped' })
      }
    } finally { changeKim({ status: 'active' }) }
  })
  it('says which number somebody heard from last, when they have not answered yet', () => {
    const olive = () => as(FIRST_ID, () => speakerFor({ contactId: SETS.nobody.contact, channel: 'sms' })) as Speaker
    run('delete from messages where contact_id = ?', SETS.nobody.contact); run('delete from calls where contact_id = ?', SETS.nobody.contact)
    expect(olive().theirs).toBeUndefined()
    const c = { conversation_id: SETS.nobody.conversation, contact_id: SETS.nobody.contact, channel: 'sms', provider: 'twilio' }
    put('messages', { id: 'heard', ...c, direction: 'out', status: 'delivered', body: 'Hi', from_address: KIMS, member_id: KIM, created_at: NOW })
    expect(olive()).toMatchObject({ number: ONE, theirs: KIMS })
    // Where they wrote to themselves still says more.
    put('messages', { id: 'wrote', ...c, direction: 'in', status: 'received', body: 'Hi', to_address: SAMS, created_at: NOW - DAY })
    expect(olive()).toMatchObject({ number: ONE, theirs: SAMS })
  })
  it('is whoever asked AI for it, and never whoever says yes to an agent', async () => {
    await signIn(KIM, kims)
    const asked = put('ai_runs', { id: 'asked', kind: 'assistant', member_id: KIM, status: 'running' }), agents = put('ai_runs', { id: 'agents', kind: 'agent', agent_id: SHARED.agent, member_id: null, status: 'running' })
    const from = (runId: string, by: string, sendAs?: SendAs) => runAs({ actor: 'agent', by, runId, eyes: null, looks: false, depth: 1 }, () => speakerFor({ contactId: nobody.contact, channel: 'email', as: sendAs }))
    expect([from(asked, KIM), from(asked, FIRST_ID)]).toMatchObject([{ memberId: KIM, mailboxId: boxOf(kims).id }, { memberId: KIM }])
    expect(from(agents, KIM)).toMatchObject({ memberId: FIRST_ID, mailboxId: 'main' })
    expect(from(agents, SAM, { kind: 'member', id: KIM, otherwise: 'skip' })).toMatchObject({ memberId: KIM, mailboxId: boxOf(kims).id })
  })
  it('writes down the mailbox also when it is only played, in a team and alone', async () => {
    await signIn(KIM, kims)
    const box = boxOf(kims).id, played = (more = {}) => robot(() => email(kim.contact, { practice: true, ...more }))
    expect(await played({ mailboxId: box })).toMatchObject({ simulated: true, mailboxId: box, memberId: KIM })
    expect(await played({ as: { kind: 'assigned', otherwise: 'skip' } })).toMatchObject({ simulated: true, mailboxId: box, memberId: KIM })
    noteConsent(kim.contact, { how: 'you', phone: '+16285550123', info: true, marketing: true })
    expect(await robot(() => text(kim.contact, { practice: true, as: { kind: 'member', id: KIM, otherwise: 'usual' } }))).toMatchObject({ simulated: true, memberId: KIM })
    run("delete from members where id <> 'owner'"); run('update mailboxes set member_id = null')
    expect(await played({ mailboxId: box })).toMatchObject({ simulated: true, mailboxId: box, memberId: null })
    expect(google.count(/messages\/send/)).toBe(0)
  })
  it('really texts from their number', async () => {
    expect(await as(KIM, () => text(kim.contact))).toMatchObject({ status: 'sent', fromAddress: KIMS, memberId: KIM })
    expect(twilio.messages[0]).toMatchObject({ from: KIMS })
    expect(await as(FIRST_ID, () => text(kim.contact))).toMatchObject({ fromAddress: ONE, memberId: FIRST_ID })
  })
})

describe('the inbox of each person', () => {
  const see = (id: string, path = `/conversations/${nobody.conversation}`) => json<ConversationView>(ask(id, 'GET', path)), counts = (id: string) => json<Record<string, number>>(ask(id, 'GET', '/conversations/counts'))
  const patch = (id: string, body: unknown) => json<ConversationView>(ask(id, 'PATCH', `/conversations/${nobody.conversation}`, body))
  const writes = (at = Date.now()) => robot(() => receiveMessage({ channel: 'sms', from: '+14155550130', to: ONE, body: 'Are you there?', provider: 'twilio', providerId: crypto.randomUUID(), createdAt: at }))!
  it('is read by one and new for the others, until each of them opens it', async () => {
    expect([(await see(KIM)).unread, (await see(ADA)).unread, (await see(FIRST_ID)).unread]).toEqual([1, 1, 1])
    const before = await counts(ADA)
    expect((await patch(KIM, { unread: 0 })).unread).toBe(0)
    expect([(await see(KIM)).unread, (await see(ADA)).unread, (await see(FIRST_ID)).unread]).toEqual([0, 1, 1])
    expect([(await counts(KIM)).unread, (await counts(ADA)).unread]).toEqual([before.unread - 1, before.unread])
    await patch(FIRST_ID, { unread: 0 })
    expect([(await see(KIM)).unread, (await see(ADA)).unread, (await see(FIRST_ID)).unread]).toEqual([0, 1, 0])
    // Marked by hand, and only for her.
    await patch(KIM, { unread: 1 })
    expect([(await see(KIM)).unread, (await see(FIRST_ID)).unread]).toEqual([1, 0])
    await patch(KIM, { unread: 0 })
    // An email that was written before she looked and only comes in now is new all the same.
    writes(Date.now() - 60_000)
    expect([(await see(KIM)).unread, (await see(FIRST_ID)).unread]).toEqual([1, 1])
    const list = await json<ConversationView[]>(ask(KIM, 'GET', '/conversations?view=unread'))
    expect(list.map(c => c.id)).toContain(nobody.conversation)
  })
  it('puts something aside for one of them, and brings it back only there', async () => {
    const open = async (id: string) => (await json<ConversationView[]>(ask(id, 'GET', '/conversations?view=open'))).some(c => c.id === nobody.conversation)
    await patch(KIM, { snoozedUntil: Date.now() + DAY })
    expect([await open(KIM), await open(ADA), await open(FIRST_ID), (await counts(KIM)).snoozed, (await counts(FIRST_ID)).snoozed]).toEqual([false, true, true, 1, 0])
    run('update conversation_marks set snoozed_until = 1 where member_id = ?', KIM)
    await robot(deliverDue)
    expect([await open(KIM), await see(KIM)]).toMatchObject([true, { unread: 1, snoozedUntil: null }])
    expect(news(KIM).at(-1)).toBe('Freemarker Person is back in your inbox')
    expect(news(FIRST_ID).join()).not.toContain('back in your inbox')
    // A new message brings it back as well.
    await patch(KIM, { snoozedUntil: Date.now() + DAY }); writes()
    expect(await open(KIM)).toBe(true)
  })
  it('is closed for everybody, and the first person\'s own work as it always did', async () => {
    await patch(KIM, { status: 'closed' })
    expect([(await see(ADA)).status, (await see(ADA)).unread, (await see(KIM)).unread]).toEqual(['closed', 0, 0])
    writes()
    expect([(await see(ADA)).status, (await see(ADA)).unread, (await see(KIM)).unread]).toEqual(['open', 1, 1])
    await patch(FIRST_ID, { status: 'closed' })
    expect(await see(FIRST_ID)).toMatchObject({ status: 'closed', unread: 0, snoozedUntil: null })
  })
  it('tells whose contact it is and whose number it was, and else everybody, until somebody answers', async () => {
    robot(() => receiveMessage({ channel: 'sms', from: '+14155550120', to: KIMS, body: 'Hi', provider: 'twilio', providerId: 'x1' }))
    expect([KIM, SAM, ADA, FIRST_ID].map(id => news(id).filter(t => /texted you/.test(t)))).toEqual([['Sammarker Person texted you'], ['Sammarker Person texted you'], [], []])
    writes()
    const heard = () => [KIM, SAM, ADA, FIRST_ID].map(id => news(id).filter(t => /^Freemarker/.test(t)).length)
    // Sam only sees his own, so he hears nothing.
    expect(heard()).toEqual([1, 0, 1, 1])
    await json(ask(ADA, 'POST', '/messages', { contactId: nobody.contact, channel: 'sms', body: 'Yes', to: '+14155550130' }))
    expect(heard()).toEqual([0, 0, 0, 0])
    // Whoever answered has read it. For the others it is still new.
    expect([(await see(ADA)).unread, (await see(KIM)).unread]).toEqual([0, 1])
    expect((await json<(ConversationView & { lastMemberId: string })[]>(ask(KIM, 'GET', '/conversations?view=all'))).find(c => c.id === nobody.conversation)!.lastMemberId).toBe(ADA)
  })
  it('keeps "read" the same in their own Gmail and nobody else\'s', async () => {
    await signIn(KIM, kims); await check()
    const mail = wrote(kims, addressOf('nobody')); await check()
    expect([(await see(KIM)).unread, mail.labelIds.includes('UNREAD')]).toEqual([1, true])
    await patch(FIRST_ID, { unread: 0 }); await check()
    expect(mail.labelIds).toContain('UNREAD')
    await patch(KIM, { unread: 0 }); await check()
    expect(mail.labelIds).not.toContain('UNREAD')
    // And the other way round: read in her Gmail, it is read for her.
    const next = wrote(kims, addressOf('nobody'), { subject: 'Another' }); await check()
    expect([(await see(KIM)).unread, (await see(FIRST_ID)).unread]).toEqual([1, 1])
    kims.relabel(next.id, [], ['UNREAD']); await check()
    expect([(await see(KIM)).unread, (await see(FIRST_ID)).unread]).toEqual([0, 1])
    await patch(FIRST_ID, { unread: 0 }); await patch(FIRST_ID, { unread: 1 })
    expect(inAccount(boxOf(kims).id, state).toUnread).toEqual([])
    await check()
    expect(next.labelIds).not.toContain('UNREAD')
  })
})

describe('two people, one customer', () => {
  const post = (id: string, body: object) => ask(id, 'POST', '/messages', { contactId: nobody.contact, channel: 'sms', to: '+14155550130', ...body })
  it('says that somebody answered since, and sends nothing until told to', async () => {
    const seenId = nobody.planned && get("select id from messages where contact_id = ? and channel = 'sms' order by created_at desc", nobody.contact).id
    const kimsAnswer = await json<MessageView>(post(KIM, { body: 'From Kim', seenId }))
    const said = await json(post(ADA, { body: 'From Ada', seenId }), 409)
    expect(said).toMatchObject({ code: 'answered', error: expect.stringMatching(/^Kim Lee answered \d+ seconds? ago\.$/), data: { by: KIM } })
    expect(all("select body from messages where body like 'From %'")).toEqual([{ body: 'From Kim' }])
    expect((await json<MessageView>(post(ADA, { body: 'From Ada', seenId, again: true }))).status).toBe('sent')
    // Having seen it, or being the one who wrote it, is no reason to ask.
    await json(post(KIM, { body: 'From Kim too', seenId: get("select id from messages where body = 'From Ada'").id }))
    await json(post(KIM, { body: 'From Kim again', seenId: kimsAnswer.id, again: true }))
  })
  it('counts one that still waits to go out, and not what an automation sent', async () => {
    const seenId = SETS.nobody.text
    await robot(() => sendMessage({ contactId: nobody.contact, channel: 'comment', body: 'By itself' })); await robot(() => email(nobody.contact))
    await json(post(ADA, { body: 'Nobody else', seenId }))
    run("delete from messages where body = 'Nobody else'")
    await as(KIM, () => sendMessage({ contactId: nobody.contact, channel: 'sms', to: '+14155550130', body: 'In a moment', scheduledAt: Date.now() + 8_000 }))
    expect(await json(post(ADA, { body: 'Me too', seenId }), 409)).toMatchObject({ error: 'Kim Lee has an answer waiting to go out.' })
  })
  it('gives a new contact to whoever answers first, and only then', async () => {
    const whose = () => get('select assigned_id from contacts where id = ?', nobody.contact).assigned_id
    await json(post(KIM, { body: 'One' }))
    expect(whose()).toBeNull()
    setSetting('new_contacts', { to: { kind: 'first' }, ownNumber: true })
    await json(ask(ADA, 'POST', '/messages', { contactId: nobody.contact, channel: 'comment', body: 'Who takes this?' })); await robot(() => email(nobody.contact))
    expect(whose()).toBeNull()
    await json(post(KIM, { body: 'Two' }))
    expect(whose()).toBe(KIM)
    await json(post(ADA, { body: 'Three' }))
    expect(whose()).toBe(KIM)
  })
  it('names a teammate in a comment, who hears of it, and nobody is let in quietly', async () => {
    const post = (body: object) => ask(ADA, 'POST', '/messages', { contactId: nobody.contact, channel: 'comment', body: '@Kim can you take this?', ...body })
    expect(await json(post({ mentionIds: [KIM] }))).toMatchObject({ memberId: ADA, mentionIds: [KIM] })
    expect(get("select title, kind, mail from notifications where member_id = ? and kind = 'mention'", KIM)).toEqual({ title: 'Ada Admin mentioned you: Freemarker Person', kind: 'mention', mail: 'due' })
    const made = () => get("select count(*) n from messages where channel = 'comment' and contact_id = ?", nobody.contact).n
    expect(await json(post({ mentionIds: [SAM] }), 409)).toMatchObject({ code: 'not_seen', error: 'Sam Rivera does not see Freemarker Person.', data: { ids: [SAM] } })
    expect(made()).toBe(1)
    await json(post({ mentionIds: [SAM], again: true }))
    expect(get("select count(*) n from notifications where member_id = ? and kind = 'mention'", SAM)).toEqual({ n: 0 })
    await json(ask(ADA, 'POST', `/contacts/${nobody.contact}/followers`, { ids: [SAM] })); await json(post({ mentionIds: [SAM] }))
    expect(get("select count(*) n from notifications where member_id = ? and kind = 'mention'", SAM)).toEqual({ n: 1 })
  })
  it('lets nobody change the words that go out in somebody else\'s name, and anybody stop them', async () => {
    const m = await as(ADA, () => sendMessage({ contactId: kim.contact, channel: 'sms', to: '+14155550110', body: 'Tomorrow', scheduledAt: Date.now() + DAY }))
    expect(await json(ask(KIM, 'PATCH', `/messages/${m.id}/scheduled`, { body: 'Never' }), 403)).toMatchObject({ error: expect.stringMatching(/^Ada Admin wrote this/) })
    expect(get('select body from messages where id = ?', m.id)).toEqual({ body: 'Tomorrow' })
    await json(ask(KIM, 'DELETE', `/messages/${m.id}/scheduled`))
    const own = await as(KIM, () => sendMessage({ contactId: kim.contact, channel: 'sms', to: '+14155550110', body: 'Mine', scheduledAt: Date.now() + DAY }))
    expect(await json(ask(ADA, 'PATCH', `/messages/${own.id}/scheduled`, { body: 'Corrected' }))).toMatchObject({ body: 'Corrected', memberId: KIM })
    // It goes out as hers, long after she closed the browser, and that it went wrong is hers to hear.
    const fine = await as(KIM, () => sendMessage({ contactId: kim.contact, channel: 'sms', to: '+14155550110', body: 'Later', scheduledAt: Date.now() + 1 }))
    run('update messages set scheduled_at = ? where id = ?', Date.now() - 1, fine.id); await robot(deliverDue)
    expect(get("select member_id from activities where type = 'sms_sent' and json_extract(meta, '$.messageId') = ?", fine.id)).toEqual({ member_id: KIM })
    run('update messages set scheduled_at = ? where id = ?', Date.now() - 1, own.id); run('update contacts set dnd = ? where id = ?', '{"sms":true}', kim.contact)
    await robot(deliverDue)
    expect(news(KIM).join()).toContain('Your text to Kimmarker Person was not sent')
    expect(news(ADA).join()).not.toContain('was not sent')
  })
})

describe('a teammate\'s own mailbox', () => {
  it('is connected by themselves, for themselves: calendar on, only people who are here, nothing old, never the main one', async () => {
    kims.write(addressOf('kim'), 'From long ago', { subject: 'Old', at: Date.now() - 20 * DAY })
    expect(await signIn(KIM, kims, { mine: 'false' })).toMatchObject({ state: 'connected', email: 'kim@acme.test' })
    const box = boxOf(kims)
    expect(box).toMatchObject({ memberId: KIM, othersSend: false, main: false, syncCalendar: true, syncMail: true, newContactsFromMail: false, importing: false })
    expect([mainAccount(), inAccount(box.id, historyPending)]).toEqual(['main', false])
    wrote(kims, addressOf('kim'), { subject: 'New' }); wrote(kims, 'stranger@else.test'); await check()
    expect(all("select subject from messages where mailbox_id = ?", box.id)).toEqual([{ subject: 'New' }])
    expect(get("select count(*) n from contacts where email = 'stranger@else.test'").n).toBe(0)
  })
  it('is nobody else\'s to change, open or take off, not even the owner\'s', async () => {
    await signIn(KIM, kims)
    const at = `/mailboxes/${boxOf(kims).id}`
    for (const who of [FIRST_ID, ADA, SAM]) for (const [method, body] of [['PATCH', { othersSend: true }], ['DELETE', undefined]] as const) expect((await ask(who, method, at, body)).status).toBe(403)
    expect(await json(ask(KIM, 'PATCH', at, { othersSend: true }))).toMatchObject({ othersSend: true })
    await json(ask(KIM, 'PATCH', at, { main: true }), 403)
    // She can give it to the team. From then on everybody writes from it.
    expect(await json(ask(KIM, 'PATCH', at, { memberId: null }))).toMatchObject({ memberId: null, othersSend: false })
    expect(as(SAM, () => speakerFor({ contactId: sam.contact, channel: 'email', picked: boxOf(kims).id }))).toMatchObject({ memberId: SAM })
    expect(await json(ask(ADA, 'PATCH', at, { memberId: SAM }))).toMatchObject({ memberId: SAM })
    await json(ask(FIRST_ID, 'PATCH', '/mailboxes/main', { memberId: KIM }), 409)
  })
  it('stays out of the main place also when nothing else is connected', async () => {
    removeSetting('google_tokens')
    await signIn(KIM, kims, { calendar: 'true' })
    expect([boxOf(kims).id === 'main', boxOf(kims).main, mainAccount()]).toEqual([false, false, 'main'])
    expect(as(FIRST_ID, () => speakerFor({ contactId: nobody.contact, channel: 'email' }))).toEqual({ nothing: 'You have no mailbox yet.' })
  })
  it('comes back from Google to the address of the team, which Google has to know once', async () => {
    setSetting('team_address', 'https://crm.acme.test')
    withDigits()
    for (const id of [KIM, FIRST_ID]) { const token = crypto.randomUUID(), { fingerprint } = await import('../server/services/sign-in.ts'); put('sessions', { id: fingerprint(token), member_id: id, seen_at: Date.now(), ends_at: Date.now() + DAY, proved_at: Date.now() }); tokens.set(id, token) }
    const status = async (who: string) => (await ask(who, 'GET', '/google/status', undefined, { host: 'crm.acme.test', cookie: `__Host-crm=${tokenOf(who)}` })).json() as Promise<any>
    expect(await status(KIM)).toMatchObject({ app: { redirectUri: 'https://crm.acme.test/api/google/callback' }, teamUri: { works: false } })
    await expect(signIn(KIM, kims, { back: 'https://crm.acme.test' })).rejects.toThrow('redirect_uri_mismatch')
    google.addresses.add('https://crm.acme.test/api/google/callback')
    const done = await signIn(KIM, kims, { back: 'https://crm.acme.test' })
    expect(done.link.searchParams.get('redirect_uri')).toBe('https://crm.acme.test/api/google/callback')
    expect(done).toMatchObject({ state: 'connected' }); expect(done.cookie).toMatch(/^__Host-crm-google=.*HttpOnly.*Secure/)
    expect(await status(FIRST_ID)).toMatchObject({ teamUri: { url: 'https://crm.acme.test/api/google/callback', works: true } })
  })
  it('checks the file from Google for the address the steps were read at, and not for the one of the computer', async () => {
    setSetting('team_address', 'https://crm.acme.test'); withDigits()
    const token = crypto.randomUUID(), { fingerprint } = await import('../server/services/sign-in.ts'); put('sessions', { id: fingerprint(token), member_id: FIRST_ID, seen_at: Date.now(), ends_at: Date.now() + DAY, proved_at: Date.now() }); tokens.set(FIRST_ID, token)
    const online = 'https://crm.acme.test/api/google/callback', home = 'http://localhost:4747/api/google/callback'
    const bring = (...redirect_uris: string[]) => json(ask(FIRST_ID, 'POST', '/google/app', { pasted: JSON.stringify({ web: { client_id: APP.id, client_secret: APP.secret, redirect_uris } }) }, { host: 'crm.acme.test', cookie: `__Host-crm=${token}` }))
    expect(await bring(home)).toMatchObject({ redirectUri: online, done: { address: false } })
    expect(await bring(online)).toMatchObject({ redirectUri: online, done: { address: true } })
  })
  it('needs the owner once the CRM runs at another address, until they added it at Google', async () => {
    const card = () => connectionCards().find(c => c.key === 'google')!.problem?.text ?? null, there = () => googleStatus('team').teamUri?.works
    setSetting('team_address', 'https://crm.acme.test'); withDigits()
    // At the computer itself everything goes on.
    expect(card()).toBeNull()
    process.env.CRM_HOST = 'cloudflare'
    try {
      expect(card()).toMatch(/Google does not know the new address/)
      await json(ask(KIM, 'POST', '/google/address'), 403); expect(there()).toBe(false)
      expect(await json(ask(FIRST_ID, 'POST', '/google/address'))).toMatchObject({ teamUri: { works: true } })
      expect(card()).toBeNull()
      // A domain of their own is one more.
      setSetting('team_address', 'https://crm.acme.example')
      expect([there(), card()]).toEqual([false, expect.stringMatching(/new address/)])
    } finally { delete process.env.CRM_HOST }
  })
  it('is not finished by another browser, or it could end up with a colleague', async () => {
    expect(await signIn(SAM, google, { other: true })).toMatchObject({ state: 'failed', why: 'elsewhere' })
    expect(get('select member_id from mailboxes where id = ?', 'main')).toEqual({ member_id: FIRST_ID })
    // Nor is one that belongs to somebody here already taken over.
    expect(await signIn(SAM, google)).toMatchObject({ state: 'failed', why: 'taken' })
    await signIn(KIM, kims); expect(await signIn(SAM, kims)).toMatchObject({ why: 'taken' }); expect(boxOf(kims).memberId).toBe(KIM)
    // Whoever was let go in the meantime does not finish theirs.
    const page = await ask(SAM, 'GET', '/google/open?tag=late&mine=true'), answer = google.approve(page.headers.get('location')!, sams)
    run("update members set status = 'left' where id = ?", SAM)
    await app.request(`http://localhost:4747/api/google/callback?${new URLSearchParams(answer)}`, { headers: { host: 'localhost:4747', cookie: page.headers.get('set-cookie')!.split(';')[0] } }, { door: 'home' })
    expect(accountIds()).toHaveLength(2)
  })
  it('goes on in the ordinary browser when the desktop app shows the online CRM, where nobody is signed in', async () => {
    const host = 'crm.acme.test', at = (path: string, cookie?: string) => app.request(`https://${host}${path}`, { headers: { host, ...(cookie && { cookie }) } }, { door: 'team' })
    google.addresses.add(`https://${host}/api/google/callback`)
    const begin = async (tag: string) => (await json<{ url: string }>(ask(SAM, 'POST', `/google/open?tag=${tag}&mine=true`, undefined, { host, cookie: `__Host-crm=${tokenOf(SAM)}` }))).url
    setSetting('team_address', `https://${host}`)
    withDigits()
    const token = crypto.randomUUID(), { fingerprint } = await import('../server/services/sign-in.ts'); put('sessions', { id: fingerprint(token), member_id: SAM, seen_at: Date.now(), ends_at: Date.now() + DAY, proved_at: Date.now() }); tokens.set(SAM, token)
    // Without being signed in: the old way is refused, the link says whose it is and does nothing yet.
    expect((await at('/api/google/open?tag=x')).status).toBe(401)
    const url = await begin('app'), page = await at(url), text = await page.text()
    expect(page.status).toBe(200); expect(text).toContain('Sam'); expect(page.headers.get('set-cookie')).toBeNull(); expect(text).not.toContain('close()')
    const on = await at(`${url}&yes=1`), cookie = on.headers.get('set-cookie')!.split(';')[0]
    expect(on.status).toBe(302)
    // Good once.
    const again = await at(`${url}&yes=1`)
    expect(again.status).toBe(200); expect(await again.text()).toContain('not good any more')
    expect(await (await at('/api/google/go?ticket=nothing&yes=1')).text()).toContain('not good any more')
    await at(`/api/google/callback?${new URLSearchParams(google.approve(on.headers.get('location')!, sams))}`, cookie)
    expect(await json(ask(FIRST_ID, 'GET', '/google/open/app'))).toMatchObject({ state: 'connected' })
    expect(boxOf(sams).memberId).toBe(SAM)
    // Only the browser that went on can finish it.
    const other = await at(`${await begin('other')}&yes=1`)
    await at(`/api/google/callback?${new URLSearchParams(google.approve(other.headers.get('location')!, sams))}`)
    expect(await json(ask(FIRST_ID, 'GET', '/google/open/other'))).toMatchObject({ state: 'failed', why: 'elsewhere' })
  })
  it('needs no cookie at the computer itself, where the desktop app begins and the browser ends', async () => {
    expect(await google.signIn(app, {}, shared)).toMatchObject({ state: 'connected' })
    expect(boxOf(shared).memberId).toBeNull()
  })
  it('says who has to sign in again to that person', async () => {
    await signIn(KIM, kims); kims.revoked = true; kims.expireTokens(); await check(); kims.revoked = false
    expect(news(KIM).join()).toContain('kim@acme.test needs you to sign in again')
    expect(news(FIRST_ID).join()).not.toContain('sign in again')
  })
  it('counts what everybody sent today, whoever asks', async () => {
    run("update email_sends set mailbox_id = 'main', practice = 0, sent_at = ?", Date.now())
    changeKim({ sees: 'own' })
    const today = async (id: string) => (await json<MailboxView[]>(ask(id, 'GET', '/mailboxes'))).find(m => m.id === 'main')!.sentToday
    const counted = await today(FIRST_ID)
    expect(counted).toBeGreaterThan(1); expect(await today(KIM)).toBe(counted)
    changeKim({ sees: 'all' })
  })
})

describe('email that comes in', () => {
  it('never makes a teammate a contact, unless they are one', async () => {
    await inAccount('main', () => json(ask(FIRST_ID, 'PATCH', '/mailboxes/main', { newContactsFromMail: true })))
    const known = () => all('select email from contacts where email in (?, ?)', 'sam@example.com', 'somebody@else.test')
    wrote(google, 'Sam Rivera <sam@example.com>'); wrote(google, 'somebody@else.test'); await check()
    expect(known()).toEqual([{ email: 'somebody@else.test' }])
    put('contacts', { id: 'sam-too', first_name: 'Sam', email: 'sam@example.com' })
    wrote(google, 'Sam Rivera <sam@example.com>', { subject: 'As a customer' }); await check()
    expect(all("select subject from messages where contact_id = 'sam-too'")).toEqual([{ subject: 'As a customer' }])
  })
  it('is kept once when it reaches two teammates, and both hear of it', async () => {
    await signIn(KIM, kims); await signIn(SAM, sams); await check()
    const same = `From: ${addressOf('sam')}\nTo: kim@acme.test, sam@acme.test\nSubject: To both\nMessage-ID: <both@mail.test>\nContent-Type: text/plain\n\nHi`
    kims.deliver(same); sams.deliver(same); await check()
    expect(all("select id from messages where subject = 'To both'")).toHaveLength(1)
    expect([KIM, SAM, ADA].map(id => news(id).filter(t => /emailed you/.test(t)).length)).toEqual([1, 1, 0])
  })
  const withFile = `From: ${WORD.sam.toLowerCase()}@example.com\nTo: olive@acme.test\nSubject: The contract\nMessage-ID: <file@mail.test>\nContent-Type: multipart/mixed; boundary="x"\n\n--x\nContent-Type: text/plain\n\nHere it is\n--x\nContent-Type: application/pdf; name="contract.pdf"\nContent-Disposition: attachment; filename="contract.pdf"\nContent-Transfer-Encoding: base64\n\nSGVsbG8=\n--x\nContent-Type: application/pdf; name="more.pdf"\nContent-Disposition: attachment; filename="more.pdf"\nContent-Transfer-Encoding: base64\n\nSGVsbG8=\n--x--`
  it('never leaves its attachments with nobody, not while it loads and not when that fails', async () => {
    const files = () => all("select contact_id c, message_id is not null m from files where name in ('contract.pdf', 'more.pdf')")
    const between: unknown[] = []
    google.onCall = key => { if (/attachments/.test(key)) between.push(...files()) }
    google.deliver(withFile); google.trouble(/attachments/, { status: 400, body: { error: { code: 400, message: 'No', errors: [] } } }, 1)
    await check()
    expect([files(), between]).toEqual([[], []])
    google.deliver(withFile.replace('file@', 'again@')); await check()
    google.onCall = null
    expect(between).toEqual([])
    expect(files()).toEqual([{ c: SETS.sam.contact, m: 1 }, { c: SETS.sam.contact, m: 1 }])
  })
})
