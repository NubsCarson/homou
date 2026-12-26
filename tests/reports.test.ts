import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { app } from '../server/app.ts'
import { activities, aiRuns, appointments, calls, contacts, conversations, db, messages, notes, opportunities, stages, tasks, workflowRuns, workflows, workflowVersions } from '../server/db/index.ts'
import { removeSampleData } from '../server/db/sample.ts'
import { seed } from '../server/db/seed.ts'
import { onChanged } from '../server/lib/bus.ts'
import { removeSetting, setAccount, setSetting } from '../server/lib/settings.ts'
import { saveAgent } from '../server/ai/agents.ts'
import { listCalendars } from '../server/services/calendars.ts'
import { eraseContacts, createContact, listContacts } from '../server/services/contacts.ts'
import { createDashboard } from '../server/services/dashboards.ts'
import { addKnowledge } from '../server/services/knowledge.ts'
import { createPipeline, listPipelines, savePipeline } from '../server/services/opportunities.ts'
import { overview, todayView } from '../server/services/reports.ts'
import { search } from '../server/services/search.ts'
import { createWorkflow } from '../server/workflows/index.ts'

const HOUR = 3_600_000, DAY = 24 * HOUR
/** A moment in Los Angeles. March 8, 2026 is the day its clocks go forward. */
const la = (text: string) => new Date(`${text}${text >= '2026-03-08T02' ? '-07:00' : '-08:00'}`).getTime()

const eqId = (table: { id: any }, value: string) => eq(table.id, value)
let n = 0
const id = () => `id${++n}`
const person = (v: Partial<typeof contacts.$inferInsert> = {}) => db.insert(contacts).values({ id: id(), firstName: 'P', lastName: String(n), createdAt: la('2025-06-01T12:00'), ...v }).returning().get()
const chat = (contactId: string, v: Partial<typeof conversations.$inferInsert> = {}) => db.insert(conversations).values({ id: id(), contactId, ...v }).returning().get()
const say = (c: { id: string; contactId: string }, direction: 'in' | 'out', at: number, v: Partial<typeof messages.$inferInsert> = {}) => {
  const m = db.insert(messages).values({ id: id(), conversationId: c.id, contactId: c.contactId, channel: 'sms', direction, status: direction === 'in' ? 'received' : 'sent', body: 'hi', createdAt: at, source: direction === 'in' ? 'contact' : 'me', ...v }).returning().get()
  const seen = db.select().from(conversations).all().find(x => x.id === c.id)!
  db.update(conversations).set({ lastMessageAt: at, lastDirection: direction, lastChannel: m.channel, ...(direction === 'in' ? { lastInboundAt: Math.max(at, seen.lastInboundAt ?? 0) } : {}) }).where(eqId(conversations, c.id)).run()
  if (m.source === 'workflow') db.insert(activities).values({ type: `${m.channel}_sent`, title: 'x', contactId: c.contactId, actor: 'workflow', meta: { messageId: m.id }, createdAt: at }).run()
  return m
}
const phoneCall = (c: { id: string; contactId: string }, direction: 'in' | 'out', status: 'completed' | 'missed' | 'voicemail' | 'no_answer', at: number) => {
  const m = say(c, direction, at, { channel: 'call' })
  db.insert(calls).values({ messageId: m.id, contactId: c.contactId, direction, status, startedAt: at }).run()
}
const deal = (v: Partial<typeof opportunities.$inferInsert>) => {
  const p = listPipelines()[0]
  return db.insert(opportunities).values({ id: id(), name: `Deal ${n}`, pipelineId: p.id, stageId: p.stages[0].id, createdAt: la('2025-06-01T12:00'), stageChangedAt: la('2025-06-01T12:00'), ...v }).returning().get()
}

beforeAll(() => { seed(); setAccount({ timezone: 'America/Los_Angeles' }); createPipeline({ name: 'Other' }) })
beforeEach(() => { for (const t of [activities, aiRuns, appointments, calls, messages, notes, opportunities, tasks, workflows, contacts]) db.delete(t).run() })

