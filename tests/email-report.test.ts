import { TZDate } from '@date-fns/tz'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { periodFrom } from '../shared/metrics.ts'
import { POSITIVE, type EmailStats, type Interest } from '../shared/campaigns.ts'
import { DEFAULT_SENDING } from '../shared/campaigns.ts'
import { fromEmails } from '../shared/workflows.ts'
import { app } from '../server/app.ts'
import { appointments, contacts, db, emailEvents, emailSends, mailboxes, messages, opportunities, sqlite, workflowPeople, workflows } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled } from '../server/lib/bus.ts'
import { setAccount } from '../server/lib/settings.ts'
import { cameFrom, NO_STATS, reportAll, reportOne, statsByVariant, statsByWorkflow } from '../server/services/email-report.ts'
import { createWorkflow, deleteWorkflow, listSummaries, saveWorkflow } from '../server/workflows/store.ts'
import { bookAppointment, listCalendars, updateAppointment } from '../server/services/calendars.ts'
import { mergeContacts } from '../server/services/contacts.ts'
import { ensureConversation } from '../server/services/conversations.ts'
import { noteEvent } from '../server/services/email-log.ts'
import { receiveMessage } from '../server/services/messages.ts'
import { runQuery } from '../server/services/metrics.ts'
import { createOpportunity, listPipelines, updateOpportunity } from '../server/services/opportunities.ts'
import { deleteContacts } from '../server/services/trash.ts'
import { at, clean, DAY, dice, HOUR, MIN, person, step, ZONE } from './campaign-world.ts'

type CampaignStep = ReturnType<typeof step>
const NOW = at(2027, 6, 30, 12)
beforeAll(() => { seed() })
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); setAccount({ timezone: ZONE }); clean(); db.delete(appointments).run() })
afterEach(async () => { await eventsSettled(); vi.useRealTimers() })

let n = 0
/** An email that went out at that time, with everything around it a real one leaves behind. */
type Id = { id: string }
function sent(c: Id | null, contactId: string, stepId: string, ms: number, more: Partial<typeof emailSends.$inferInsert> & { threadId?: string; subject?: string } = {}) {
  const id = `m${++n}`, { threadId = `t-${contactId}`, subject = 'Hello', ...rest } = more
  if (db.select({ id: contacts.id }).from(contacts).where(eq(contacts.id, contactId)).get()) db.insert(messages).values({ id, conversationId: ensureConversation(contactId).id, contactId, channel: 'email', direction: 'out', status: 'sent', source: 'campaign', provider: 'gmail', providerId: id, threadId, rfcMessageId: `<${id}@x>`, subject, body: 'x', createdAt: ms, workflowId: c?.id, fromAddress: 'old@send.example.com' }).run()
  db.insert(emailSends).values({ messageId: id, token: id, contactId, workflowId: c?.id, stepId, variantId: `${stepId}-a`, mailboxId: 'a', sentAt: ms, ...rest }).run()
  return id
}
const hit = (messageId: string, type: 'open' | 'click' | 'reply' | 'auto_reply' | 'bounce' | 'unsubscribe', ms: number, machine = false) => noteEvent(messageId, { type, at: ms, machine, ref: `r${++n}` })
const stepsOf = (steps: CampaignStep[]) => fromEmails(steps.map(x => ({ id: x.id, waitDays: x.waitDays, wordings: x.variants })))
const campaign = (name: string, steps: CampaignStep[] = [step('one', 0), step('two', 3), step('three', 4)], practice = false, list = true) => {
  const w = createWorkflow({ name, graph: { triggers: [], steps: stepsOf(steps) }, ...(list && { settings: { sending: { ...DEFAULT_SENDING, timezone: ZONE } } }) })
  return db.update(workflows).set({ practice, status: 'published' }).where(eq(workflows.id, w.id)).returning().get()
}
const get = (c: Id, range = {}) => reportOne(db.select().from(workflows).where(eq(workflows.id, c.id)).get()!, range)
const totals = (c: Id, range = {}) => get(c, range).totals
const deal = (contactId: string, ms: number, cents = 100_00, won?: number) => { const p = listPipelines()[0], o = createOpportunity({ name: 'Deal', contactId, pipelineId: p.id, stageId: p.stages[0].id, valueCents: cents }); if (won) updateOpportunity(o.id, { status: 'won' }); db.update(opportunities).set({ createdAt: ms, ...(won && { closedAt: won }) }).where(eq(opportunities.id, o.id)).run(); return o.id }

