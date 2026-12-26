import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentToolSetting, WorkflowStep } from '../shared/types.ts'
import { sells } from '../shared/widget.ts'
import { stepDef } from '../shared/workflows.ts'
import { getAgent, saveAgent, startAgent } from '../server/ai/agents.ts'
import { findTool } from '../server/ai/all-tools.ts'
import { approve, listApprovals } from '../server/ai/approvals.ts'
import { saveAiSettings, useFakeModel } from '../server/ai/client.ts'
import { describeContact } from '../server/ai/context.ts'
import { startAi } from '../server/ai/index.ts'
import { app } from '../server/app.ts'
import { agents, aiRuns, approvals, blocklist, db, messages } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, runAs } from '../server/lib/bus.ts'
import { setSecret, setSetting } from '../server/lib/settings.ts'
import { heldBack, noteConsent } from '../server/services/consent.ts'
import { checkMany, messageMany } from '../server/services/contact-bulk.ts'
import { createContact, setDnd } from '../server/services/contacts.ts'
import { deliver, deliverDue, receiveMessage, retryMessage, sendMessage } from '../server/services/messages.ts'
import { block, blockedAs, listBlocked, neverEmail, unblock } from '../server/services/never-email.ts'
import { checkWorkflow } from '../server/workflows/check.ts'
import { workflowsSettled } from '../server/workflows/engine.ts'
import { logsOf } from '../server/workflows/runs.ts'
import { createWorkflow, publish } from '../server/workflows/store.ts'
import { enroll } from './enroll.ts'

/** Who gets what goes out by itself: a reminder, an offer, and an email to somebody on the never-email list. */
const DAY = 86_400_000
let n = 0
const person = (more: Parameters<typeof createContact>[0] = {}) => { n++; return createContact({ firstName: `Ada ${n}`, phone: `+1415557${String(1000 + n)}`, email: `ada${n}@client.test`, ...more }) }
/** Somebody who ticked these boxes. */
const ticked = (info: boolean, marketing: boolean) => { const c = person(); noteConsent(c.id, { how: 'you', phone: c.phone!, info, marketing, note: 'On paper' }); return c }
const byItself = <T,>(fn: () => T, actor: 'workflow' | 'agent' = 'workflow') => runAs({ actor, depth: 0 }, fn)
const code = (job: Promise<unknown>) => job.then(() => null, (err: { code?: string }) => err.code)
const texts = (id: string) => db.select().from(messages).where(eq(messages.contactId, id)).all().filter(m => m.channel === 'sms' && m.direction === 'out').map(m => m.body)
const wrote = (c: { email: string | null }, more = {}) => receiveMessage({ channel: 'email', from: c.email!, subject: 'Question', body: 'Are you open?', provider: 'test', providerId: `in${++n}`, ...more })
const settled = async () => { await workflowsSettled(); await eventsSettled() }

beforeAll(() => { seed(); startAi() })
beforeEach(async () => {
  await settled()
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-04T18:00:00Z') })
  setSetting('practice_mode', true)
  for (const t of [approvals, aiRuns, agents, blocklist]) db.delete(t).run()
  saveAiSettings({ mode: 'signin', paused: false, monthlyCapUsd: 20, disclosure: '', problem: null })
})
afterEach(async () => { useFakeModel(null); await settled(); vi.useRealTimers() })

