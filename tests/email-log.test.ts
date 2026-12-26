import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, emailEvents, emailSends, messages } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent, type CrmEvent } from '../server/lib/bus.ts'
import { setSetting } from '../server/lib/settings.ts'
import { createContact, mergeContacts } from '../server/services/contacts.ts'
import { answeredBy, noteEvent, noteSent, sweepUnsent } from '../server/services/email-log.ts'
import { cancelScheduled, practiceReply, receiveMessage, retryMessage, sendMessage } from '../server/services/messages.ts'
import { deleteContacts, eraseDeleted } from '../server/services/trash.ts'

seed(); setSetting('practice_mode', true)
const events: CrmEvent[] = []
onEvent(e => { if (e.type.startsWith('email.')) events.push(e) })
beforeEach(async () => { await eventsSettled(); events.length = 0 })

let n = 0
const person = () => createContact({ name: 'Maya Chen', email: `log${++n}@client.test` })
const origin = { workflowId: 'w1', runId: 'r1', stepId: 's1', variantId: 'v1' }
const write = (contactId: string, extra: object = {}) => sendMessage({ contactId, channel: 'email', subject: 'Hello', body: 'x', origin, ...extra })
const sendOf = (id: string) => db.select().from(emailSends).where(eq(emailSends.messageId, id)).get()
/** As if it had really gone out through Gmail. */
const real = (id: string, at: number, extra: object = {}) => {
  db.update(messages).set({ provider: 'gmail', providerId: `g-${id}`, simulated: false, createdAt: at, ...extra }).where(eq(messages.id, id)).run()
  db.update(emailSends).set({ sentAt: at, practice: false }).where(eq(emailSends.messageId, id)).run()
}
const totals = () => { const all = db.select().from(emailSends).all().filter(s => s.sentAt > 0); return [all.length, all.filter(s => s.repliedAt).length, all.filter(s => s.bouncedAt).length] }

describe('what counts as sent', () => {
  it('counts an email once it went out, and not before', async () => {
    const c = person()
    const failed = await write(c.id, { body: '[fail]' }), later = await write(c.id, { scheduledAt: Date.now() + 60_000 })
    expect([sendOf(failed.id)!.sentAt, sendOf(later.id)!.sentAt]).toEqual([0, 0])
    db.update(messages).set({ body: 'fine now' }).where(eq(messages.id, failed.id)).run()
    expect((await retryMessage(failed.id)).status).toBe('sent')
    const { sentAt } = sendOf(failed.id)!
    expect(sentAt).toBeGreaterThan(0)
    expect(sendOf(failed.id)).toMatchObject({ ...origin, practice: true, contactId: c.id, mailboxId: 'main' })
    noteSent(failed.id, false, sentAt + 5000)
    expect(sendOf(failed.id)).toMatchObject({ sentAt, practice: true })
    cancelScheduled(later.id)
    expect(sendOf(later.id)).toBeUndefined()
  })
  it('forgets emails that never went out when their person is deleted, and keeps the numbers of those that did', async () => {
    const c = person(), sent = await write(c.id), failed = await write(c.id, { body: '[fail]' })
    noteEvent(sent.id, { type: 'reply', ref: 'del:1' })
    const before = totals()
    deleteContacts([c.id]); sweepUnsent()
    expect(totals()).toEqual(before)
    // It is still theirs, in case they come back.
    expect(sendOf(failed.id)).toBeDefined()
    await eraseDeleted([c.id]); sweepUnsent()
    expect(totals()).toEqual(before)
    expect(sendOf(sent.id)).toMatchObject({ contactId: c.id, repliedAt: expect.any(Number) })
    expect(sendOf(failed.id)).toBeUndefined()
  })
  it('follows the person when two contacts are merged', async () => {
    const a = person(), b = person(), m = await write(b.id)
    mergeContacts(a.id, b.id)
    expect(sendOf(m.id)!.contactId).toBe(a.id)
  })
})

