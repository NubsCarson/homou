import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { MailboxView } from '../shared/campaigns.ts'
import type { ConversationView, MessageView } from '../shared/types.ts'
import type { LeftOut, LeftOutView } from '../shared/views.ts'
import { app } from '../server/app.ts'
import { contacts, conversations, db, messages, notifications } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent, type CrmEvent } from '../server/lib/bus.ts'
import { getSetting, setAccount, setSetting } from '../server/lib/settings.ts'
import { stopAll } from '../server/lib/ticker.ts'
import { accountIds, inAccount, patchState, pointAtFakeGoogle } from '../server/providers/google-auth.ts'
import { bringInHistory, historyPending } from '../server/providers/google-mail.ts'
import { checkGoogle, startGoogle } from '../server/providers/google-sync.ts'
import { personName, saidName } from '../server/providers/mail-kind.ts'
import { meantFor } from '../server/services/strangers.ts'
import { createCompany } from '../server/services/companies.ts'
import { createContact, findByAddress, getContact } from '../server/services/contacts.ts'
import { ensureConversation, getConversation, listConversations, listMessages, updateConversation } from '../server/services/conversations.ts'
import { dns, senderFor } from '../server/services/mailboxes.ts'
import { deliverDue, receiveMessage, sendMessage } from '../server/services/messages.ts'
import { bringBack } from '../server/services/trash.ts'
import { FakeGoogle, type FakeAccount } from './google-fake.ts'