describe('a text is a reminder or an answer, or an offer', () => {
  it('and each goes to the people who ticked its own box', () => {
    const [info, offers, both, no, never] = [ticked(true, false), ticked(false, true), ticked(true, true), ticked(false, false), person()], who = [info, offers, both, no, never]
    const free = (offer: boolean, really = true) => who.filter(c => !heldBack(c.id, null, { offer, really }))
    expect([free(false), free(true)]).toEqual([[info, both], [offers, both]])
    // In practice only those who said something about it are left out.
    expect([free(false, false), free(true, false)]).toEqual([[info, both, never], [offers, both, never]])
    expect(heldBack(info.id, null, { offer: true })).toMatch(/agreed to reminders and answers by text, but not to offers/)
    expect(heldBack(offers.id)).toMatch(/agreed to offers by text, but not to reminders and answers/)
    // Who writes gets an answer. That is no yes to offers.
    receiveMessage({ channel: 'sms', from: never.phone!, body: 'Are you open?', provider: 'test', providerId: 'asks' })
    expect([heldBack(never.id, null, { really: true }), heldBack(never.id, null, { offer: true, really: true })]).toEqual([null, expect.stringMatching(/Nobody has asked/)])
    receiveMessage({ channel: 'sms', from: both.phone!, body: 'STOP', provider: 'test', providerId: 'stops' })
    expect([false, true].map(offer => heldBack(both.id, null, { offer }))).toEqual([expect.stringMatching(/texted STOP/), expect.stringMatching(/texted STOP/)])
  })
  it('checked where every message leaves, and again when a planned one is due', async () => {
    const info = ticked(true, false), offers = ticked(false, true), send = (c: { id: string }, offer?: boolean, more = {}) => sendMessage({ contactId: c.id, channel: 'sms', body: 'Hi', offer, ...more })
    expect([await code(byItself(() => send(info))), await code(byItself(() => send(info, true))), await code(byItself(() => send(offers))), await code(byItself(() => send(offers, true)))]).toEqual([null, 'no_consent', 'no_consent', null])
    // By hand it is up to you.
    expect(await code(send(info, true))).toBeNull()
    const later = await byItself(() => send(offers, true, { scheduledAt: Date.now() + 60_000 }))
    vi.setSystemTime(Date.now() + 120_000); await deliverDue()
    expect(db.select().from(messages).where(eq(messages.id, later.id)).get()).toMatchObject({ offer: true, status: 'sent' })
  })
  it('in a step of an automation, where one from before there was a choice counts as a reminder', async () => {
    const sms = (k: number, body: string, config = {}): WorkflowStep => ({ id: `send_sms_${k}`, type: 'send_sms', config: { body, ...config } })
    const w = createWorkflow({ name: 'Both', graph: { triggers: [{ id: 't', type: 'manual', config: {} }], steps: [sms(1, 'See you'), sms(2, 'New prices', { about: 'offer' })] }, settings: { window: null } }); publish(w.id)
    const people = [ticked(true, false), ticked(false, true), ticked(true, true)], runs = people.map(c => enroll(w.id, { contactId: c.id })!)
    await settled()
    expect(people.map(c => texts(c.id))).toEqual([['See you'], ['New prices'], ['See you', 'New prices']])
    expect(logsOf(runs[0].id).map(l => [l.status, l.detail])[1]).toEqual(['skipped', expect.stringMatching(/^Skipped: Ada \d+ agreed to reminders and answers by text, but not to offers/)])
    expect(stepDef('send_sms')!.config.find(f => f.key === 'about')).toMatchObject({ default: 'info', options: [{ label: 'Reminder or answer' }, { label: 'Offer' }] })
  })
  it('said before an automation is turned on, also when a text only reads like an offer', () => {
    const w = (config: object) => createWorkflow({ name: 'Look', list: true, graph: { triggers: [], steps: [{ id: 'send_sms_1', type: 'send_sms', config: { body: 'Hi', ...config } }] } }), about = (config: object) => checkWorkflow(w(config).id).warnings
    expect(about({ body: 'Get 20% off this week' })).toEqual([{ stepId: 'send_sms_1', message: '"Send text" reads like an offer. Offers only go to people who agreed to those', fix: { label: 'Mark it as an offer', step: { id: 'send_sms_1', config: { about: 'offer' } } } }])
    expect([about({ body: 'Get 20% off this week', about: 'offer' }), about({ body: 'See you at 3' })]).toEqual([[], []])
    expect(['A 10 % discount for you', '$50 off your next visit', 'Use coupon MAY', 'Half price on Monday', 'Our spring promotion'].map(sells)).toEqual(Array(5).fill(true))
    expect(['Are you free on Tuesday?', 'I am off on Monday, sorry', 'The deal is signed', 'Save the date', 'You saved 100% of the file'].map(sells)).toEqual(Array(5).fill(false))
  })
  it('to many at once', async () => {
    const people = [ticked(true, false), ticked(false, true), ticked(true, true), ticked(false, false)], ids = people.map(c => c.id), many = (offer?: boolean) => checkMany({ ids, channel: 'sms', body: 'Hi', offer })
    expect([many(), many(true)]).toMatchObject([{ ready: [ids[0], ids[2]], notAgreed: 2 }, { ready: [ids[1], ids[2]], notAgreed: 2 }])
    const ask = async (path: string, body: object) => (await app.request(`http://localhost:4747/api/contacts/message${path}`, { method: 'POST', headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: JSON.stringify({ ids, channel: 'sms', body: 'Hi', ...body }) }, { door: 'home' })).json() as any
    expect((await ask('/check', { offer: true })).ready).toEqual([ids[1], ids[2]])
    const { messageIds } = await ask('', { offer: true })
    expect(db.select().from(messages).all().filter(m => messageIds.includes(m.id)).map(m => [m.contactId, m.offer])).toEqual([[ids[1], true], [ids[2], true]])
    // Ask AI says who is left out by what the words are, whatever it says itself.
    expect(findTool('message_people')!.title({ contactIds: ids, channel: 'sms', body: 'Get 20% off' })).toBe('Text 2 people (2 cannot be reached)')
  })
})