describe('what the numbers mean', () => {
  it('counts people once, however many emails they opened, clicked or answered', () => {
    const c = campaign('A'), [p, q, r] = [person(), person(), person()], d = at(2027, 6, 1, 10)
    const p1 = sent(c, p.id, 'one', d), p2 = sent(c, p.id, 'two', d + 3 * DAY); sent(c, q.id, 'one', d); const r1 = sent(c, r.id, 'one', d)
    hit(p1, 'open', d + HOUR); hit(p1, 'open', d + 2 * HOUR); hit(p2, 'open', d + 4 * DAY); hit(p1, 'click', d + HOUR); hit(p1, 'reply', d + 4 * DAY); hit(p1, 'reply', d + 5 * DAY)
    // A scanner is not a person, and an automatic reply is not an answer.
    hit(r1, 'open', d + 1000, true); hit(r1, 'click', d + 1000, true); hit(r1, 'auto_reply', d + MIN)
    expect(totals(c)).toEqual({ ...NO_STATS, contacted: 3, sent: 4, openable: 0, opened: 1, clicked: 1, replied: 1, autoReplied: 1 })
    expect(get(c).steps.map(s => [s.name, s.contacted, s.sent, s.opened, s.replied])).toEqual([['Email 1', 3, 3, 1, 1], ['Email 2', 1, 1, 1, 0], ['Email 3', 0, 0, 0, 0]])
    expect(get(c).previous).toEqual(NO_STATS)
  })
  it('gives an answer to the email it answers, also when a later one is out', async () => {
    const c = campaign('A'), p = person(), d = at(2027, 6, 1, 10), one = sent(c, p.id, 'one', d), two = sent(c, p.id, 'two', d + 3 * DAY); sent(c, p.id, 'three', d + 7 * DAY)
    // They answer the second one after the third went out, and then once more.
    receiveMessage({ channel: 'email', from: p.email!, body: 'Yes', provider: 'gmail', providerId: 'r1', threadId: `t-${p.id}`, answers: [`<${two}@x>`, `<${one}@x>`], createdAt: d + 8 * DAY })
    receiveMessage({ channel: 'email', from: p.email!, body: 'And one more thing', provider: 'gmail', providerId: 'r2', threadId: `t-${p.id}`, answers: [`<${two}@x>`], createdAt: d + 9 * DAY })
    await eventsSettled()
    const r = get(c)
    expect(r.totals.replied).toBe(1)
    expect(r.steps.map(s => s.replied)).toEqual([0, 1, 0])
    expect(r.replyTimes).toEqual(expect.arrayContaining([{ day: 'wed', hour: 10, count: 1 }, { day: 'thu', hour: 10, count: 1 }]))
  })
  it('keeps two campaigns with the same person apart, and counts them once together', () => {
    const a = campaign('A'), b = campaign('B'), p = person(), d = at(2027, 6, 1, 10)
    sent(a, p.id, 'one', d); const m = sent(b, p.id, 'one', d + 10 * DAY); hit(m, 'reply', d + 11 * DAY)
    expect([totals(a).replied, totals(b).replied]).toEqual([0, 1])
    expect(reportAll().totals).toMatchObject({ contacted: 1, sent: 2, replied: 1 })
    expect([a, b].map(c => statsByWorkflow().get(c.id)).map(x => [x!.contacted, x!.replied])).toEqual([[1, 0], [1, 1]])
  })
  it('still counts an answer that comes long after the campaign ended, on the day it came', () => {
    const c = campaign('A'), p = person(), m = sent(c, p.id, 'one', at(2027, 5, 3, 10))
    db.update(workflows).set({ finishedAt: Date.now() }).run()
    hit(m, 'reply', at(2027, 6, 20, 9))
    expect(totals(c).replied).toBe(1)
    expect(totals(c, { from: '2027-06-14', to: '2027-06-20' })).toMatchObject({ contacted: 0, sent: 0, replied: 1 })
    expect(get(c, { from: '2027-06-21', to: '2027-06-27' })).toMatchObject({ totals: { replied: 0 }, previous: { replied: 1 } })
  })
  it('changes nothing when a contact is deleted, and follows them when two are merged', () => {
    const c = campaign('A'), [p, q, r] = [person(), person(), person()], d = at(2027, 6, 1, 10)
    for (const x of [p, q, r]) hit(sent(c, x.id, 'one', d), 'reply', d + DAY)
    const before = get(c)
    deleteContacts([p.id])
    expect(get(c)).toEqual(before)
    mergeContacts(q.id, r.id)
    expect(totals(c)).toMatchObject({ contacted: 2, sent: 3, replied: 2 })
  })
  it('never mixes practice with the real thing', () => {
    const c = campaign('A'), play = campaign('P', undefined, true), p = person(), d = at(2027, 6, 1, 10)
    sent(c, p.id, 'one', d); hit(sent(c, p.id, 'two', d, { practice: true }), 'reply', d + 1)
    hit(sent(play, p.id, 'one', d, { practice: true }), 'reply', d + 1)
    // Written, but it never left.
    sent(c, person().id, 'one', 0)
    expect(totals(c)).toMatchObject({ sent: 1, replied: 0 })
    expect(totals(play)).toMatchObject({ sent: 1, replied: 1 })
    expect(reportAll().totals).toMatchObject({ sent: 1, replied: 0 })
  })
  it('credits opportunities, meetings and wins to the last campaign that wrote to them, for 90 days', () => {
    const a = campaign('A'), b = campaign('B'), d = at(2027, 1, 4, 10), cal = listCalendars()[0].id, [p, q, r, s] = [person(), person(), person(), person()]
    sent(a, p.id, 'one', d); sent(b, p.id, 'one', d + 20 * DAY); sent(b, p.id, 'two', d + 30 * DAY)
    deal(p.id, d - DAY, 5_00) // before anything was sent
    deal(p.id, d + 10 * DAY, 10_00, d + 100 * DAY); deal(p.id, d + 31 * DAY, 20_00); deal(p.id, d + 32 * DAY, 30_00, d + 40 * DAY)
    deal(p.id, d + 111 * DAY, 40_00) // 91 days after the first email of B
    sent(a, q.id, 'one', d); const visit = bookAppointment({ calendarId: cal, contactId: q.id, startAt: d + 5 * DAY }), off = bookAppointment({ calendarId: cal, contactId: r.id, startAt: d + 5 * DAY })
    db.update(appointments).set({ createdAt: d + DAY }).run(); sent(a, r.id, 'one', d); updateAppointment(off.id, { status: 'cancelled' }); void visit
    deal(s.id, d + DAY, 99_00) // nobody wrote to them
    expect(totals(a)).toMatchObject({ opportunities: 1, opportunityCents: 10_00, won: 1, wonCents: 10_00, meetings: 1 })
    expect(totals(b)).toMatchObject({ opportunities: 1, opportunityCents: 50_00, won: 1, wonCents: 30_00, meetings: 0 })
    expect(get(b).steps.map(x => x.opportunities)).toEqual([0, 1, 0])
    expect(reportAll().totals).toMatchObject({ opportunities: 1, opportunityCents: 60_00, won: 1, wonCents: 40_00 })
    expect(totals(a, { from: '2027-04-01', to: '2027-04-30' })).toMatchObject({ opportunities: 0, won: 1, wonCents: 10_00 })
  })
  it('puts what happened on the day of the account, also around midnight and clock changes', () => {
    const c = campaign('A'), p = person(), q = person()
    sent(c, p.id, 'one', at(2027, 3, 13, 23, 59)); sent(c, q.id, 'one', at(2027, 3, 14, 0, 1)); hit(sent(c, p.id, 'two', at(2027, 3, 14, 23, 45)), 'open', at(2027, 3, 15, 0, 0))
    expect(get(c, { from: '2027-03-13', to: '2027-03-15' }).byDay.map(d => [d.day, d.sent, d.contacted, d.opened])).toEqual([['2027-03-13', 1, 1, 0], ['2027-03-14', 2, 1, 0], ['2027-03-15', 0, 0, 1]])
    expect(totals(c, { from: '2027-03-14', to: '2027-03-14' })).toMatchObject({ sent: 2, contacted: 2 })
  })
  it('keeps what was deleted from the campaign since, so the steps still add up', () => {
    const c = campaign('A', [step('one', 0, ['<p>a</p>', '<p>b</p>']), step('two', 3)]), [p, q] = [person(), person()], d = at(2027, 6, 1, 10)
    sent(c, p.id, 'one', d); sent(c, q.id, 'one', d, { variantId: 'one-b', subject: 'Old B' }); sent(c, p.id, 'two', d + 3 * DAY, { subject: 'Re: Hello', mailboxId: 'b' })
    saveWorkflow(c.id, { graph: { triggers: [], steps: stepsOf([step('one', 0, '<p>a</p>')]) } })
    const r = get(c)
    expect(r.steps.map(s => [s.name, !!s.removed, s.sent, s.variants.map(v => [v.letter, v.subject, v.sent, !!v.removed])])).toEqual([['Email 1', false, 2, [['A', 'Hello', 1, false], ['B', 'Old B', 1, true]]], ['Email 2', true, 1, [['A', 'Re: Hello', 1, true]]]])
    expect(r.steps.reduce((sum, s) => sum + s.sent, 0)).toBe(r.totals.sent)
    db.insert(mailboxes).values({ id: 'a', email: 'a@send.example.com' }).run()
    expect(get(c).mailboxes.map(m => [m.email, m.sent])).toEqual([['a@send.example.com', 2], ['old@send.example.com', 1]])
  })
  it('keeps automations that start by themselves out of the email campaigns, unless all of them are asked for', () => {
    const list = campaign('List'), welcome = campaign('Welcome', undefined, false, false), p = person(), q = person(), d = at(2027, 6, 1, 10)
    sent(list, p.id, 'one', d); const m = sent(welcome, q.id, 'one', d); hit(m, 'reply', d + 1)
    // By hand, or from an automation that was deleted.
    sent(null, q.id, 'one', d); sent({ id: 'gone' }, q.id, 'one', d)
    expect(reportAll().totals).toMatchObject({ contacted: 1, sent: 1, replied: 0 })
    expect(reportAll({}, 'all').totals).toMatchObject({ contacted: 2, sent: 2, replied: 1 })
    expect(totals(welcome)).toMatchObject({ sent: 1, replied: 1 })
  })
  it('knows how many could have opened or clicked', () => {
    const c = campaign('A'), [p, q] = [person(), person()], d = at(2027, 6, 1, 10)
    hit(sent(c, p.id, 'one', d), 'reply', d + 1); hit(sent(c, p.id, 'two', d + 3 * DAY, { tracksOpens: true }), 'open', d + 4 * DAY); sent(c, q.id, 'one', d)
    expect(totals(c)).toMatchObject({ contacted: 2, openable: 1, clickable: 0, opened: 1 })
    expect(get(c).steps.map(x => x.openable)).toEqual([0, 1, 0])
  })
  it('takes an email from before there were wordings for wording A', () => {
    const c = campaign('A', []), [p, q] = [person(), person()], d = at(2027, 6, 1, 10)
    saveWorkflow(c.id, { graph: { triggers: [], steps: fromEmails([{ id: 'one', waitDays: 0, wordings: [{ subject: 'Hello', html: 'x' }, { subject: 'Hey', html: 'y' }] }]) } })
    hit(sent(c, p.id, 'one', d, { variantId: null }), 'reply', d + 1); sent(c, q.id, 'one', d, { variantId: 'a' })
    expect(get(c).steps[0].variants.map(v => [v.letter, v.sent, v.replied, !!v.removed])).toEqual([['A', 2, 1, false], ['B', 0, 0, false]])
    expect(statsByVariant(c.id).get('one/a')).toMatchObject({ sent: 2, contacted: 2, replied: 1 })
  })
  it('forgets a deleted campaign, and answers with nothing for an empty one', () => {
    const c = campaign('A'), p = person(); sent(c, p.id, 'one', NOW - DAY)
    deleteWorkflow(c.id)
    expect(reportAll().totals).toEqual(NO_STATS)
    const e = campaign('Empty')
    expect(get(e)).toMatchObject({ totals: NO_STATS, byDay: [], mailboxes: [], replyTimes: [], interests: [] })
    expect(get(e, { from: '2027-06-01', to: '2027-06-03' }).byDay).toHaveLength(3)
    expect(() => get(e, { from: '2027-06-03', to: '2027-06-01' })).toThrow('end date')
  })
})