/** The main account (robin) only knows people who are here. Ann and Bob are mailboxes for campaigns, and were told to take everyone. */
const fake = await new FakeGoogle().start(), ann = fake.add('ann@work-one.test'), bob = fake.add('bob@work-two.test')
const DAY = 86_400_000, HOUR = 3_600_000, GMAIL = 'gmail.com'
const events: CrmEvent[] = []
const req = (method: string, path: string, body?: unknown) => app.request(`http://localhost:4747/api${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' })
const json = async (method: string, path: string, body?: unknown) => (await req(method, path, body)).json() as Promise<any>
const boxOf = async (who: FakeAccount) => ((await json('GET', '/mailboxes')) as MailboxView[]).find(m => m.email === who.email)!
const check = async () => { await eventsSettled(); const problems = []; for (const id of accountIds()) problems.push(await inAccount(id, checkGoogle)); await eventsSettled(); return problems }
const older = async () => { for (const id of accountIds()) await inAccount(id, async () => { while (historyPending()) await bringInHistory(() => false) }); await eventsSettled() }
const leftOut = (): Promise<LeftOutView> => json('GET', '/conversations/left-out')
const why = async (from: string) => (await leftOut()).list.filter(e => e.from === from).map(e => e.detail ?? e.why)
const who = (email: string) => findByAddress({ email })
const thread = (contactId: string): Promise<MessageView[]> => json('GET', `/messages?contactId=${contactId}`)
const conv = (email: string) => getConversation(ensureConversation(who(email)!.id).id)
const people = () => db.select().from(contacts).all().length
const started = () => events.filter(e => e.depth < 99 && e.actor !== 'sync' && e.type !== 'contact.updated').map(e => e.type)
let A = '', B = ''

beforeAll(async () => {
  seed(); setAccount({ timezone: 'America/Los_Angeles', ownerName: 'Robin' })
  pointAtFakeGoogle(fake.url, { retryMs: 2, requestMs: 3000, sendMs: 3000, lookupMs: 2, paceMs: 0 })
  dns.txt = async () => []; dns.mx = async () => []
  onEvent(e => { events.push(e) })
  startGoogle(); stopAll()
  await fake.connect(app)
  for (const box of [ann, bob]) await fake.signIn(app, {}, box)
  A = (await boxOf(ann)).id; B = (await boxOf(bob)).id
  for (const id of [A, B]) await json('PATCH', `/mailboxes/${id}`, { newContactsFromMail: true })
})
afterAll(() => fake.stop())
beforeEach(async () => { await check(); for (const a of fake.accounts) a.calm(); events.length = 0; fake.calls.length = 0; db.delete(notifications).run() })

describe('names from the From line', () => {
  it.each([
    ['Chen, Maya', 'maya@northwind.test', 'Maya Chen'], ['Maya Chen (Northwind)', 'maya@northwind.test', 'Maya Chen'], ['"Maya Chen"', 'maya@northwind.test', 'Maya Chen'], ['MAYA CHEN', 'maya@northwind.test', 'Maya Chen'], ['maya chen', 'mchen@gmail.com', 'Maya Chen'],
    ['Maya Chen | Northwind', 'maya@northwind.test', 'Maya Chen'], ['Northwind - Maya Chen', 'maya@northwind.test', 'Maya Chen'], ['Maya from Northwind', 'maya@northwind.test', 'Maya'], ['Maya Chen, PhD', 'maya@northwind.test', 'Maya Chen'], ['Dr. Maya Chen MD', 'maya@clinic.test', 'Maya Chen'],
    ['Garcia Lopez, Ana', 'ana.garcia@northwind.test', 'Ana Garcia Lopez'], ['Maya Chen, Northwind', 'maya@northwind.test', 'Maya Chen'], ['maya.chen', 'maya.chen@northwind.test', 'Maya Chen'], ["Sean O'Neil", 'sean@x.test', "Sean O'Neil"], ["SEAN O'NEIL", 'sean@x.test', "Sean O'Neil"], ['Jean-Luc Picard', 'jl@x.test', 'Jean-Luc Picard'],
    ['Ludwig van der Berg', 'l@x.test', 'Ludwig van der Berg'], ['Zoë Müller', 'zoe@x.test', 'Zoë Müller'], ['田中 太郎', 'tanaka@x.test', '田中 太郎'], ['Мария Иванова', 'm@x.test', 'Мария Иванова'], ['J.R. Smith', 'jr@x.test', 'J.R. Smith'], ["'Maya Chen' via Sales", 'maya@northwind.test', 'Maya Chen'], ['Maya Chen 🚀', 'maya@northwind.test', 'Maya Chen'],
    ['Maya Chen', 'maya@mayachen.test', 'Maya Chen'], ['Maya Chen', 'maya@chen.test', 'Maya Chen'], ['Maya', `maya.chen@${GMAIL}`, 'Maya'], ['Chen, Maya (Sales)', 'mchen@northwind.test', 'Maya Chen'], ['Chen Maya, CPA, MBA', 'c@x.test', 'Chen Maya'],
  ])('%s <%s> is %s', (given, address, name) => { expect(personName(given, address)).toBe(name) })
  it.each([
    ['Northwind', 'maya@northwind.test'], ['Northwind Traders', 'maya@northwind.test'], ['Northwind Inc.', 'm@nw.test'], ['Northwind, Inc', 'm@nw.test'], ['Acme Support', 'help@acme.test'], ['The Acme Team', 'm@acme.test'], ['Acme', 'hello@acmecorp.test'], ['Blue Bottle', 'info@bbcoffee.test'], ['Blue Bottle', 'orders@bluebottle.test'],
    ['Stripe', 'notifications@stripe.test'], ['Monday.com', 'm@monday.test'], ['maya@northwind.test', 'maya@northwind.test'], ['', 'maya@northwind.test'], ['Weekly Digest', 'm@digest.test'], ['Sales Department', 'm@x.test'], ['24 Hour Fitness', 'm@x.test'], ['Smith Consulting', 'm@x.test'], ['Customer Care', 'm@x.test'], ['Chen Dental', 'maya@chendental.test'], ['No Reply', 'm@x.test'],
  ])('%s <%s> is nobody\'s name', (given, address) => { expect(personName(given, address)).toBe('') })
})

describe('names once you said that it is a person', () => {
  it.each([
    ['Maya Chen', 'info@northwind.test', 'Maya Chen'], ['MAYA CHEN', 'hello@northwind.test', 'Maya Chen'], ['Chen, Maya', 'office@northwind.test', 'Maya Chen'], ['Maya from Northwind', 'news@northwind.test', 'Maya'], ['Maya Chen', 'hello@mayachen.test', 'Maya Chen'], ['Maya Chen', 'hello@maya.test', 'Maya Chen'],
    ['Maya & Tom Chen', 'hello@chens.test', 'Maya & Tom Chen'], ['Ana María de la Cruz Fernández Ruiz López', 'ana@x.test', 'Ana María de la Cruz Fernández Ruiz López'],
    ['Northwind', 'info@northwind.test', ''], ['Northwind Inc.', 'm@nw.test', ''], ['Guild News', 'news@guild.test', ''], ['Acme Support', 'help@acme.test', ''], ['24 Hour Fitness', 'm@x.test', ''], ['maya@northwind.test', 'maya@northwind.test', ''], ['', 'maya@northwind.test', ''],
  ])('%s <%s> is "%s"', (given, address, name) => { expect(saidName(given, address)).toBe(name) })
})

/** How a real one looks, as far as anything in it can tell. */
type Sample = { from: string; subject: string; body?: string; headers?: string; labels?: string[]; raw?: string; name?: string; why?: LeftOut['why'] }
const FIRST = ['Maya', 'Omar', 'Priya', 'Lena', 'Tomás', 'Ingrid', 'Kwame', 'Yuki', 'Nora', 'Felix', 'Aisha', 'Bruno', 'Chloe', 'Dmitri', 'Elif', 'Farah', 'Goran', 'Hana', 'Ivan', 'Jade'], LAST = ['Okafor', 'Lindqvist', 'Patel', 'Moreau', 'Reyes', 'Novak', 'Haddad', 'Sato', 'Keller', 'Brennan', 'Dubois', 'Aydin']
let n = 0
const someone = () => { const i = n++, first = FIRST[i % FIRST.length], last = LAST[Math.floor(i / FIRST.length + i) % LAST.length], ascii = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); return { name: `${first} ${last}`, address: `${ascii(first)}.${ascii(last)}${i}@${i % 3 ? `firm${i}.test` : 'gmail.com'}` } }
const by = ({ name, address }: { name: string; address: string }) => `${name} <${address}>`
const words = (name: string) => /[^\0-\x7f]/.test(name) ? `=?UTF-8?B?${Buffer.from(name).toString('base64')}?=` : name
const code = () => Array.from({ length: 7 }, (_, i) => (i === 3 ? '23456789' : 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789').charAt(Math.floor(Math.random() * (i === 3 ? 8 : 32)))).join('')
const PERSONAL: ((p: { name: string; address: string }) => Omit<Sample, 'from' | 'name'>)[] = [
  () => ({ subject: 'Quick question', body: 'Hi Ann,\n\nDo you work with small teams too?\n\nThanks' }),
  () => ({ subject: 'Your booking on Friday', body: 'Hi, can we move it to Monday?' }),
  () => ({ subject: 'Invoice for March', body: 'Hello, the invoice is attached. Let me know if anything is off.' }),
  p => ({ subject: 'Intro', body: `Hello,\n\nWe met at the fair.\n\n${p.name}\nHead of Operations\nDRE 01234567\n+1 (415) 555-0142` }),
  () => ({ subject: 'Re: Out of office cover', body: 'I can do that week.' }),
  () => { const order = code(); return { subject: `RFQ ${order} for 40 units`, body: `Could you quote the attached? Order number ${order}.` } },
  () => { const order = code(); return { subject: `Quote request - ${order}`, body: 'Hi, any news on this one?' } },
  () => ({ subject: 'Follow up - check-in', body: 'Just a quick check-in.\n\ntalk soon' }),
  () => ({ subject: 'Fwd: Proposal', body: 'See below.\n\n---------- Forwarded message ---------\nFrom: No Reply <no-reply@shop.test>\nSubject: Your receipt\n\nThanks for your order' }),
  () => ({ subject: 'Hello', headers: 'X-Mailgun-Sid: WyI1\nFeedback-ID: 1:abc:mailgun', body: 'I found you through a friend.' }),
  () => ({ subject: 'A thought', labels: ['INBOX', 'UNREAD', 'CATEGORY_UPDATES'], body: 'Read your article and had a thought.' }),
  () => ({ subject: 'Out of Africa screening', body: 'Would you like to come?' }),
  () => ({ subject: 'Meeting notes', headers: 'X-Forwarded-To: ann@work-one.test\nX-Forwarded-For: hello@work-one.test ann@work-one.test', body: 'Notes from today.' }),
  () => ({ subject: '(no subject)', body: '' }),
  () => ({ subject: 'Question about the RTX4090', body: 'Is it in stock?' }),
  () => ({ subject: 'Reminder', headers: 'Auto-Submitted: no\nX-Auto-Response-Suppress: OOF', body: 'Do not forget Thursday.' }),
]
const calendar = (method: string, from: string, subject: string, headers = '') => `From: ${from}\nTo: ann@work-one.test\nSubject: ${subject}\nMessage-ID: <${crypto.randomUUID()}@cal.test>\n${headers}Content-Type: multipart/alternative; boundary="c"\n\n--c\nContent-Type: text/plain; charset="UTF-8"\n\nYou have been invited.\n--c\nContent-Type: text/calendar; charset="UTF-8"; method=${method}\n\nBEGIN:VCALENDAR\nMETHOD:${method}\nEND:VCALENDAR\n--c--`
const MACHINES: ((i: number) => Sample)[] = [
  i => ({ from: `Deals ${i} <deals@shop${i}.test>`, subject: 'Winter sale', headers: `List-Unsubscribe: <https://shop${i}.test/u>`, why: 'newsletter' }),
  i => ({ from: `Lena at Letters <lena@letters${i}.test>`, subject: 'What I read this week', headers: `List-Id: <weekly.letters${i}.test>\nPrecedence: bulk`, why: 'newsletter' }),
  // A person, but writing to everyone on a mailing list.
  i => ({ from: by(someone()), subject: `[dev-talk] Re: Compiler ${i}`, headers: `List-Id: Dev talk <dev-talk.lists${i}.test>\nList-Post: <mailto:dev-talk@lists${i}.test>`, why: 'newsletter' }),
  i => ({ from: `Bank <no-reply@bank${i}.test>`, subject: 'Your statement is ready', why: 'automatic' }), i => ({ from: `do-not-reply@portal${i}.test`, subject: 'Document shared with you', why: 'automatic' }), i => ({ from: `GitHost <noreply+${i}@githost.test>`, subject: '[repo] New issue', why: 'automatic' }),
  i => ({ from: `Cloud <cloud-noreply@cloud${i}.test>`, subject: 'Action needed', why: 'automatic' }), i => ({ from: `Tracker <notifications@tracker${i}.test>`, subject: 'Omar mentioned you', why: 'automatic' }), i => ({ from: `Alerts <alerts@monitor${i}.test>`, subject: 'CPU is high', why: 'automatic' }),
  i => ({ from: `Paywave <receipts+acct_${i}@paywave.test>`, subject: 'Your receipt from Paywave #2041', why: 'automatic' }), i => ({ from: `Northwind Store <orders@northwind${i}.test>`, subject: `Order confirmation ${i}`, why: 'automatic' }), i => ({ from: `Parcel <info@parcel${i}.test>`, subject: 'Your package is out for delivery', why: 'automatic' }),
  i => ({ from: `Appy <support@appy${i}.test>`, subject: 'Verify your email', headers: 'X-SG-EID: abc', why: 'automatic' }), i => ({ from: `Appy <hello@appy${i}.test>`, subject: 'Getting the most out of Appy', headers: 'X-PM-Message-Id: abc', why: 'automatic' }), i => ({ from: `Security Team <account-security@site${i}.test>`, subject: 'New sign-in on your account', why: 'automatic' }),
  i => ({ from: `Payroll <billing@payroll${i}.test>`, subject: 'Your invoice is available', labels: ['INBOX', 'UNREAD', 'CATEGORY_UPDATES'], why: 'automatic' }),
  i => ({ from: by(someone()), subject: 'Automatic reply: Hello', headers: 'Auto-Submitted: auto-replied', why: 'automatic' }), () => ({ from: by(someone()), subject: 'Out of office', why: 'automatic' }), () => ({ from: by(someone()), subject: 'Abwesenheitsnotiz: Angebot', headers: 'X-Autoreply: yes', why: 'automatic' }),
  () => { const p = someone(); return { from: by(p), subject: '', raw: calendar('REQUEST', by(p), 'Invitation: Intro call @ Fri Jan 8, 2027 10am - 10:30am (PST) (ann@work-one.test)', 'Sender: Google Calendar <calendar-notification@' + 'google.com>\nAuto-Submitted: auto-generated\n'), why: 'calendar' } },
  () => { const p = someone(); return { from: by(p), subject: '', raw: calendar('REPLY', by(p), 'Accepted: Intro call'), why: 'calendar' } }, () => { const p = someone(); return { from: by(p), subject: '', raw: calendar('CANCEL', by(p), 'Canceled: Intro call'), why: 'calendar' } },
  i => ({ from: `Shop <hi@shop-${i}.test>`, subject: 'Ends tonight', labels: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'], why: 'tab' }), () => ({ from: by(someone()), subject: 'Connect with me', labels: ['INBOX', 'UNREAD', 'CATEGORY_SOCIAL'], why: 'tab' }), () => ({ from: by(someone()), subject: 'Thread', labels: ['INBOX', 'UNREAD', 'CATEGORY_FORUMS'], why: 'tab' }),
]
const put = (box: FakeAccount, s: Sample) => (s.raw ? box.deliver(s.raw) : box.write(words(s.from.replace(/ <.*/, '')) + (/ <.*/.exec(s.from)?.[0] ?? ''), s.body ?? 'Hello', { subject: s.subject, headers: s.headers, labels: s.labels }))
const addressOf = (from: string) => (/<(.+)>/.exec(from)?.[1] ?? from).toLowerCase()

describe('hundreds of emails to a mailbox for campaigns', () => {
  it('bring in every person with their name, and leave out everything else with the right reason', async () => {
    const before = people(), persons: { address: string; name: string; subject: string }[] = [], machines: Sample[] = []
    for (let i = 0; i < 224; i++) { const p = someone(), s = PERSONAL[i % PERSONAL.length](p); put(ann, { ...s, from: by(p) }); persons.push({ ...p, subject: s.subject }) }
    for (let i = 0; i < 250; i++) { const s = MACHINES[i % MACHINES.length](i); put(ann, s); machines.push(s) }
    // Spam, chats and drafts are nobody's business.
    for (const label of ['SPAM', 'CHAT', 'DRAFT', 'TRASH']) put(ann, { from: by(someone()), subject: label, labels: [label] })
    expect(await check()).toEqual([null, null, null])
    const wrong = persons.filter(p => { const c = who(p.address); return c?.name !== p.name || c.type !== 'other' || c.source !== 'Email' }).map(p => [p.name, p.subject, who(p.address)?.name])
    expect(wrong).toEqual([])
    const list = (await leftOut()).list, reasons = machines.filter(s => list.find(e => e.from === addressOf(s.from))?.why !== s.why).map(s => [s.from, s.subject, list.find(e => e.from === addressOf(s.from))?.why])
    expect(reasons).toEqual([])
    expect(people()).toBe(before + persons.length)
    expect(await leftOut()).toMatchObject({ today: new Set(machines.map(s => addressOf(s.from) + s.subject + s.why)).size === machines.length ? machines.length : expect.any(Number) })
    expect(list).toHaveLength(machines.length)
    // Each of them is unread once, and counted once.
    expect(db.select().from(conversations).all().filter(c => c.unread !== 1)).toHaveLength(0)
    // Reading it again finds nothing new.
    inAccount(A, () => patchState({ historyId: null, mailCheckedAt: Date.now() - HOUR }))
    await check()
    expect([people(), (await leftOut()).list.length]).toEqual([before + persons.length, machines.length])
  }, 60_000)
  it('do not reach the CRM through the main account, not even as a list', async () => {
    const before = [people(), db.select().from(messages).all().length, (await leftOut()).list.length]
    for (let i = 0; i < 30; i++) put(fake, { ...PERSONAL[i % PERSONAL.length](someone()), from: by(someone()) })
    for (let i = 0; i < 25; i++) put(fake, MACHINES[i](1000 + i))
    await check()
    expect([people(), db.select().from(messages).all().length, (await leftOut()).list.length]).toEqual(before)
    expect(started()).toEqual([])
  })
})

describe('warm-up mail', () => {
  const PLAIN = ['Lunch plans', 'That book you mentioned', 'Garden update', 'Weekend hike', 'Quick thought', 'The recipe'], TALK = ['It was great to catch up. How is the project going?', 'I tried it last night and loved it.', 'Did you see the news? Let me know what you think.']
  it('from forty strangers with one code never becomes anyone, and the mailbox learns the code', async () => {
    const before = [people(), db.select().from(messages).all().length, db.select().from(conversations).all().length], ours = 'A6MQJAQ'
    const strangers = Array.from({ length: 40 }, someone)
    // One a round, as they come in over the days. Instantly puts its own code and that of the other side in both places.
    for (const [i, p] of strangers.entries()) { ann.write(by(p), `Hi Ann,\n\n${TALK[i % 3]}\n\nBest,\n${p.name}\n\n${ours} ${code()}`, { subject: `${PLAIN[i % 6]} | ${ours} ${code()}` }); if (i < 6 || i % 10 === 9) await check() }
    // The tool answers from the mailbox by itself.
    for (const p of strangers.slice(0, 12)) ann.write('ann@work-one.test', `Sounds good!\n\n${ours}`, { to: by(p), subject: `Re: Lunch plans | ${ours}`, labels: ['SENT'] })
    await check()
    expect([people(), db.select().from(messages).all().length, db.select().from(conversations).all().length]).toEqual(before)
    expect(started()).toEqual([])
    expect((await boxOf(ann)).skipWords).toEqual([ours])
    expect((await leftOut()).list.filter(e => e.why === 'warmup')).toHaveLength(40)
  })
  it('from another tool, two words at the end of the text, is learned per mailbox', async () => {
    const before = people(), strangers = Array.from({ length: 30 }, someone)
    for (const [i, p] of strangers.entries()) { bob.write(by(p), `Hey Bob,\n\n${TALK[i % 3]}\n\n${p.name}\n${i % 2 ? 'apple-juice' : '– apple-juice'}`, { subject: PLAIN[i % 6] }); if (i < 4) await check() }
    // What it sends has the words of the other side, which are different every time.
    for (const [i, p] of strangers.slice(0, 5).entries()) bob.write('bob@work-two.test', `Sure, sounds nice.\n\n${['silver-fox', 'happy-lion', 'river-stone', 'maple-tree', 'cloudy-sky'][i]}`, { to: by(p), subject: 'Re: Garden update', labels: ['SENT'] })
    bob.write(by(someone()), 'Hello', { subject: 'Coffee? - lemwarmup' })
    await check()
    expect(people()).toBe(before)
    expect((await boxOf(bob)).skipWords).toEqual(['apple-juice'])
    expect((await boxOf(ann)).skipWords).toEqual(['A6MQJAQ'])
    expect(started()).toEqual([])
  })
  it('with the code only in the subject is let in at first, and goes again once it is clear', async () => {
    const before = people(), strangers = Array.from({ length: 6 }, someone)
    for (const p of strangers.slice(0, 2)) ann.write(by(p), 'Hello there, how are you?', { subject: 'Quick thought - G46KD5X' })
    await check()
    expect(people()).toBe(before + 2)
    expect(db.select().from(notifications).all().some(x => x.title.includes(strangers[0].name))).toBe(true)
    for (const p of strangers.slice(2)) ann.write(by(p), 'Hello there, how are you?', { subject: 'The recipe - G46KD5X' })
    await check()
    expect(people()).toBe(before)
    expect(strangers.map(p => who(p.address))).toEqual(strangers.map(() => null))
    expect(db.select().from(notifications).all().some(x => x.title.includes(strangers[0].name))).toBe(false)
    expect((await boxOf(ann)).skipWords).toEqual(['A6MQJAQ', 'G46KD5X'])
  })
  it('is not what colleagues at one company share, nor what the business wrote itself', async () => {
    for (const first of ['jo', 'al', 'cy', 'di']) ann.write(`${first}@bigclient.test`, 'See the order', { subject: `Our order - PO77X3K` })
    const c = createContact({ name: 'Buyer', email: 'buyer@shop-one.test' })
    await sendMessage({ contactId: c.id, channel: 'email', subject: 'Your WH1000XM5', body: 'It is here. WH1000XM5', mailboxId: A })
    for (const i of [1, 2, 3, 4]) ann.write(`k${i}@buyer${i}.test`, 'Is it in stock?', { subject: 'Price please - WH1000XM5' })
    await check()
    expect(['jo@bigclient.test', 'di@bigclient.test', 'k1@buyer1.test', 'k4@buyer4.test'].map(a => who(a)?.type)).toEqual(['other', 'other', 'other', 'other'])
    expect((await boxOf(ann)).skipWords).toEqual(['A6MQJAQ', 'G46KD5X'])
  })
  it('that nobody else sent with that code comes in a day later', async () => {
    const p = someone(), mail = ann.write(by(p), 'Hello, can you help?\n\nEC1A1BB', { subject: 'A question' })
    ann.write(by(p), 'Did you get my email?', { subject: 'Again' })
    ann.write('Anna-Lena Ott <al@ott.test>', 'See you\n\nanna-lena', { subject: 'Thursday' })
    await check()
    expect(who(p.address)).toBeNull()
    expect(await why(p.address)).toEqual(['warmup', 'warmup'])
    expect(who('al@ott.test')).toMatchObject({ name: 'Anna-Lena Ott' })
    const key = `google_left:${A}`, all = getSetting<any[]>(key)!
    setSetting(key, all.map(e => (e.gmailId === mail.id ? { ...e, at: e.at - DAY - 1 } : e)))
    await check()
    expect(who(p.address)).toMatchObject({ name: p.name, type: 'other' })
    expect(listMessages({ contactId: who(p.address)!.id }).map(m => m.subject).sort()).toEqual(['A question', 'Again'])
    expect(await why(p.address)).toEqual([])
  })
  it('follows the words of the owner: more to skip, and codes that are taken out stay out', async () => {
    await json('PATCH', `/mailboxes/${A}`, { skipWords: ['A6MQJAQ', 'casino night'] })
    const lucky = someone(), other = someone(), known = createContact({ name: 'Known One', email: 'known.one@client.test' })
    ann.write(by(lucky), 'Join our Casino Night!', { subject: 'Hi' }); ann.write(known.email!, 'casino night?', { subject: 'Hi' })
    for (const p of [other, someone(), someone(), someone()]) ann.write(by(p), 'Hello\n\nG46KD5X', { subject: 'Hello - G46KD5X' })
    await check()
    expect([who(lucky.address), await why(lucky.address), await why(known.email!)]).toEqual([null, ['casino night'], ['casino night']])
    expect(who(other.address)).toMatchObject({ name: other.name })
    expect((await boxOf(ann)).skipWords).toEqual(['A6MQJAQ', 'casino night'])
  })
})

describe('someone who is not in the CRM', () => {
  it('gets the company that is here already, and never one of a free mail domain', async () => {
    const byWebsite = createCompany({ name: 'Northwind', website: 'https://www.northwind.test/about' }), byColleague = createContact({ name: 'Al Fresno', email: 'al@globex.test', companyName: 'Globex' })
    createContact({ name: 'Free One', email: `free.one@${GMAIL}`, companyName: 'One Person Shop' })
    ann.write('Maya Chen <maya@northwind.test>', 'Hi'); ann.write('Bo Li <bo@eu.globex.test>', 'Hi'); ann.write('Cy Young <cy@globex.test>', 'Hi'); ann.write(`Di Prince <di.prince@${GMAIL}>`, 'Hi'); ann.write('Ed Wood <ed@unknown.test>', 'Hi')
    await check()
    expect(['maya@northwind.test', 'cy@globex.test', `di.prince@${GMAIL}`, 'ed@unknown.test'].map(a => who(a)!.companyId)).toEqual([byWebsite.id, byColleague.companyId, null, null])
  })
  it('sets off nothing that greets new leads, unless it asks for people like this', async () => {
    ann.write('Gia Bell <gia@else.test>', 'Hi')
    await check()
    const made = events.find(e => e.type === 'contact.created')!, only = (field: string) => ({ match: 'all' as const, conditions: [{ field, op: 'is' as const, value: 'x' }] })
    expect(made.actor).toBe('contact')
    expect([undefined, only('contact.city'), only('contact.type'), only('contact.source')].map(f => meantFor(made, f))).toEqual([false, false, true, true])
    // For everyone who is added in any other way nothing changes.
    createContact({ name: 'New Lead', email: 'new.lead@else.test' }); await eventsSettled()
    expect(meantFor(events.findLast(e => e.type === 'contact.created')!)).toBe(true)
    expect(events.filter(e => e.type === 'message.received')).toHaveLength(1)
  })
  it('becomes a contact when we write to them from Gmail, on any device', async () => {
    ann.write('Ann <ann@work-one.test>', 'Nice to meet you', { to: '"Brooks, Hal" <hal@else.test>, Kim Poe <kim@else.test>', subject: 'Hello', labels: ['SENT'], headers: 'Cc: bob@work-two.test' })
    // Leaving a list, or saying yes to an invitation, is not writing to a person.
    ann.write('Ann <ann@work-one.test>', 'unsubscribe', { to: 'unsubscribe+x1@letters.test', labels: ['SENT'] }); ann.write('Ann <ann@work-one.test>', 'x', { to: 'support-noreply@else.test', labels: ['SENT'] })
    ann.deliver(calendar('REPLY', 'ann@work-one.test', 'Accepted: Intro').replace('To: ann@work-one.test', 'To: organizer@else.test'), { labels: ['SENT'] })
    fake.write('Robin <robin@gmail.com>', 'Private', { to: 'friend@else.test', labels: ['SENT'] })
    const before = people()
    await check()
    expect(people()).toBe(before + 1)
    expect(who('hal@else.test')).toMatchObject({ name: 'Hal Brooks', type: 'other', source: 'Email' })
    expect(listMessages({ contactId: who('hal@else.test')!.id })).toMatchObject([{ direction: 'out', source: 'sync', mailboxId: A, cc: 'kim@else.test, bob@work-two.test' }])
    expect(started()).toEqual([])
    expect((await leftOut()).list.some(e => ['unsubscribe+x1@letters.test', 'support-noreply@else.test', 'organizer@else.test'].includes(e.from))).toBe(false)
  })
  it('is named by their number when they text or call, and stays the same kind of person', async () => {
    receiveMessage({ channel: 'sms', from: '+14155550188', to: '+14155550100', body: 'Hi', provider: 'twilio', providerId: 'SM1' })
    expect(findByAddress({ phone: '+14155550188' })).toMatchObject({ name: '(415) 555-0188', type: 'other', source: 'Text message' })
    expect(getConversation(ensureConversation(findByAddress({ phone: '+14155550188' })!.id).id).stranger).toBe(true)
  })
  it('is answered from the mailbox they wrote to', async () => {
    bob.write('Ira Fox <ira@else.test>', 'Hello Bob', { subject: 'Hello' })
    await check()
    const c = who('ira@else.test')!
    expect(senderFor(c.id)).toEqual({ id: B })
    expect(await sendMessage({ contactId: c.id, channel: 'email', subject: 'Re: Hello', body: 'Hi Ira' })).toMatchObject({ mailboxId: B, fromAddress: bob.email, status: 'sent' })
  })
  it('is found with the dots Gmail ignores', async () => {
    const c = createContact({ name: 'Dotty Lane', email: `dotty.lane@${GMAIL}` }), before = people()
    ann.write(`Dotty Lane <dottylane@${GMAIL}>`, 'It is me'); fake.write(`dottylane+shop@${GMAIL}`, 'Me again')
    await check()
    expect(people()).toBe(before)
    expect(listMessages({ contactId: c.id })).toHaveLength(2)
  })
  it('reaches us through a group address of our own, under their own name', async () => {
    ann.write("\"'Joy Reed' via Hello\" <hello@work-one.test>", 'Is this the right address?', { to: 'hello@work-one.test', headers: 'List-Id: <hello.work-one.test>\nPrecedence: list\nX-Original-From: Joy Reed <joy@else.test>\nReply-To: Joy Reed <joy@else.test>\nList-Unsubscribe: <mailto:x@googlegroups.test>' })
    ann.write('Kay Rowe <kay@else.test>', 'And me', { to: 'hello@work-one.test', headers: 'List-Id: <hello.work-one.test>\nPrecedence: list' })
    await check()
    expect([who('joy@else.test')?.name, who('kay@else.test')?.name, who('hello@work-one.test')]).toEqual(['Joy Reed', 'Kay Rowe', null])
  })
})

describe('the main account', () => {
  it('brings in people who are here, both ways, and an answer to the CRM from whatever address', async () => {
    const c = createContact({ name: 'Main Friend', email: 'friend@client.test' }), before = people()
    fake.write(c.email!, 'To the main one'); fake.write('robin@gmail.com', 'From my phone', { to: c.email!, labels: ['SENT'] })
    const m = await sendMessage({ contactId: c.id, channel: 'email', subject: 'Offer', body: 'x', mailboxId: 'main' })
    fake.write('Her Assistant <assistant@elsewhere.test>', 'She says yes', { subject: 'Re: Offer', headers: `In-Reply-To: ${m.rfcMessageId}` })
    fake.write('Main Friend <private@home.test>', 'Same thread', { subject: 'Re: Offer', threadId: m.threadId! })
    await check()
    expect(listMessages({ contactId: c.id }).map(x => x.body)).toEqual(['To the main one', 'From my phone', 'x', 'She says yes', 'Same thread'])
    expect(people()).toBe(before)
    expect((await thread(c.id)).map(x => x.writer?.name)).toEqual([undefined, undefined, undefined, 'assistant@elsewhere.test', 'private@home.test'])
  })
  it('keeps its rule when it is made the one for campaigns too, and takes everyone when its switch says so', async () => {
    fake.write('Una Known <una@else.test>', 'Hi'); await check()
    expect(who('una@else.test')).toBeNull()
    expect(await boxOf(fake)).toMatchObject({ knownOnly: true, newContactsFromMail: false })
    expect(await json('PATCH', '/mailboxes/main', { newContactsFromMail: true })).toMatchObject({ knownOnly: false, newContactsFromMail: true })
    fake.write('Una Known <una@else.test>', 'Hi again'); await check()
    expect(who('una@else.test')).toMatchObject({ name: 'Una Known', type: 'other' })
    expect(await json('PATCH', '/mailboxes/main', { knownOnly: true })).toMatchObject({ knownOnly: true, newContactsFromMail: false })
    fake.write('Vic Known <vic@else.test>', 'Hi'); await check()
    expect(who('vic@else.test')).toBeNull()
  })
  it('gets the last 90 days when someone is added later', async () => {
    for (const [days, body] of [[120, 'too old'], [80, 'old'], [3, 'recent']] as const) fake.write('Later On <later@client.test>', body, { at: Date.now() - days * DAY })
    await check(); await older()
    expect(who('later@client.test')).toBeNull()
    const c = createContact({ name: 'Later On', email: 'later@client.test' })
    await older()
    expect(listMessages({ contactId: c.id }).map(m => m.body)).toEqual(['old', 'recent'])
    expect(getConversation(ensureConversation(c.id).id).unread).toBe(0)
  })
  it('is the only one like that: a campaign mailbox can be limited to people who are here', async () => {
    expect(await json('PATCH', `/mailboxes/${B}`, { knownOnly: true })).toMatchObject({ knownOnly: true, newContactsFromMail: false })
    const c = createContact({ name: 'Bob Knows', email: 'knows@client.test' }), before = (await leftOut()).list.length
    bob.write(c.email!, 'Hi Bob'); bob.write('Wes Lake <wes@else.test>', 'Hi Bob')
    await check()
    expect([listMessages({ contactId: c.id }).length, who('wes@else.test'), (await leftOut()).list.length]).toEqual([1, null, before])
    await json('PATCH', `/mailboxes/${B}`, { knownOnly: false })
    bob.write('Wes Lake <wes@else.test>', 'Hi again'); await check()
    expect(who('wes@else.test')).toMatchObject({ name: 'Wes Lake' })
  })
})

describe('threads with several people', () => {
  it('are whole for everyone in them, and each email is there once', async () => {
    const amy = createContact({ name: 'Amy Stone', email: 'amy@trio.test' }), ben = createContact({ name: 'Ben Stone', email: 'ben@trio.test' })
    // It began between them, before anyone here was asked. The main account leaves that out until Amy writes.
    const first = `<${crypto.randomUUID()}@mail.test>`, t = 'trio-1'
    fake.deliver(`From: Zed Stone <zed@trio.test>\nTo: ${amy.email}\nCc: robin@gmail.com\nSubject: Plan\nMessage-ID: ${first}\n\nShall we?`, { threadId: t, at: Date.now() - 3000 })
    await check()
    expect(listMessages({ contactId: amy.id })).toHaveLength(0)
    fake.write(by({ name: 'Amy Stone', address: amy.email! }), 'Yes, let us', { to: 'zed@trio.test, robin@gmail.com', subject: 'Re: Plan', headers: `Cc: ben@trio.test\nIn-Reply-To: ${first}`, threadId: t, at: Date.now() - 2000 })
    fake.write('Ben Stone <ben@trio.test>', 'Me too', { to: 'robin@gmail.com', subject: 'Re: Plan', headers: `Cc: amy@trio.test\nIn-Reply-To: ${first}`, threadId: t, at: Date.now() - 1000 })
    fake.write('Zed Stone <zed@trio.test>', 'Great', { to: 'robin@gmail.com', subject: 'Re: Plan', headers: `Cc: amy@trio.test, ben@trio.test\nIn-Reply-To: ${first}`, threadId: t })
    await check()
    const whole = [['Shall we?', 'zed@trio.test'], ['Yes, let us', undefined], ['Me too', 'Ben Stone'], ['Great', 'zed@trio.test']]
    expect((await thread(amy.id)).map(m => [m.body, m.writer?.name])).toEqual(whole)
    expect((await thread(ben.id)).map(m => [m.body, m.writer?.name])).toEqual([['Shall we?', 'zed@trio.test'], ['Yes, let us', 'Amy Stone'], ['Me too', undefined], ['Great', 'zed@trio.test']])
    expect(db.select().from(messages).where(eq(messages.threadId, t)).all()).toHaveLength(4)
    expect(who('zed@trio.test')).toBeNull()
    // The older one came in quietly. AI only reads what was between us and that person.
    expect(getConversation(ensureConversation(amy.id).id).unread + getConversation(ensureConversation(ben.id).id).unread).toBe(3)
    expect(listMessages({ contactId: ben.id })).toHaveLength(2)
  })
  it('stay one email when several of our mailboxes are in them', async () => {
    const before = people(), id = `<${crypto.randomUUID()}@mail.test>`, raw = (text: string, extra = '') => `From: Pat Moss <pat@else.test>\nTo: ann@work-one.test, bob@work-two.test\nCc: robin@gmail.com\nSubject: To all of you\nMessage-ID: ${id}\n${extra}\n${text}`
    for (const box of [fake, ann, bob]) box.deliver(raw('Hello everyone'))
    await check()
    expect(people()).toBe(before + 1)
    const c = who('pat@else.test')!
    expect(listMessages({ contactId: c.id })).toHaveLength(1)
    expect(getConversation(ensureConversation(c.id).id).unread).toBe(1)
    // Ann answers with Bob in copy. What lands with Bob is her own email.
    const answer = `From: Ann <ann@work-one.test>\nTo: pat@else.test\nCc: bob@work-two.test\nSubject: Re: To all of you\nMessage-ID: <${crypto.randomUUID()}@mail.test>\nIn-Reply-To: ${id}\n\nHi Pat`
    ann.deliver(answer, { labels: ['SENT'] }); bob.deliver(answer)
    await check()
    expect(listMessages({ contactId: c.id }).map(m => [m.body, m.direction])).toEqual([['Hello everyone', 'in'], ['Hi Pat', 'out']])
    expect(people()).toBe(before + 1)
  })
  it('know aliases of ours and other addresses of theirs', async () => {
    const c = createContact({ name: 'Two Boxes', email: 'work@two-boxes.test', additionalEmails: ['home@two-boxes.test'] }), before = people()
    fake.write('home@two-boxes.test', 'From home', { to: 'robin@acme.test' })
    fake.write('Robin <robin@acme.test>', 'From my alias', { to: 'home@two-boxes.test', labels: ['SENT'] })
    ann.write('Robin <robin@acme.test>', 'A note to a colleague of mine', { to: 'ann@work-one.test' })
    await check()
    expect(listMessages({ contactId: c.id }).map(m => m.body)).toEqual(['From home', 'From my alias'])
    expect(people()).toBe(before)
  })
})

describe('the same in both places', () => {
  it('read, unread, and unread again', async () => {
    const mail = ann.write('Rae Dunn <rae@else.test>', 'Hi'), unread = () => conv('rae@else.test').unread, labels = () => ann.mail.get(mail.id)!.labelIds
    await check()
    const { id } = conv('rae@else.test')
    expect(unread()).toBe(1)
    updateConversation(id, { unread: 0 }); await check(); await check()
    expect(labels()).not.toContain('UNREAD')
    // Marked as unread in Gmail, then read there.
    ann.relabel(mail.id, ['UNREAD'], []); await check()
    expect(unread()).toBe(1)
    ann.relabel(mail.id, [], ['UNREAD']); await check()
    expect(unread()).toBe(0)
    // Marked as unread here, then read here.
    updateConversation(id, { unread: 1 }); await check(); await check()
    expect([labels().includes('UNREAD'), unread()]).toEqual([true, 1])
    updateConversation(id, { unread: 0 }); await check(); await check()
    expect([labels().includes('UNREAD'), unread()]).toEqual([false, 0])
    // Changed its mind before Gmail heard of it.
    updateConversation(id, { unread: 1 }); updateConversation(id, { unread: 0 }); await check()
    expect(labels()).not.toContain('UNREAD')
  })
  it('deleted there, put back, and gone for good', async () => {
    const mail = bob.write('Sid Vale <sid@else.test>', 'Hi'); await check()
    const c = who('sid@else.test')!, note = () => listMessages({ contactId: c.id })[0].error
    bob.relabel(mail.id, ['TRASH'], ['INBOX']); await check()
    expect([listMessages({ contactId: c.id })[0].body, note()]).toEqual(['Hi', 'Deleted in Gmail'])
    bob.relabel(mail.id, ['INBOX'], ['TRASH']); await check()
    expect(note()).toBeNull()
    bob.relabel(mail.id, ['SPAM'], ['INBOX']); await check()
    expect(note()).toBe('Marked as spam in Gmail')
    bob.destroy(mail.id); await check()
    expect([listMessages({ contactId: c.id })[0].body, note()]).toEqual(['Hi', 'Deleted in Gmail'])
  })
  it('taken out of spam', async () => {
    const mail = ann.write('Tea Moor <tea@else.test>', 'I am real', { labels: ['SPAM', 'UNREAD'] }); await check()
    expect(who('tea@else.test')).toBeNull()
    ann.relabel(mail.id, ['INBOX'], ['SPAM']); await check()
    expect(who('tea@else.test')).toMatchObject({ name: 'Tea Moor' })
    expect(conv('tea@else.test').unread).toBe(1)
  })
  it('shows only the conversations of one mailbox', async () => {
    const names = async (q: string) => ((await json('GET', `/conversations?view=all&limit=2000&${q}`)) as ConversationView[]).map(c => c.contact.email)
    const inBob = await names(`mailbox=${B}`), inAnn = await names(`mailbox=${A}`), main = await names('mailbox=main')
    expect(inBob).toContain('ira@else.test'); expect(inBob).not.toContain('rae@else.test')
    expect(inAnn).toContain('rae@else.test'); expect(inAnn).not.toContain('ira@else.test')
    expect(main).toContain('friend@client.test'); expect(main).not.toContain('rae@else.test')
  })
})

describe('what the owner says about a stranger', () => {
  const at = (email: string) => `/conversations/${conv(email).id}`
  it('is a lead, with a name', async () => {
    ann.write('xq@else.test', 'Hi'); await check()
    expect(conv('xq@else.test')).toMatchObject({ stranger: true, contact: { name: 'xq@else.test', type: 'other' } })
    await json('PATCH', `/contacts/${who('xq@else.test')!.id}`, { name: 'Xena Quill' })
    expect(await json('POST', `${at('xq@else.test')}/keep`, { as: 'lead' })).toEqual({ ok: true })
    expect(conv('xq@else.test')).toMatchObject({ stranger: false, contact: { name: 'Xena Quill', type: 'lead' } })
  })
  it('is somebody to keep as they are', async () => {
    ann.write('Yan Accountant <yan@else.test>', 'Hi'); await check()
    await json('POST', `${at('yan@else.test')}/keep`, { as: 'other' })
    expect(conv('yan@else.test')).toMatchObject({ stranger: false, contact: { type: 'other' } })
  })
  it('is not a contact: gone after Undo, and the address stays out', async () => {
    ann.write('Zoe Pitch <zoe@pitch.test>', 'Buy my list', { subject: 'An offer' }); await check()
    const id = who('zoe@pitch.test')!.id, path = at('zoe@pitch.test'), listed = () => listConversations({ view: 'all', limit: 5000 }).some(c => c.contactId === id)
    expect(await json('POST', `${path}/not-a-contact`)).toEqual({ ok: true })
    expect(listed()).toBe(false)
    expect(await json('DELETE', `${path}/not-a-contact`)).toEqual({ ok: true })
    expect(listed()).toBe(true)
    await json('POST', `${path}/not-a-contact`); await deliverDue()
    expect([who('zoe@pitch.test'), (await req('DELETE', `${path}/not-a-contact`)).status]).toEqual([null, 404])
    expect(await why('zoe@pitch.test')).toEqual(['not_contact'])
    const before = people()
    ann.write('Zoe Pitch <zoe@pitch.test>', 'Did you see it?', { subject: 'Again' }); ann.write('ann@work-one.test', 'No', { to: 'zoe@pitch.test', labels: ['SENT'] })
    await check()
    expect(people()).toBe(before)
    expect(await why('zoe@pitch.test')).toEqual(['not_contact', 'not_contact'])
    // Changed your mind: everything of hers that was left out comes in, and what she writes next.
    const { conversationId } = await json('POST', '/conversations/left-out/person', { id: (await leftOut()).list.find(e => e.from === 'zoe@pitch.test')!.id })
    expect(getConversation(conversationId).contact).toMatchObject({ name: 'Zoe Pitch', type: 'other' })
    expect(listMessages({ conversationId }).map(m => m.body)).toEqual(['Buy my list', 'Did you see it?', 'No'])
    expect(await why('zoe@pitch.test')).toEqual([])
    ann.write('Zoe Pitch <zoe@pitch.test>', 'Third', { headers: 'List-Unsubscribe: <https://pitch.test/u>' }); await check()
    expect(listMessages({ conversationId })).toHaveLength(4)
  })
  it('is never said about a real contact', async () => {
    const c = createContact({ name: 'Real One', email: 'real@client.test' }), res = await req('POST', `/conversations/${ensureConversation(c.id).id}/not-a-contact`)
    expect([res.status, getContact(c.id).name]).toEqual([409, 'Real One'])
  })
  it('keeps a number out that belongs to nobody, for texts and calls', async () => {
    const c = findByAddress({ phone: '+14155550188' })!, before = people()
    await json('POST', `/conversations/${ensureConversation(c.id).id}/not-a-contact`); await deliverDue()
    expect(receiveMessage({ channel: 'sms', from: '+14155550188', body: 'Hi again', provider: 'twilio', providerId: 'SM2' })).toBeNull()
    expect(people()).toBe(before - 1)
    // Brought back, they are welcome again.
    expect(() => createContact({ name: 'By Hand', phone: '+14155550188' })).toThrow('was deleted')
    bringBack([c.id])
    expect(receiveMessage({ channel: 'sms', from: '+14155550188', body: 'Hi again', provider: 'twilio', providerId: 'SM3' })).toMatchObject({ body: 'Hi again' })
  })
  it('keeps the name the list shows when you say that it is a person, unless it clearly is a company', async () => {
    const bring = async (from: string, name: string) => { const one = (await leftOut()).list.find(e => e.from === from && e.name === name)!; expect(one, `${name} is on the list`).toBeTruthy(); return getConversation((await json('POST', '/conversations/left-out/person', { id: one.id })).conversationId).contact.name }
    ann.write('info@moreau.test', 'It is on its way', { subject: 'Your order has shipped' }); ann.write('Lena Moreau <info@moreau.test>', 'Here it is', { subject: 'Your invoice for March' })
    ann.write('Priya Patel <newsletter@priyapatel.test>', 'What I read', { subject: 'This week' }); ann.write('Harbor Payroll Services <billing@harbor.test>', 'Attached', { subject: 'Your invoice is ready' }); ann.write('Parcel <info@parcel.test>', 'Soon', { subject: 'Your package is out for delivery' })
    await check()
    expect(await bring('info@moreau.test', 'Lena Moreau')).toBe('Lena Moreau')
    expect(await bring('newsletter@priyapatel.test', 'Priya Patel')).toBe('Priya Patel')
    expect(await bring('billing@harbor.test', 'Harbor Payroll Services')).toBe('billing@harbor.test')
    expect(await bring('info@parcel.test', 'Parcel')).toBe('info@parcel.test')
  })
  it('takes a newsletter for a person when told, and says so when the email is gone', async () => {
    const mail = ann.write('Guild News <news@guild.test>', 'Hello members', { subject: 'News', headers: 'List-Id: <news.guild.test>' }); await check()
    const one = (await leftOut()).list.find(e => e.from === 'news@guild.test')!
    expect(one).toMatchObject({ name: 'Guild News', subject: 'News', why: 'newsletter', mailbox: A })
    ann.destroy(mail.id)
    const gone = await req('POST', '/conversations/left-out/person', { id: one.id })
    expect([gone.status, (await gone.json()).error]).toEqual([400, expect.stringMatching(/not in Gmail any more/)])
    ann.write('Guild News <news@guild.test>', 'More news', { subject: 'News', headers: 'List-Id: <news.guild.test>' }); await check()
    expect(who('news@guild.test')).toMatchObject({ name: 'news@guild.test', type: 'other' })
    expect((await req('POST', '/conversations/left-out/person', { id: 'nonsense' })).status).toBe(400)
  })
})

describe('older mail from everyone', () => {
  it('comes in for the days that were asked for, sets off nothing, and carries on after a break', async () => {
    const cat = fake.add('cat@work-three.test'), at = (days: number) => Date.now() - days * DAY
    for (let i = 0; i < 12; i++) cat.write(`Past Person <past${i}@else.test>`, `Hello ${i}`, { at: at(28 - 2 * i) })
    cat.write('Too Old <too.old@else.test>', 'Hi', { at: at(40) }); cat.write('Shop <no-reply@shop.test>', 'Sale', { at: at(5) }); cat.write('cat@work-three.test', 'Hello', { to: 'Sent Then <sent.then@else.test>', labels: ['SENT'], at: at(9) })
    await fake.signIn(app, {}, cat)
    const id = (await boxOf(cat)).id
    await check(); await older()
    expect(who('past0@else.test')).toBeNull()
    await json('PATCH', `/mailboxes/${id}`, { newContactsFromMail: true, importDays: 30 })
    expect((await boxOf(cat)).importing).toBe(true)
    // Google goes away in the middle. What is in stays in, and the rest follows.
    events.length = 0
    let left = 5
    await inAccount(id, () => bringInHistory(() => left-- <= 0))
    expect(who('past0@else.test')).not.toBeNull(); expect(who('past11@else.test')).toBeNull()
    await older()
    expect(Array.from({ length: 12 }, (_, i) => who(`past${i}@else.test`)?.type)).toEqual(Array(12).fill('other'))
    expect([who('too.old@else.test'), who('no-reply@shop.test'), who('sent.then@else.test')?.name]).toEqual([null, null, 'Sent Then'])
    await eventsSettled()
    expect(started()).toEqual([])
    expect(conv('past3@else.test').unread).toBe(0)
    expect((await boxOf(cat)).importing).toBe(false)
    expect(db.select().from(notifications).all().some(x => x.title.includes('Past Person'))).toBe(false)
    // From now on they are people like any others.
    cat.write('Past Person <past3@else.test>', 'Back again'); await check()
    expect([conv('past3@else.test').unread, listMessages({ contactId: who('past3@else.test')!.id }).length]).toEqual([1, 2])
    expect(events.filter(e => e.type === 'message.received')).toHaveLength(1)
  })
  it('forgets its list with the mailbox', async () => {
    const cat = fake.accounts.at(-1)!, { id } = await boxOf(cat)
    cat.write('Shop <no-reply@shop.test>', 'Sale'); await check()
    expect((await leftOut()).list.some(e => e.mailbox === id)).toBe(true)
    await json('DELETE', `/mailboxes/${id}`)
    expect(getSetting(`google_left:${id}`)).toBeNull()
  })
})