describe('days follow the account timezone', () => {
  it('splits at local midnight, also when the clocks change', () => {
    // Local midnight on the 8th is 08:00 UTC, and on the 9th it is 07:00 UTC.
    person({ createdAt: Date.UTC(2026, 2, 8, 7, 59) })
    person({ createdAt: Date.UTC(2026, 2, 8, 8, 0) })
    person({ createdAt: Date.UTC(2026, 2, 9, 6, 59) })
    person({ createdAt: Date.UTC(2026, 2, 9, 7, 0) })
    person({ createdAt: Date.UTC(2026, 2, 10, 7, 0) })
    const r = overview({ from: '2026-03-07', to: '2026-03-09' })
    expect(r.contactsByDay).toEqual([{ day: '2026-03-07', count: 1 }, { day: '2026-03-08', count: 2 }, { day: '2026-03-09', count: 1 }])
    expect(r.totals.newContacts).toBe(4)
  })
  it('handles zones that are not a whole hour from UTC', () => {
    setAccount({ timezone: 'Asia/Kathmandu' }) // UTC+5:45
    person({ createdAt: Date.UTC(2026, 4, 1, 18, 14) })
    person({ createdAt: Date.UTC(2026, 4, 1, 18, 15) })
    expect(overview({ from: '2026-05-01', to: '2026-05-02' }).contactsByDay.map(d => d.count)).toEqual([1, 1])
    setAccount({ timezone: 'America/Los_Angeles' })
  })
})

it('leaves out people who are only here because a campaign writes to them', () => {
  person({ createdAt: la('2026-05-01T12:00'), source: 'Website' }); person({ createdAt: la('2026-05-01T12:00'), type: 'cold', source: 'Lead list' })
  const r = overview({ from: '2026-05-01', to: '2026-05-02' })
  expect([r.totals.newContacts, r.contactsByDay[0].count, r.sources.map(s => s.source)]).toEqual([1, 1, ['Website']])
})

describe('deal numbers', () => {
  // Reporting on April 11 to 20. The ten days before are April 1 to 10.
  const range = { from: '2026-04-11', to: '2026-04-20' }
  beforeEach(() => {
    const [p, other] = listPipelines()
    db.update(stages).set({ probability: 20 }).where(eqId(stages, p.stages[0].id)).run()
    db.update(stages).set({ probability: 50 }).where(eqId(stages, p.stages[1].id)).run()
    const referral = person({ source: 'Referral' })
    deal({ status: 'won', valueCents: 100_000, createdAt: la('2026-04-01T10:00'), closedAt: la('2026-04-11T10:00'), contactId: referral.id }) // 10 days
    deal({ status: 'won', valueCents: 50_000, createdAt: la('2026-04-12T09:00'), closedAt: la('2026-04-16T09:00'), source: 'Website' }) // 4 days
    deal({ status: 'lost', valueCents: 70_000, createdAt: la('2026-04-02T10:00'), closedAt: la('2026-04-13T10:00'), lostReason: 'Price' })
    deal({ status: 'lost', valueCents: 1_000, createdAt: la('2026-03-02T10:00'), closedAt: la('2026-04-20T23:59') })
    deal({ status: 'won', valueCents: 30_000, createdAt: la('2026-04-01T10:00'), closedAt: la('2026-04-03T10:00') }) // the period before
    deal({ valueCents: 40_000, createdAt: la('2026-04-15T10:00'), stageId: p.stages[1].id })
    deal({ valueCents: 10_000, createdAt: la('2026-04-05T10:00') })
    deal({ valueCents: 99_000, createdAt: la('2026-04-21T00:00') }) // after the period
    deal({ valueCents: 5_000, createdAt: la('2026-04-14T10:00'), pipelineId: other.id, stageId: other.stages[0].id })
  })

  it('adds up the period and the one before', () => {
    const { totals, previous } = overview({ ...range, pipelineId: listPipelines()[0].id })
    expect(totals).toMatchObject({ newDeals: 2, wonDeals: 2, lostDeals: 2, wonValueCents: 150_000, winRate: 0.5, avgDaysToWin: 7, openValueCents: 50_000, forecastCents: 22_000 })
    // On April 10 these were open: 1000 and 700 and 10 and 100 dollars. Their stage is the first one, at 20%.
    expect(previous).toMatchObject({ newDeals: 4, wonDeals: 1, lostDeals: 0, wonValueCents: 30_000, winRate: 1, avgDaysToWin: 2, openValueCents: 181_000, forecastCents: 36_200 })
  })
  it('counts every pipeline when none is chosen, and says nothing when there is nothing', () => {
    expect(overview(range).totals).toMatchObject({ newDeals: 3, openValueCents: 55_000 })
    expect(overview({ from: '2020-01-01', to: '2020-01-02' }).totals).toEqual({ newContacts: 0, newDeals: 0, wonDeals: 0, lostDeals: 0, wonValueCents: 0, openValueCents: 0, forecastCents: 0, winRate: null, avgDaysToWin: null, replyMinutes: null })
  })
  it('shows won value on the day it closed', () => {
    expect(overview(range).wonByDay.filter(d => d.valueCents)).toEqual([{ day: '2026-04-11', valueCents: 100_000 }, { day: '2026-04-16', valueCents: 50_000 }])
  })
  it('credits wins to the deal source, then the contact source', () => {
    person({ source: 'website', createdAt: la('2026-04-12T10:00') })
    person({ source: 'Website', createdAt: la('2026-04-13T10:00') })
    person({ createdAt: la('2026-04-13T10:00') })
    const sources = overview(range).sources
    expect(sources.map(s => [s.source.toLowerCase(), s.contacts, s.won, s.wonValueCents])).toEqual([['website', 2, 1, 50_000], ['no source', 1, 0, 0], ['referral', 0, 1, 100_000]])
  })
  it('lists why deals were lost', () => {
    expect(overview(range).lostReasons).toEqual([{ reason: 'No reason given', count: 1 }, { reason: 'Price', count: 1 }])
  })
  it('counts each stage a deal has been in once, and only for deals added in the period', () => {
    const [p] = listPipelines(), [a, b, c] = p.stages
    const moved = deal({ createdAt: la('2026-04-18T10:00'), stageId: c.id, valueCents: 2_000 })
    const old = deal({ createdAt: la('2026-01-18T10:00'), stageId: c.id, valueCents: 3_000 })
    const move = (o: string, from: string, to: string, at: string) => db.insert(activities).values({ type: 'stage_changed', title: 'x', opportunityId: o, meta: { from, to }, createdAt: la(at) }).run()
    move(moved.id, a.id, b.id, '2026-04-18T11:00')
    move(moved.id, b.id, a.id, '2026-04-18T12:00')
    move(moved.id, a.id, c.id, '2026-05-02T12:00')
    move(old.id, a.id, c.id, '2026-04-19T12:00')
    const funnel = overview({ ...range, pipelineId: p.id }).funnel
    expect(funnel.map(s => s.name)).toEqual(p.stages.map(s => s.name))
    // Added in the period: the $500 win and the moved one started in stage 1, the $400 one sits in stage 2.
    expect(funnel.slice(0, 3).map(s => [s.reached, s.count, s.valueCents])).toEqual([[2, 2, 109_000], [2, 1, 40_000], [1, 2, 5_000]])
    expect(overview(range).funnel).toHaveLength(listPipelines().flatMap(x => x.stages).length)
  })
})