// ---- Against a count that is slow and obvious ----

type Row = typeof emailSends.$inferSelect
type Ev = typeof emailEvents.$inferSelect
/** Written on its own, from the definitions, with nothing but loops. */
function slow(sends: Row[], happened: Ev[], deals: (typeof opportunities.$inferSelect)[], visits: (typeof appointments.$inferSelect)[], all: Row[], mine: (s: Row) => boolean, from = -Infinity, to = Infinity): EmailStats {
  const inside = (t: number | null) => t != null && t >= from && t < to, who = (list: (string | null)[]) => new Set(list).size
  const own = sends.filter(mine), owner = new Map(own.map(s => [s.messageId, s]))
  const of = (type: Ev['type']) => happened.filter(e => e.type === type && !e.machine && inside(e.at) && owner.has(e.messageId)).map(e => owner.get(e.messageId)!)
  const credit = (contactId: string | null, when: number) => {
    if (!contactId) return false
    const before = all.filter(s => s.contactId === contactId && s.sentAt <= when)
    if (!before.length) return false
    let last = before[0]
    for (const s of before) if (s.sentAt >= last.sentAt) last = s
    const first = Math.min(...all.filter(s => s.contactId === contactId && s.workflowId === last.workflowId).map(s => s.sentAt))
    return when - first <= 90 * DAY && sends.includes(last) && mine(last)
  }
  const opps = deals.filter(o => credit(o.contactId, o.createdAt)), won = opps.filter(o => o.status === 'won' && inside(o.closedAt)), fresh = opps.filter(o => inside(o.createdAt))
  return {
    contacted: who(own.filter(s => inside(s.sentAt)).map(s => s.contactId)), sent: own.filter(s => inside(s.sentAt)).length, openable: who(own.filter(s => inside(s.sentAt) && s.tracksOpens).map(s => s.contactId)), clickable: who(own.filter(s => inside(s.sentAt) && s.tracksClicks).map(s => s.contactId)),
    opened: who(of('open').map(s => s.contactId)), clicked: who(of('click').map(s => s.contactId)), replied: who(of('reply').map(s => s.contactId)), autoReplied: who(of('auto_reply').map(s => s.contactId)), positive: who(of('reply').filter(s => s.positive).map(s => s.contactId)),
    bounced: new Set(of('bounce').map(s => s.messageId)).size, unsubscribed: who(of('unsubscribe').map(s => s.contactId)),
    opportunities: who(fresh.map(o => o.contactId)), opportunityCents: fresh.reduce((a, o) => a + o.valueCents, 0), won: who(won.map(o => o.contactId)), wonCents: won.reduce((a, o) => a + o.valueCents, 0),
    meetings: who(visits.filter(v => !['cancelled', 'invalid'].includes(v.status) && inside(v.createdAt) && credit(v.contactId, v.createdAt)).map(v => v.contactId)),
  }
}
it('agrees with a slow count, for every campaign, step, wording, mailbox and day', async () => {
  const roll = dice(42), pick = <T>(list: T[]) => list[Math.floor(roll() * list.length)], steps = [step('one', 0, ['<p>a</p>', '<p>b</p>']), step('two', 3), step('three', 4)]
  const all = [campaign('A', steps), campaign('B', steps), campaign('C', steps), campaign('Play', steps, true)], people = Array.from({ length: 90 }, () => person()), pipeline = listPipelines()[0], cal = listCalendars()[0].id
  const start = at(2027, 3, 1, 8)
  for (const c of all) for (const p of people) {
    if (roll() < 0.4) continue
    db.insert(workflowPeople).values({ workflowId: c.id, contactId: p.id, interest: roll() < 0.5 ? pick(['interested', 'meeting', 'later', 'not_interested', 'out_of_office'] as Interest[]) : null }).run()
    let when = start + roll() * 60 * DAY
    for (const s of steps.slice(0, 1 + Math.floor(roll() * 3))) {
      const id = sent(c, p.id, s.id, Math.round(when), { variantId: pick(s.variants).id, mailboxId: pick(['a', 'b', 'c']), practice: roll() < 0.03 ? !c.practice : c.practice, tracksOpens: s.id === 'two', tracksClicks: s.id === 'three' })
      const later = (days: number) => Math.round(when + roll() * days * DAY)
      for (let i = 0; i < 3; i++) if (roll() < 0.3) hit(id, 'open', later(30), roll() < 0.3)
      if (roll() < 0.1) hit(id, 'click', later(20), roll() < 0.3)
      if (roll() < 0.15) { hit(id, 'reply', later(40)); if (roll() < 0.4) hit(id, 'reply', later(40)) }
      if (roll() < 0.08) hit(id, 'auto_reply', later(1))
      if (roll() < 0.05) hit(id, 'bounce', later(1))
      if (roll() < 0.04) hit(id, 'unsubscribe', later(10))
      when += (1 + roll() * 9) * DAY
    }
  }
  await eventsSettled()
  for (const s of db.select().from(emailSends).all()) if (s.repliedAt) { const i = db.select().from(workflowPeople).where(sql`workflow_id = ${s.workflowId} and contact_id = ${s.contactId}`).get()?.interest; db.update(emailSends).set({ positive: !!i && POSITIVE.includes(i) }).where(eq(emailSends.messageId, s.messageId)).run() }
  for (const p of people) while (roll() < 0.5) {
    const when = Math.round(start + roll() * 200 * DAY - 10 * DAY)
    if (roll() < 0.6) db.insert(opportunities).values({ name: 'x', contactId: p.id, pipelineId: pipeline.id, stageId: pipeline.stages[0].id, valueCents: Math.floor(roll() * 1000) * 100, createdAt: when, ...(roll() < 0.4 && { status: 'won' as const, closedAt: Math.round(when + roll() * 40 * DAY) }) }).run()
    else db.insert(appointments).values({ calendarId: cal, contactId: p.id, title: 'x', startAt: when, endAt: when + HOUR, status: pick(['confirmed', 'cancelled', 'showed', 'invalid']), createdAt: when }).run()
  }
  // Some contacts are gone by now. Their opportunities and meetings went with them, what they were sent did not.
  deleteContacts(people.slice(0, 8).map(p => p.id))
  vi.setSystemTime(at(2027, 8, 30, 12))

  const rows = db.select().from(emailSends).all().filter(s => s.sentAt > 0), events = db.select().from(emailEvents).all(), deals = db.select().from(opportunities).all(), visits = db.select().from(appointments).all()
  expect(rows.length).toBeGreaterThan(350); expect(events.length).toBeGreaterThan(400); expect(deals.length).toBeGreaterThan(20)
  const day = (d: string) => { const [y, m, x] = d.split('-').map(Number); return at(y, m, x) }, after = (d: string) => { const [y, m, x] = d.split('-').map(Number); return at(y, m, x + 1) }
  const ranges: ({ from: string; to: string } | undefined)[] = [undefined, { from: '2027-03-08', to: '2027-03-21' }, { from: '2027-04-10', to: '2027-04-10' }, { from: '2027-02-01', to: '2027-08-30' }, { from: '2027-07-01', to: '2027-08-15' }]
  let checked = 0
  for (const range of ranges) {
    const from = range ? day(range.from) : -Infinity, to = range ? after(range.to) : Infinity
    for (const c of [...all, null]) {
      const practice = !!c?.practice, real = rows.filter(s => s.practice === practice), mine = real.filter(s => (c ? s.workflowId === c.id : true)), r = c ? get(c, range) : reportAll(range), count = (which: (s: Row) => boolean, a = from, b = to) => slow(mine, events, deals, visits, real, which, a, b)
      expect(r.totals).toEqual(count(() => true))
      if (range) { const length = Math.round((after(range.to) - day(range.from)) / DAY), [y, m, d] = range.from.split('-').map(Number); expect(r.previous).toEqual(count(() => true, at(y, m, d - length), from)) }
      for (const s of r.steps) {
        expect(s).toMatchObject({ ...count(x => x.stepId === s.stepId) })
        for (const v of s.variants) expect(v).toMatchObject({ ...count(x => x.stepId === s.stepId && x.variantId === v.variantId) })
      }
      for (const b of r.mailboxes) expect(b).toMatchObject({ ...count(x => x.mailboxId === b.mailboxId) })
      expect(r.mailboxes.reduce((a, b) => a + b.sent, 0)).toBe(r.totals.sent)
      // The days add up to the totals, and each person counts on their first day.
      for (const k of ['sent', 'contacted', 'opened', 'clicked', 'replied', 'positive', 'bounced', 'unsubscribed'] as const) expect([k, r.byDay.reduce((a, d) => a + d[k], 0)]).toEqual([k, r.totals[k]])
      const firsts = new Map<string, number>()
      for (const e of events) { const s = mine.find(x => x.messageId === e.messageId); if (s && e.type === 'reply' && !e.machine && e.at >= from && e.at < to) firsts.set(s.contactId!, Math.min(firsts.get(s.contactId!) ?? Infinity, e.at)) }
      for (const d of r.byDay) expect([d.day, d.replied]).toEqual([d.day, [...firsts.values()].filter(t => t >= day(d.day) && t < after(d.day)).length])
      const answers = events.filter(e => e.type === 'reply' && !e.machine && e.at >= from && e.at < to && mine.some(s => s.messageId === e.messageId))
      expect(r.replyTimes.reduce((a, t) => a + t.count, 0)).toBe(answers.length)
      for (const t of r.replyTimes) expect(t.count).toBe(answers.filter(e => { const x = new TZDate(e.at, ZONE); return x.getHours() === t.hour && ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][x.getDay()] === t.day }).length)
      expect(r.interests.filter(i => i.interest !== 'out_of_office').reduce((a, i) => a + i.count, 0)).toBeLessThanOrEqual(r.totals.replied)
      checked++
    }
  }
  expect(checked).toBe(25)
  // An opportunity and a meeting name the campaign they count for. Both are counted in people.
  const from = (list: { id: string; contactId: string | null }[], c: { id: string }) => list.filter(x => cameFrom(x.id)?.id === c.id).map(x => x.contactId)
  for (const c of all.filter(c => !c.practice)) expect([deals, visits].map(list => new Set(from(list, c)).size)).toEqual([get(c).totals.opportunities, get(c).totals.meetings])
  expect(deals.some(d => !cameFrom(d.id))).toBe(true)
  // The dashboards have the same numbers, asked their own way.
  const RESULTS = ['opportunities', 'opportunity_value', 'meetings', 'won', 'won_value'], pickOf = (s: EmailStats | undefined) => (s ? [s.opportunities, s.opportunityCents, s.meetings, s.won, s.wonCents] : [0, 0, 0, 0, 0]), measures = RESULTS.map(metric => ({ metric }))
  const some = (s: EmailStats) => pickOf(s).some(n => n > 0)
  expect(pickOf(reportAll().totals).every(n => n > 0)).toBe(true)
  for (const dates of ranges) {
    const range = dates ? `${dates.from}..${dates.to}` : 'all', r = reportAll(dates), ask = (q: object) => runQuery({ source: 'automation_results', measures, ...q }, { range, type: 'table' })
    const now = ask({ compare: true })
    expect(now.columns.map(c => c.total)).toEqual(pickOf(r.totals))
    if (dates) expect(now.columns.map(c => c.before)).toEqual(pickOf(r.previous))
    const by = new Map(ask({ groupBy: { field: 'result.workflow_id' }, limit: 50 }).rows.map(x => [x.label, x.values]))
    for (const c of all.filter(c => !c.practice)) {
      const own = get(c, dates), only = { match: 'all' as const, conditions: [{ field: 'result.workflow_id', op: 'is' as const, value: c.name }] }
      expect([c.name, by.get(c.name) ?? pickOf(undefined)]).toEqual([c.name, pickOf(own.totals)])
      expect(ask({ filters: only, groupBy: { field: 'result.step' }, limit: 50 }).rows.map(x => x.values).sort()).toEqual(own.steps.filter(some).map(pickOf).sort())
      expect(ask({ filters: only, groupBy: { field: 'result.mailbox_id' }, limit: 50 }).rows.map(x => x.values).sort()).toEqual(own.mailboxes.filter(some).map(pickOf).sort())
    }
    if (dates) { const days = runQuery({ source: 'automation_results', measures, groupBy: { field: 'date', by: 'day' } }, { range, type: 'line' }); expect(RESULTS.map((_, i) => days.rows.reduce((n, x) => n + (x.values[i] ?? 0), 0))).toEqual(pickOf(r.totals)) }
  }
  // The list shows the same as the report.
  for (const c of all) expect(statsByWorkflow(c.id).get(c.id)).toEqual(totals(c))
  expect([...statsByWorkflow()].sort()).toEqual(all.map(c => [c.id, totals(c)] as const).sort())
}, 60_000)