describe('what happens to an email', () => {
  it('writes the same thing down once, keeps the first time and says so once', async () => {
    const m = await write(person().id), at = Date.now()
    noteEvent(m.id, { type: 'open', at: at + 100, ref: 'x:1' }); noteEvent(m.id, { type: 'open', at: at + 100, ref: 'x:1' })
    noteEvent(m.id, { type: 'open', at: at + 50, ref: 'x:0' })
    noteEvent(m.id, { type: 'click', at, url: 'https://a.test' }); noteEvent(m.id, { type: 'click', at, url: 'https://a.test' }); noteEvent(m.id, { type: 'click', at, url: 'https://b.test' })
    await eventsSettled()
    expect(sendOf(m.id)).toMatchObject({ openedAt: at + 50, clickedAt: at })
    expect(db.select().from(emailEvents).where(eq(emailEvents.messageId, m.id)).all().map(e => e.type).sort()).toEqual(['click', 'click', 'open', 'open'])
    expect(events.map(e => [e.type, e.data.first])).toEqual([['email.opened', true], ['email.clicked', true]])
    expect(events[0]).toMatchObject({ contactId: m.contactId, data: { sendId: m.id, ...origin } })
  })
  it('never counts a machine, and knows a bad address from a full mailbox', async () => {
    const m = await write(person().id)
    noteEvent(m.id, { type: 'open', machine: true, ref: 'bot:1' })
    expect(sendOf(m.id)!.openedAt).toBeNull()
    noteEvent(m.id, { type: 'bounce', hard: true, detail: 'That email address does not exist.', ref: 'b:1' })
    await eventsSettled()
    expect(events).toMatchObject([{ type: 'email.bounced', data: { hard: true, detail: 'That email address does not exist.' } }])
  })
  it('takes whatever happens to an email as proof that it went out', async () => {
    const m = await write(person().id, { body: '[fail]' })
    noteEvent(m.id, { type: 'open', at: Date.now() + 1000, ref: 'late:1' })
    expect(sendOf(m.id)!.sentAt).toBeGreaterThan(0)
    expect(sendOf(m.id)!.sentAt).toBeLessThan(sendOf(m.id)!.openedAt!)
  })
  it('ignores an email it does not know', () => { expect(() => noteEvent('nobody', { type: 'open' })).not.toThrow() })
})

describe('which email an answer belongs to', () => {
  const setUp = async () => {
    const c = person(), t = Date.now() - 10_000, [one, two, other] = [await write(c.id), await write(c.id), await write(c.id, { subject: 'Else' })]
    real(one.id, t, { threadId: `T${c.id}`, rfcMessageId: `<1-${c.id}>` }); real(two.id, t + 1000, { threadId: `T${c.id}`, rfcMessageId: `<2-${c.id}>` }); real(other.id, t + 2000, { threadId: 'U', rfcMessageId: `<3-${c.id}>` })
    return { c, t, one: one.id, two: two.id, other: other.id }
  }
  it('goes by the email it names, then the thread, then the person', async () => {
    const { c, t, one, two, other } = await setUp(), m = { contactId: c.id, threadId: `T${c.id}` as string | null, createdAt: t + 5000 }
    expect(answeredBy(m, [`<1-${c.id}>`])?.messageId).toBe(one)
    expect(answeredBy(m, [`<2-${c.id}>`, `<1-${c.id}>`])?.messageId).toBe(two)
    expect(answeredBy(m)?.messageId).toBe(two)
    expect(answeredBy({ ...m, createdAt: t - 61_000 })).toBeUndefined()
    expect(answeredBy({ ...m, threadId: null })?.messageId).toBe(other)
    expect(answeredBy({ ...m, threadId: null, createdAt: t + 1500 })?.messageId).toBe(two)
    // The same thread ID in another mailbox is another thread.
    expect(answeredBy({ ...m, mailboxId: 'b' })?.messageId).toBe(other)
    // A practice email never reached them, so a real answer is not about it, and the other way round.
    db.update(emailSends).set({ practice: true }).where(eq(emailSends.messageId, other)).run()
    expect(answeredBy({ ...m, threadId: null })?.messageId).toBe(two)
  })
  it('does not take an answer to something written in Gmail for an answer to a campaign', async () => {
    const { c, t } = await setUp()
    receiveMessage({ channel: 'email', direction: 'out', from: 'me@x.test', to: c.email!, body: 'By hand', provider: 'gmail', providerId: 'hand', threadId: 'H', rfcMessageId: '<hand>' })
    expect(answeredBy({ contactId: c.id, threadId: 'H', createdAt: t + 9000 }, ['<hand>'])).toBeUndefined()
  })
  it('resolves two emails sent in the same moment to the later one', async () => {
    const { c, t, one, two } = await setUp()
    db.update(emailSends).set({ sentAt: t }).where(eq(emailSends.messageId, two)).run()
    expect(answeredBy({ contactId: c.id, threadId: `T${c.id}`, createdAt: t + 10 })?.messageId).toBe(two)
    expect(one).not.toBe(two)
  })
  it('counts newsletters only when they name one of our emails', async () => {
    const { c, other } = await setUp()
    const arrives = (extra: object) => receiveMessage({ channel: 'email', from: c.email!, body: 'x', provider: 'gmail', providerId: crypto.randomUUID(), bulk: true, ...extra })
    arrives({})
    expect(sendOf(other)!.repliedAt).toBeNull()
    arrives({ answers: [`<3-${c.id}>`] })
    expect(sendOf(other)!.repliedAt).not.toBeNull()
  })
  it('counts practice answers as practice', async () => {
    const c = person(), m = await write(c.id)
    await practiceReply({ contactId: c.id, channel: 'email', body: 'Sounds good' })
    expect(sendOf(m.id)).toMatchObject({ practice: true, repliedAt: expect.any(Number) })
  })
})