describe('conversation and activity numbers', () => {
  const range = { from: '2026-04-11', to: '2026-04-20' }
  it('uses the middle reply time and ignores automatic replies', () => {
    const [a, b, c] = [person(), person(), person()].map(p => chat(p.id))
    // Two messages in a row wait from the first one: 30 minutes. The automatic answer in between does not count.
    say(a, 'in', la('2026-04-12T09:00')); say(a, 'out', la('2026-04-12T09:01'), { source: 'workflow' }); say(a, 'in', la('2026-04-12T09:20')); say(a, 'out', la('2026-04-12T09:30')); say(a, 'out', la('2026-04-12T09:40'))
    say(a, 'in', la('2026-04-13T09:00')); say(a, 'out', la('2026-04-13T10:30')) // 90
    say(b, 'in', la('2026-04-10T23:00'), { channel: 'email' }); say(b, 'out', la('2026-04-11T09:00'), { channel: 'email' }) // 600, answered in the period
    say(b, 'out', la('2026-04-12T09:00'), { status: 'failed' }); say(c, 'out', la('2026-04-12T09:00')); say(c, 'in', la('2026-04-12T10:00'))
    expect(overview(range).totals.replyMinutes).toBe(90)
    expect(overview({ from: '2026-04-12', to: '2026-04-13' }).totals.replyMinutes).toBe(60)
    expect(overview(range).previous.replyMinutes).toBeNull()
  })
  it('counts messages and calls per day', () => {
    const c = chat(person().id)
    say(c, 'in', la('2026-04-11T00:00')); say(c, 'out', la('2026-04-11T23:59')); say(c, 'out', la('2026-04-11T12:00'), { channel: 'email' }); say(c, 'in', la('2026-04-12T12:00'), { channel: 'email' })
    say(c, 'out', la('2026-04-12T12:00'), { status: 'failed' }); say(c, 'out', la('2026-04-12T12:00'), { status: 'scheduled' }); say(c, 'out', la('2026-04-12T12:00'), { channel: 'comment' })
    phoneCall(c, 'in', 'completed', la('2026-04-12T08:00')); phoneCall(c, 'out', 'completed', la('2026-04-12T08:00')); phoneCall(c, 'in', 'voicemail', la('2026-04-12T08:00')); phoneCall(c, 'in', 'no_answer', la('2026-04-12T08:00')); phoneCall(c, 'out', 'no_answer', la('2026-04-12T08:00'))
    const r = overview(range)
    expect(r.messagesByDay.slice(0, 3)).toEqual([{ day: '2026-04-11', smsIn: 1, smsOut: 1, emailIn: 0, emailOut: 1 }, { day: '2026-04-12', smsIn: 0, smsOut: 0, emailIn: 1, emailOut: 0 }, { day: '2026-04-13', smsIn: 0, smsOut: 0, emailIn: 0, emailOut: 0 }])
    expect(r.callsByDay[1]).toEqual({ day: '2026-04-12', answered: 2, missed: 2 })
  })
  it('counts appointments, tasks and automations', () => {
    const c = person(), calendarId = listCalendars()[0].id
    for (const status of ['showed', 'showed', 'no_show', 'cancelled', 'confirmed', 'invalid'] as const) db.insert(appointments).values({ calendarId, title: 'x', startAt: la('2026-04-15T10:00'), endAt: la('2026-04-15T11:00'), status }).run()
    db.insert(appointments).values({ calendarId, title: 'x', startAt: la('2026-04-21T00:00'), endAt: la('2026-04-21T01:00'), status: 'showed' }).run()
    db.insert(tasks).values([{ title: 'a', completedAt: la('2026-04-15T10:00') }, { title: 'b', completedAt: la('2026-04-25T10:00') }, { title: 'late', dueAt: Date.now() - HOUR }, { title: 'later', dueAt: Date.now() + HOUR }, { title: 'whenever' }]).run()
    const w = db.insert(workflows).values({ name: 'W', draft: { triggers: [], steps: [] }, settings: { allowReentry: true, stopOnResponse: false } }).returning().get()
    const v = db.insert(workflowVersions).values({ workflowId: w.id, version: 1, graph: w.draft, settings: w.settings }).returning().get()
    db.insert(workflowRuns).values([{ workflowId: w.id, versionId: v.id, createdAt: la('2026-04-15T10:00') }, { workflowId: w.id, versionId: v.id, createdAt: la('2026-04-15T10:00'), test: true }]).run()
    db.insert(aiRuns).values([{ kind: 'reply', costUsd: 0.25, createdAt: la('2026-04-15T10:00') }, { kind: 'agent', costUsd: 0.5, createdAt: la('2026-04-16T10:00') }, { kind: 'agent', costUsd: 9, createdAt: la('2026-04-26T10:00') }]).run()
    const line = (actor: 'me' | 'workflow' | 'agent', type: string) => db.insert(activities).values({ type, title: 'x', contactId: c.id, actor, createdAt: la('2026-04-15T10:00') }).run()
    line('me', 'sms_sent'); line('workflow', 'sms_sent'); line('agent', 'email_sent'); line('workflow', 'note_created')
    const r = overview(range)
    expect(r.appointments).toEqual({ booked: 5, showed: 2, noShow: 1, cancelled: 1 })
    expect(r.tasks).toEqual({ done: 1, overdue: 1 })
    expect(r.automations).toEqual({ workflowRuns: 1, aiRuns: 2, aiCostUsd: 0.75, messagesSent: 2 })
  })
})