it('is quick with 50,000 emails', () => {
  const steps = [step('one', 0, ['<p>a</p>', '<p>b</p>']), step('two', 3), step('three', 4)], ids = Array.from({ length: 6 }, (_, i) => campaign(`Big ${i}`, steps).id)
  sqlite.exec(`with recursive n(i) as (select 0 union all select i + 1 from n where i < 49999)
    insert into email_sends (message_id, token, contact_id, workflow_id, step_id, variant_id, mailbox_id, sent_at, opened_at) select 'x' || i, 'x' || i, 'c' || (i / 3), json_extract('${JSON.stringify(ids)}', '$[' || ((i / 3) % 6) || ']'), case i % 3 when 0 then 'one' when 1 then 'two' else 'three' end, 'one-a', 'box' || (i % 7), ${at(2027, 1, 4, 9)} + i * 250000, null from n;
    insert into email_events (id, message_id, type, at, machine) select 'e' || rowid, message_id, case rowid % 5 when 0 then 'reply' when 1 then 'click' else 'open' end, sent_at + 3600000, rowid % 7 = 0 from email_sends where rowid % 2 = 0;`)
  // The best of three, because other programs may be busy at the same time.
  const time = (fn: () => unknown) => Math.min(...[0, 0, 0].map(() => { const t = performance.now(); fn(); return Math.round(performance.now() - t) }))
  const took = { list: time(listSummaries), all: time(() => reportAll({ from: '2027-01-01', to: '2027-05-30' })), one: time(() => get({ id: ids[0] })) }
  console.log('ms with 50,000 emails:', took)
  expect(Math.max(...Object.values(took))).toBeLessThan(2_000)
  expect(reportAll().totals.sent).toBe(50_000)
}, 60_000)