/** An agent that does this one thing by itself, or asks. Says what came of it. */
async function agentDoes(contactId: string, name: 'send_sms' | 'send_email', args: object, mode: AgentToolSetting['mode'] = 'auto') {
  let said = ''
  useFakeModel(async r => { const t = r.tools?.find(x => x.name === name); said ||= t ? (await t.run({ contactId, ...args })).text : 'not there'; return { text: 'Done', data: undefined, usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } } as any })
  const a = getAgent(saveAgent(null, { name: 'Bot', instructions: 'Help.', tools: [{ name, mode }] }).id)
  await startAgent(a, { contactId, why: 'Test.', outside: false, byHand: true, depth: 0 }).finished
  await settled()
  return said
}
const ASKED = /^Not done yet/

describe('an agent', () => {
  it('texts offers only to who agreed to those, also when it does not say that it is one', async () => {
    const info = ticked(true, false), both = ticked(true, true)
    expect(await agentDoes(info.id, 'send_sms', { body: 'See you at 3' })).toMatch(/not really sent/)
    expect(await agentDoes(info.id, 'send_sms', { body: 'News from us', offer: true })).toMatch(ASKED)
    expect(await agentDoes(info.id, 'send_sms', { body: 'Get 20% off this week' })).toMatch(ASKED)
    expect([texts(info.id), listApprovals('pending').length]).toEqual([['See you at 3'], 2])
    expect(await agentDoes(both.id, 'send_sms', { body: 'Get 20% off this week' })).toMatch(/not really sent/)
    expect(db.select().from(messages).where(eq(messages.contactId, both.id)).get()!.offer).toBe(true)
    // Your yes makes it yours.
    for (const a of listApprovals('pending')) await approve(a.id)
    expect(texts(info.id)).toHaveLength(3)
    expect(describeContact({ contactId: info.id })).toContain('They agreed to reminders and answers by text, but not to offers.')
    expect(describeContact({ contactId: both.id })).not.toContain('offers')
  })
  it('emails nobody on the never-email list, except to answer who just wrote', async () => {
    const c = person(), mail = { subject: 'Hello', body: 'Hi there' }, emails = () => db.select().from(messages).where(eq(messages.contactId, c.id)).all().filter(m => m.direction === 'out').length
    block(['client.test'])
    expect(describeContact({ contactId: c.id })).toContain('Their address is on the never-email list.')
    expect(await agentDoes(c.id, 'send_email', mail)).toMatch(ASKED)
    wrote(c)
    expect(describeContact({ contactId: c.id })).not.toContain('never-email list')
    expect([await agentDoes(c.id, 'send_email', mail), emails()]).toEqual([expect.stringMatching(/not really sent/), 1])
    // A day later it is no answer any more.
    vi.setSystemTime(Date.now() + DAY + 1)
    expect(await agentDoes(c.id, 'send_email', { ...mail, subject: 'Again' })).toMatch(ASKED)
    // Never after they unsubscribed, also when they write.
    block([c.email!], 'unsubscribed'); wrote(c)
    expect([await agentDoes(c.id, 'send_email', { ...mail, subject: 'Once more' }), emails()]).toEqual([expect.stringMatching(ASKED), 1])
  })
})