describe('home', () => {
  const now = la('2026-04-15T13:00')
  const names = (v: ReturnType<typeof todayView>) => v.waiting.map(w => w.contact.lastName)
  it('lists people who need an answer, longest wait first', () => {
    const who = (lastName: string, v: Partial<typeof contacts.$inferInsert> = {}, c: Partial<typeof conversations.$inferInsert> = {}) => chat(person({ lastName, ...v }).id, c)
    const short = who('Short'); say(short, 'in', now - HOUR)
    const long = who('Long'); say(long, 'out', now - 9 * HOUR); say(long, 'in', now - 5 * HOUR); say(long, 'in', now - 2 * HOUR)
    const auto = who('Auto'); say(auto, 'in', now - 3 * HOUR); say(auto, 'out', now - 2 * HOUR, { source: 'workflow' })
    const failed = who('Failed'); say(failed, 'in', now - 4 * HOUR); say(failed, 'out', now - 3 * HOUR, { status: 'failed' })
    const answered = who('Answered'); say(answered, 'in', now - 5 * HOUR); say(answered, 'out', now - 2 * HOUR); say(answered, 'out', now - HOUR, { channel: 'comment' })
    const talked = who('Talked'); say(talked, 'in', now - 5 * HOUR); phoneCall(talked, 'in', 'completed', now - 2 * HOUR)
    const missed = who('Missed'); phoneCall(missed, 'in', 'missed', now - 6 * HOUR); phoneCall(missed, 'out', 'no_answer', now - 5 * HOUR)
    say(who('Closed', {}, { status: 'closed' }), 'in', now - HOUR); say(who('Snoozed', {}, { snoozedUntil: now + HOUR }), 'in', now - HOUR); say(who('Stop', { dnd: { sms: true } }), 'in', now - HOUR)
    say(who('OldRead'), 'in', now - 15 * DAY); say(who('OldUnread', {}, { unread: 1 }), 'in', now - 15 * DAY)
    const nudged = who('Nudged'); say(nudged, 'in', now - 20 * DAY); say(nudged, 'in', now - DAY)
    const view = todayView(now)
    expect(names(view)).toEqual(['Nudged', 'OldUnread', 'Missed', 'Long', 'Failed', 'Auto', 'Short'])
    expect(view.waiting.find(w => w.contact.lastName === 'Long')!.waitingSince).toBe(now - 5 * HOUR)
  })
  it('shows what is on today and what is due', () => {
    const calendarId = listCalendars()[0].id
    const book = (title: string, startAt: number, status: 'confirmed' | 'cancelled' | 'showed' = 'confirmed') => db.insert(appointments).values({ calendarId, title, startAt, endAt: startAt + HOUR, status }).run()
    book('yesterday', la('2026-04-14T22:00')); book('late', la('2026-04-15T23:30')); book('early', la('2026-04-15T00:00'), 'showed'); book('off', la('2026-04-15T15:00'), 'cancelled'); book('tomorrow', la('2026-04-16T00:00'))
    db.insert(tasks).values([{ title: 'tonight', dueAt: la('2026-04-15T23:59') }, { title: 'overdue', dueAt: la('2026-04-01T09:00') }, { title: 'tomorrow', dueAt: la('2026-04-16T00:00') }, { title: 'done', dueAt: la('2026-04-15T09:00'), completedAt: now }, { title: 'someday' }]).run()
    const view = todayView(now)
    expect(view.appointments.map(a => a.title)).toEqual(['early', 'late'])
    expect(view.tasks.map(t => t.title)).toEqual(['overdue', 'tonight'])
    // On a trip the computer says when today is: 1 PM in Los Angeles is already the 16th in Tokyo.
    expect(todayView(now, 'Asia/Tokyo').appointments.map(a => a.title)).toEqual(['late', 'tomorrow'])
  })
  it('finds deals that sit still and adds up the numbers', () => {
    deal({ name: 'small', valueCents: 100, stageChangedAt: now - 20 * DAY, createdAt: now - 20 * DAY })
    deal({ name: 'big', valueCents: 900, stageChangedAt: now - 7 * DAY, createdAt: now - 20 * DAY })
    deal({ name: 'fresh', valueCents: 5_000, stageChangedAt: now - 7 * DAY + 1, createdAt: now - 20 * DAY })
    deal({ name: 'won', valueCents: 700, status: 'won', closedAt: now - 30 * DAY, stageChangedAt: 1 })
    deal({ name: 'won long ago', valueCents: 700, status: 'won', closedAt: now - 31 * DAY, stageChangedAt: 1 })
    person({ createdAt: now - 7 * DAY }); person({ createdAt: now - 8 * DAY })
    const view = todayView(now)
    expect(view.stalled.map(o => [o.name, o.daysInStage])).toEqual([['big', 7], ['small', 20]])
    const [p] = listPipelines(), patience = (staleDays: number | null) => savePipeline(p.id, { stages: p.stages.map(s => ({ ...s, staleDays })) })
    patience(10)
    expect(todayView(now).stalled.map(o => o.name)).toEqual(['small'])
    patience(null)
    expect(todayView(now).stalled).toEqual([])
    patience(7)
    expect(view.counts).toEqual({ newContacts7d: 1, openDeals: 3, openValueCents: 6_000, wonDeals30d: 1, wonValueCents30d: 700 })
  })
  it('keeps the checklist until it is dismissed', () => {
    expect(todayView().setup.find(s => s.key === 'contacts')!.done).toBe(false)
    person()
    expect(todayView().setup.find(s => s.key === 'contacts')!.done).toBe(true)
    setSetting('pref_setup_dismissed', true)
    expect(todayView().setup).toEqual([])
    removeSetting('pref_setup_dismissed')
  })
})