it('compares with the same days as every other report', async () => {
  // June 1 to 30 so far is held against May 1 to 30, and all of May against all of April.
  const c = campaign('A'), [p, q] = [person(), person()]
  sent(c, p.id, 'one', at(2027, 5, 1, 10)); sent(c, q.id, 'one', at(2027, 5, 31, 10)); sent(c, q.id, 'two', at(2027, 6, 2, 10))
  const get = async (path: string) => (await app.request(`http://localhost:4747/api${path}`, { headers: { host: 'localhost:4747' } }, { door: 'home' })).json() as Promise<any>
  expect(await get(`/workflows/${c.id}/stats?range=month`)).toMatchObject({ email: { totals: { sent: 1 }, previous: { sent: 1 } } })
  expect(await get('/workflows/email-stats?range=last_month')).toMatchObject({ totals: { sent: 2 }, previous: { sent: 0 } })
  for (const range of ['7d', 'month', 'last_month', 'quarter', 'year', '2027-06-01..2027-06-10']) {
    const { before } = periodFrom({ range }, '2027-06-30')!, inside = (d: { from: string; to: string }) => reportAll(d).totals
    expect((await get(`/workflows/email-stats?range=${range}`)).previous).toEqual(inside(before))
    expect(runQuery({ source: 'emails', measures: [{ metric: 'sent' }], compare: true }, { range, type: 'number' }).columns[0].before).toBe(inside(before).sent)
  }
})