describe('the never-email list', () => {
  it('holds for everything that goes out by itself, and not for what you write', async () => {
    const c = person(), other = person(), send = (more = {}) => sendMessage({ contactId: c.id, channel: 'email', subject: 'Hi', body: 'Hello', ...more })
    block([c.email!])
    expect([await code(byItself(() => send())), await code(byItself(() => send(), 'agent')), await code(send())]).toEqual(['never_email', 'never_email', null])
    // A copy goes to somebody, too.
    expect(await code(byItself(() => sendMessage({ contactId: other.id, channel: 'email', subject: 'Hi', body: 'Hello', cc: c.email! })))).toBe('never_email')
    // Planned before they were put on it.
    const late = await byItself(() => sendMessage({ contactId: other.id, channel: 'email', subject: 'Hi', body: 'Hello', scheduledAt: Date.now() + DAY }), 'agent')
    block([other.email!]); vi.setSystemTime(Date.now() + DAY)
    expect(await byItself(() => deliver(late.id), 'agent')).toMatchObject({ status: 'failed', error: expect.stringMatching(/on your never-email list/) })
    // Not by itself, but when you click on it.
    expect([(await byItself(() => retryMessage(late.id), 'agent')).status, (await retryMessage(late.id)).status]).toEqual(['failed', 'sent'])
  })
  it('leaves them out of an email to many', async () => {
    const [free, listed] = [person(), person()], message = { ids: [free.id, listed.id], channel: 'email' as const, subject: 'Hi', body: 'Hello' }
    block([listed.email!])
    expect(checkMany(message)).toMatchObject({ ready: [free.id], blocked: 1 })
    expect((await messageMany(message)).messageIds).toHaveLength(1)
    expect(checkMany({ ...message, channel: 'sms' })).toMatchObject({ blocked: 0 })
  })
  it('remembers that somebody unsubscribed, whatever stood there before', () => {
    const c = person()
    block([c.email!]); block(['client.test']); wrote(c)
    expect([blockedAs(c.email!), neverEmail(c.id, c.email!)]).toEqual(['manual', null])
    block([c.email!], 'unsubscribed'); block([c.email!], 'bounced'); block([c.email!])
    expect([blockedAs(c.email!), neverEmail(c.id, c.email!)]).toEqual(['unsubscribed', 'unsubscribed'])
    // Somebody else there who wrote is not meant by that.
    const colleague = person(); wrote(colleague)
    expect(neverEmail(colleague.id, colleague.email!)).toBeNull()
    for (const b of listBlocked()) unblock(b.id)
    expect(neverEmail(c.id, c.email!)).toBeNull()
  })
  it('does not lift do not disturb', async () => {
    const c = person(); setDnd(c.id, { email: true }); wrote(c)
    expect(await code(byItself(() => sendMessage({ contactId: c.id, channel: 'email', subject: 'Hi', body: 'Hello' })))).toBe('dnd')
  })
})