describe('search', () => {
  it('finds each kind of record and treats what you type as plain text', () => {
    const maya = person({ firstName: 'Maya', lastName: 'Chen', email: 'maya@north.example', phone: '+14155550120', lastActivityAt: 5 })
    person({ firstName: 'Amaya', lastName: 'Lopez', lastActivityAt: 9 })
    const c = chat(maya.id); say(c, 'in', Date.now(), { body: 'Does it cover 100% of the rollout?' })
    deal({ name: 'Rollout', contactId: maya.id })
    db.insert(tasks).values({ title: 'Plan the rollout' }).run()
    db.insert(notes).values({ contactId: maya.id, body: 'Wants the rollout in May' }).run()
    expect(search('maya').filter(h => h.type === 'contact').map(h => h.title)).toEqual(['Maya Chen', 'Amaya Lopez'])
    expect(search('chen maya')[0]).toMatchObject({ type: 'contact', id: maya.id, link: `/contacts/${maya.id}` })
    expect(search('(415) 555-01')[0]).toMatchObject({ id: maya.id })
    expect(new Set(search('rollout').map(h => h.type))).toEqual(new Set(['opportunity', 'task', 'message', 'note']))
    expect(search('100%').map(h => h.type)).toEqual(['message'])
    expect(search('1%0')).toEqual([])
    expect(search("o'x")).toEqual([])
    expect(search('m')).toEqual([])
  })
  it('finds what you built, each with its own link', () => {
    const of = (q: string, type: string) => search(q).filter(h => h.type === type).map(h => [h.title, h.link])
    const a = saveAgent(null, { name: 'Zebra helper' }), d = createDashboard({ name: 'Zebra numbers' }), w = createWorkflow({ name: 'Zebra follow-up' }), k = addKnowledge({ kind: 'note', title: 'Zebra prices', body: 'A lot' }), cal = listCalendars()[0]
    expect([of('zebra', 'agent'), of('zebra', 'dashboard'), of('zebra', 'workflow')]).toEqual([[['Zebra helper', `/agents/${a.id}`]], [['Zebra numbers', `/reports/${d.id}`]], [['Zebra follow-up', `/workflows/${w.id}`]]])
    expect(of('zebra', 'knowledge')).toEqual([['Zebra prices', expect.stringContaining(k.id)]])
    expect(of(`${cal.name} booking link`, 'booking')).toEqual([[cal.name, expect.stringContaining(cal.id)]])
  })
})