it('answers over the web the way the screens ask', async () => {
  const c = campaign('Web'), p = person(); hit(sent(c, p.id, 'one', NOW - DAY), 'reply', NOW - HOUR)
  const call = async (path: string) => { const r = await app.request(`http://localhost:4747/api/workflows${path}`, { headers: { host: 'localhost:4747' } }, { door: 'home' }); return [r.status, await r.json() as any] as const }
  expect((await call(`/${c.id}/stats?from=2027-06-28&to=2027-06-30`))[1].email.totals.replied).toBe(1)
  expect((await call('/email-stats'))[1].totals.replied).toBe(1)
  expect((await call(`/${c.id}/stats?from=yesterday`))[0]).toBe(400)
  expect((await call(`/${c.id}/stats?range=soon`))[0]).toBe(400)
  expect((await call(`/${c.id}/stats?range=all`))[1].email.totals.replied).toBe(1)
  expect((await call('/nope'))[0]).toBe(404)
})
it('lists what happened, also to people who are gone since', async () => {
  const c = campaign('Web'), [p, q] = [person(), person()]; for (const x of [p, q]) hit(sent(c, x.id, 'one', NOW - DAY), 'reply', NOW - HOUR)
  deleteContacts([q.id])
  const r = await app.request(`http://localhost:4747/api/workflows/${c.id}/activity?type=reply`, { headers: { host: 'localhost:4747' } }, { door: 'home' }), list = await r.json() as any[]
  expect(list).toMatchObject(Array(2).fill({ type: 'reply', step: 'Email 1', variant: null, machine: false }))
  expect(list.map(a => [a.name, a.contactId]).sort()).toEqual([[p.name, p.id], ['Deleted contact', null]].sort())
})