describe('routes', () => {
  const get = (path: string) => app.request(`http://localhost:4747/api${path}`, { headers: { host: 'localhost:4747' } }, { door: 'home' })
  it('answers, and explains bad dates', async () => {
    expect((await get('/reports/today')).status).toBe(200)
    expect((await get('/reports/overview?from=2026-04-01&to=2026-04-30')).status).toBe(200)
    for (const bad of ['', '?from=2026-04-01', '?from=yesterday&to=2026-04-01', '?from=2026-04-02&to=2026-04-01', '?from=2001-04-02&to=2026-04-01']) expect((await get(`/reports/overview${bad}`)).status).toBe(400)
  })
  it('refreshes Home and Reports after any change', async () => {
    const seen: string[] = []
    const off = onChanged(topics => seen.push(...topics))
    setSetting('anything', 1)
    await new Promise(r => setTimeout(r, 60))
    off()
    expect(seen).toEqual(expect.arrayContaining(['settings', 'dashboard', 'reports']))
  })
})

describe('sample data', () => {
  it('loads completely or not at all', async () => {
    const own = createContact({ firstName: 'Real', lastName: 'Person', email: 'elena@casaverderealty.example.com' })
    const total = () => listContacts().total, before = total()
    const load = () => app.request('http://localhost:4747/api/account/sample', { method: 'POST', headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: '{}' }, { door: 'home' })
    expect((await load()).status).toBe(409)
    expect(total()).toBe(before)
    eraseContacts([own.id])
    expect((await load()).status).toBe(200)
    expect(total()).toBe(before - 1 + 15)
    removeSampleData()
  })
})
