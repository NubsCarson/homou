import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SENDING, POSITIVE, type AutomationStats, type Interest, type Outcomes, type PersonStatus } from '../shared/campaigns.ts'
import type { WorkflowGraph, WorkflowStep } from '../shared/types.ts'
import { app } from '../server/app.ts'
import { appointments, calls, db, emailSends, messages, opportunities, sqlite, tasks, workflowLogs, workflowPeople, workflowRuns, workflows, workflowVersions } from '../server/db/index.ts'
import { addSampleData, removeSampleData } from '../server/db/sample.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled } from '../server/lib/bus.ts'
import { removeSetting, setAccount, setSetting } from '../server/lib/settings.ts'
import { automationStats } from '../server/services/automation-stats.ts'
import { listCalendars } from '../server/services/calendars.ts'
import { ensureConversation } from '../server/services/conversations.ts'
import { noteEvent } from '../server/services/email-log.ts'
import { cameFrom, reportAll, reportOne } from '../server/services/email-report.ts'
import { runQuery } from '../server/services/metrics.ts'
import { listPipelines } from '../server/services/opportunities.ts'
import { deleteWorkflow, listSummaries } from '../server/workflows/store.ts'
import { deleteContacts } from '../server/services/trash.ts'
import { at, clean, DAY, dice, HOUR, MIN, person, ZONE } from './campaign-world.ts'

const NOW = at(2027, 6, 30, 12)
beforeAll(() => { seed() })
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); setAccount({ timezone: ZONE }); clean(); for (const t of [appointments, tasks]) db.delete(t).run(); removeSetting('stats_since') })
afterEach(async () => { await eventsSettled(); vi.useRealTimers() })

let n = 0
const id = () => `x${++n}`
const step = (stepId: string, type: string, config: Record<string, unknown> = {}, more: Partial<WorkflowStep> = {}): WorkflowStep => ({ id: stepId, type, config, ...more })
/** One of everything, with a path in it. */
const GRAPH: WorkflowGraph = { triggers: [], steps: [
  step('mail_1', 'send_email', { subject: 'Hi', html: '<p>x</p>', thread: 'new' }), step('wait_1', 'wait', { mode: 'duration', duration: { amount: 1, unit: 'days' } }),
  step('if_1', 'if_else', {}, { name: 'Did they open it?', branches: [{ id: 'yes', name: 'Yes', filters: { match: 'all', conditions: [{ field: 'contact.email', op: 'is_not_empty' }] }, steps: [step('call_1', 'create_task', { title: 'Call {{contact.first_name}}', type: 'call' })] }, { id: 'none', name: 'No', steps: [step('text_1', 'send_sms', { body: 'Hello' })] }] }),
  step('text_2', 'send_sms', { body: 'Still there?' }, { name: 'Last text' }), step('todo_1', 'create_task', { title: 'Look them up', type: 'todo' }), step('tag_1', 'add_tag', { tagIds: [] }), step('mail_2', 'send_email', { html: '<p>y</p>', thread: 'reply' }), step('end_1', 'end'),
] }
type W = { id: string; practice: boolean; list: boolean }
function flow(name: string, { list = false, practice = false, graph = GRAPH }: { list?: boolean; practice?: boolean; graph?: WorkflowGraph } = {}): W {
  const settings = { allowReentry: true, stopOnResponse: false, ...(list && { sending: { ...DEFAULT_SENDING, timezone: ZONE } }) }, w = db.insert(workflows).values({ name, draft: graph, settings, practice, status: 'published' }).returning().get()
  const v = db.insert(workflowVersions).values({ workflowId: w.id, version: 1, graph, settings }).returning().get()
  db.update(workflows).set({ versionId: v.id }).where(eq(workflows.id, w.id)).run()
  return { id: w.id, practice, list }
}
const versionOf = (w: W) => db.select().from(workflows).where(eq(workflows.id, w.id)).get()!.versionId!
const run = (w: W, contactId: string, ms: number, more: Partial<typeof workflowRuns.$inferInsert> = {}) => db.insert(workflowRuns).values({ workflowId: w.id, versionId: versionOf(w), contactId, status: 'completed', createdAt: ms, ...more }).returning().get()
const enter = (w: W, contactId: string, ms: number | null, more: Partial<typeof workflowPeople.$inferInsert> = {}, how: Partial<typeof workflowRuns.$inferInsert> = {}) => db.insert(workflowPeople).values({ workflowId: w.id, contactId, startedAt: ms, runId: ms == null ? null : run(w, contactId, ms, how).id, ...more }).returning().get()
const said = (contactId: string, ms: number, more: Partial<typeof messages.$inferInsert> = {}) => db.insert(messages).values({ id: id(), conversationId: ensureConversation(contactId).id, contactId, channel: 'sms', direction: 'out', status: 'delivered', source: 'workflow', body: 'x', createdAt: ms, ...more }).returning().get()
const text = (w: W, contactId: string, stepId: string | null, ms: number, more: Partial<typeof messages.$inferInsert> = {}) => said(contactId, ms, { workflowId: w.id, stepId, simulated: w.practice, ...more })
const hears = (contactId: string, ms: number, body = 'Sure', simulated = false) => said(contactId, ms, { direction: 'in', status: 'received', source: 'contact', body, simulated })
function mail(w: W, contactId: string, stepId: string, ms: number, more: Partial<typeof emailSends.$inferInsert> = {}) { const m = said(contactId, ms, { channel: 'email', status: 'sent', subject: 'Hi', workflowId: w.id, stepId }); db.insert(emailSends).values({ messageId: m.id, token: m.id, contactId, workflowId: w.id, stepId, variantId: 'a', mailboxId: 'a', sentAt: ms, practice: w.practice, ...more }).run(); return m.id }
function call(contactId: string, ms: number, status: typeof calls.$inferInsert.status = 'completed', more: { direction?: 'in' | 'out'; simulated?: boolean } = {}) { const { direction = 'out', simulated = false } = more, m = said(contactId, ms, { channel: 'call', direction, status: 'sent', source: 'me', simulated }); return db.insert(calls).values({ messageId: m.id, contactId, direction, status, startedAt: ms, durationSec: 60 }).returning().get() }
const task = (w: W | null, contactId: string, stepId: string | null, ms: number, more: Partial<typeof tasks.$inferInsert> = {}) => db.insert(tasks).values({ title: 'Call them', type: 'call', contactId, source: 'workflow', workflowId: w?.id, stepId, createdAt: ms, ...more }).returning().get()
const deal = (contactId: string, ms: number, cents = 100_00, wonAt?: number) => { const p = listPipelines()[0]; return db.insert(opportunities).values({ name: 'Deal', contactId, pipelineId: p.id, stageId: p.stages[0].id, valueCents: cents, createdAt: ms, ...(wonAt && { status: 'won' as const, closedAt: wonAt }) }).returning().get().id }
const visit = (contactId: string, ms: number, status: 'confirmed' | 'cancelled' = 'confirmed') => db.insert(appointments).values({ calendarId: listCalendars()[0].id, contactId, title: 'x', startAt: ms + DAY, endAt: ms + DAY + HOUR, status, createdAt: ms }).returning().get().id
const did = (w: W, runId: string, stepId: string, type: string, status: 'done' | 'skipped' | 'failed' | 'waiting', ms: number, path?: string) => db.insert(workflowLogs).values({ runId, workflowId: w.id, stepId, type, name: type, status, createdAt: ms, output: path && { path } }).run()
const outcomes = (o: Outcomes) => [o.opportunities, o.opportunityCents, o.meetings, o.won, o.wonCents]
const line = <T extends { stepId: string }>(rows: T[], stepId: string) => rows.find(r => r.stepId === stepId)!

describe('people on top', () => {
  it('counts who started, who answered and who is interested on the day it happened, and who is where right now', () => {
    const w = flow('A'), d = at(2027, 6, 1, 10), [a, b, c, e, f, g] = Array.from({ length: 6 }, () => person())
    enter(w, a.id, d, { firstAnswerAt: d + 9 * DAY, lastAnswerAt: d + 20 * DAY, interest: 'meeting', interestAt: d + 20 * DAY }, { status: 'removed', outcome: 'replied' })
    enter(w, b.id, d + 8 * DAY, {}, { status: 'waiting', stepId: 'wait_1' })
    enter(w, c.id, d + 9 * DAY, {}, { status: 'waiting', stepId: 'mail_1', turnAt: d + 10 * DAY })
    enter(w, e.id, null); enter(w, f.id, d, { interest: 'later', interestAt: d }, { status: 'failed', stepId: 'text_1' }); enter(w, g.id, d, { pausedAt: d + DAY }, { status: 'waiting', stepId: 'wait_1' })
    run(w, e.id, d, { test: true })
    const s = automationStats(w.id)
    expect(s).toMatchObject({ practice: false, since: null, previous: null, now: { waiting: 2, going: 2, over: 2, failed: 1 }, people: { people: 5, reached: 4, answered: 1, interested: 1 } })
    const week = automationStats(w.id, { from: '2027-06-08', to: '2027-06-14' })
    expect(week).toMatchObject({ now: s.now, people: { people: 2, reached: 1, answered: 1, interested: 0 }, previous: { people: 3, reached: 3, answered: 0, interested: 0 } })
    expect(automationStats(w.id, { from: '2027-06-21', to: '2027-06-21' }).people).toMatchObject({ people: 0, answered: 0, interested: 1 })
    // Only one end given: up to today, or from the very start.
    expect(automationStats(w.id, { from: '2027-06-08' }).people.people).toBe(2)
    expect(automationStats(w.id, { to: '2027-06-08' }).people.people).toBe(3)
    // The same rows as the filter under People, and the same share as in the list.
    expect(s.people.answered / s.people.reached).toBe(listSummaries().find(x => x.id === w.id)!.answered)
    deleteContacts([a.id])
    expect(automationStats(w.id).people).toMatchObject({ people: 4, answered: 0 })
  })
  it('says since when steps are counted, only for an automation that is older', () => {
    const old = flow('Old'), fresh = flow('Fresh'), p = person(), since = at(2027, 6, 10)
    setSetting('stats_since', since)
    enter(old, p.id, since - DAY); enter(fresh, p.id, since + DAY); run(fresh, p.id, since - DAY, { test: true })
    expect([automationStats(old.id).since, automationStats(fresh.id).since]).toEqual([since, null])
  })
  it('never mixes practice with the real thing', () => {
    const real = flow('Real', { list: true }), play = flow('Play', { list: true, practice: true }), p = person(), d = at(2027, 6, 1, 10)
    enter(real, p.id, d); enter(play, p.id, d)
    text(real, p.id, 'text_1', d); text(real, p.id, 'text_1', d + 1, { simulated: true }); text(play, p.id, 'text_1', d + 2)
    hears(p.id, d + HOUR, 'Yes', true); visit(p.id, d + 2 * HOUR)
    expect(automationStats(real.id)).toMatchObject({ practice: false, texts: [{ sent: 1, answered: 0, meetings: 1 }, { sent: 0 }], people: { meetings: 1 } })
    expect(automationStats(play.id)).toMatchObject({ practice: true, texts: [{ sent: 1, answered: 1, meetings: 1 }, { sent: 0 }], people: { meetings: 1 } })
  })
})

describe('texts, calls and tasks', () => {
  it('gives an answer to the last text they got, by anyone, for 30 days', () => {
    const w = flow('A'), other = flow('B'), d = at(2027, 5, 3, 10), [a, b, c, e, f] = Array.from({ length: 5 }, () => person())
    text(w, a.id, 'text_1', d); text(w, a.id, 'text_2', d + DAY); hears(a.id, d + 2 * DAY); hears(a.id, d + 3 * DAY)
    text(w, b.id, 'text_1', d); said(b.id, d + HOUR, { source: 'me' }); hears(b.id, d + 2 * HOUR) // You wrote last.
    text(w, c.id, 'text_1', d); hears(c.id, d + 31 * DAY) // Too late.
    text(w, e.id, 'text_1', d, { status: 'sent' }); hears(e.id, d + DAY, ' stop. ')
    text(w, f.id, 'text_1', d); text(w, f.id, 'text_2', d + DAY, { status: 'failed' }); text(other, f.id, 'text_1', d - DAY); hears(f.id, d + 2 * DAY, 'Yes please'); hears(f.id, d + 3 * DAY, 'STOP')
    const s = automationStats(w.id)
    expect(s.texts).toEqual([
      { stepId: 'text_1', name: 'Text 1', sent: 5, people: 5, delivered: 4, failed: 0, answered: 1, stopped: 2, meetings: 0, won: 0, wonCents: 0 },
      { stepId: 'text_2', name: 'Last text', sent: 1, people: 1, delivered: 1, failed: 1, answered: 1, stopped: 0, meetings: 0, won: 0, wonCents: 0 },
    ])
    expect(automationStats(w.id, { from: '2027-05-05', to: '2027-05-05' }).texts.map(t => [t.sent, t.answered, t.stopped])).toEqual([[0, 1, 0], [0, 1, 0]])
  })
  it('counts calls from the moment the task is there until an hour after it is ticked off', () => {
    const w = flow('A'), d = at(2027, 6, 1, 10), [a, b, c, e, f] = Array.from({ length: 5 }, () => person())
    task(w, a.id, 'call_1', d, { completedAt: d + 2 * HOUR }); call(a.id, d + HOUR, 'no_answer'); call(a.id, d + 2 * HOUR + 59 * MIN)
    task(w, b.id, 'call_1', d, { completedAt: d + 2 * HOUR }); call(b.id, d + 3 * HOUR + MIN); call(b.id, d - MIN)
    task(w, c.id, 'call_1', d, { dueAt: d + DAY }); call(c.id, d + 9 * DAY, 'busy'); call(c.id, d + HOUR, 'completed', { direction: 'in' })
    task(w, e.id, 'call_1', d, { dueAt: NOW + DAY }); task(w, f.id, 'todo_1', d, { type: 'todo', dueAt: d }); call(f.id, d + HOUR); task(null, f.id, null, d)
    task(w, e.id, 'gone_1', d, { completedAt: d + DAY }); did(w, run(w, e.id, d).id, 'gone_1', 'create_task', 'done', d)
    const s = automationStats(w.id)
    expect(s.calls).toEqual([
      { stepId: 'call_1', name: 'Call [first name]', tasks: 4, done: 2, open: 2, late: 1, called: 2, reached: 1, meetings: 0, won: 0, wonCents: 0 },
      { stepId: 'gone_1', name: 'create_task', removed: true, tasks: 1, done: 1, open: 0, late: 0, called: 0, reached: 0, meetings: 0, won: 0, wonCents: 0 },
    ])
    expect(s.tasks).toEqual([{ stepId: 'todo_1', name: 'Look them up', added: 1, done: 0, open: 1, late: 1 }])
    // What is open is about now. The rest goes by the day.
    expect(automationStats(w.id, { from: '2027-06-10', to: '2027-06-10' }).calls[0]).toMatchObject({ tasks: 0, done: 0, open: 2, late: 1, called: 1, reached: 0 })
  })
  it('counts everything else in runs, with the path they took, and keeps what was deleted', () => {
    const w = flow('A'), d = at(2027, 6, 1, 10), [a, b, c] = [person(), person(), person()], runs = [a, b, c].map(p => run(w, p.id, d)), test = run(w, a.id, d, { test: true })
    did(w, runs[0].id, 'if_1', 'if_else', 'done', d, 'yes'); did(w, runs[0].id, 'if_1', 'if_else', 'done', d + DAY, 'yes'); did(w, runs[1].id, 'if_1', 'if_else', 'done', d, 'none'); did(w, runs[2].id, 'if_1', 'if_else', 'done', d, 'old'); did(w, test.id, 'if_1', 'if_else', 'done', d, 'yes')
    did(w, runs[0].id, 'tag_1', 'add_tag', 'done', d); did(w, runs[1].id, 'tag_1', 'add_tag', 'skipped', d); did(w, runs[2].id, 'tag_1', 'add_tag', 'failed', d); did(w, runs[0].id, 'wait_1', 'wait', 'done', d); did(w, runs[0].id, 'note_9', 'add_note', 'done', d + DAY)
    run(w, a.id, d, { status: 'waiting', stepId: 'tag_1' }); run(w, a.id, d, { status: 'waiting', stepId: 'tag_1', test: true })
    expect(automationStats(w.id).other).toEqual([
      { stepId: 'if_1', name: 'Did they open it?', type: 'if_else', done: 3, skipped: 0, failed: 0, here: 0, paths: [{ id: 'yes', name: 'Yes', runs: 1 }, { id: 'none', name: 'No', runs: 1 }, { id: 'old', name: 'A deleted path', runs: 1 }] },
      { stepId: 'tag_1', name: 'Add tag', type: 'add_tag', done: 1, skipped: 1, failed: 1, here: 1, paths: [] },
      { stepId: 'note_9', name: 'add_note', type: 'add_note', removed: true, done: 1, skipped: 0, failed: 0, here: 0, paths: [] },
    ])
    expect(automationStats(w.id, { from: '2027-06-02', to: '2027-06-02' }).other.map(o => [o.stepId, o.done, o.here])).toEqual([['if_1', 1, 0], ['tag_1', 0, 1], ['note_9', 1, 0]])
  })
  it('keeps texts from before steps were counted, so the rows still add up', () => {
    const w = flow('A'), p = person(), d = at(2027, 6, 1, 10)
    text(w, p.id, null, d); hears(p.id, d + HOUR); visit(p.id, d + 2 * HOUR); text(w, p.id, 'text_1', d + DAY)
    const s = automationStats(w.id)
    expect(s.texts.map(t => [t.stepId, t.name, !!t.removed, t.sent, t.answered, t.meetings])).toEqual([['text_1', 'Text 1', false, 1, 0, 0], ['text_2', 'Last text', false, 0, 0, 0], ['', 'Earlier texts', true, 1, 1, 1]])
    expect(s.people.meetings).toBe(1)
  })
  it('says how many emails did not go out, and why most of them', () => {
    const w = flow('A'), d = at(2027, 6, 1, 10), one = () => run(w, person().id, d).id
    const skipped = (detail: string, more: Partial<typeof workflowLogs.$inferInsert> = {}, runId = one()) => db.insert(workflowLogs).values({ runId, workflowId: w.id, stepId: 'mail_1', type: 'send_email', name: 'Send email', status: 'skipped', detail, createdAt: d, ...more }).run()
    expect(automationStats(w.id).unsent).toBe(null)
    // It had gone out before, somebody only tried the automation, and a text is no email.
    skipped('Skipped: they already got this email', { output: { subject: 'Hi' } }); skipped('Skipped: Ann has no email', {}, run(w, person().id, d, { test: true }).id); skipped('Skipped: Ann has no phone number', { type: 'send_sms', stepId: 'text_1' })
    expect(automationStats(w.id).unsent).toBe(null)
    for (let i = 0; i < 2; i++) skipped('Skipped: nothing takes email at example.com')
    expect(automationStats(w.id).unsent).toEqual({ emails: 2, why: 'nothing takes email at example.com', same: true })
    skipped('Skipped: Ben asked not to get emails')
    expect(automationStats(w.id).unsent).toEqual({ emails: 3, why: 'nothing takes email at example.com', same: false })
    expect(automationStats(w.id, { from: '2027-06-02', to: '2027-06-03' }).unsent).toBe(null)
  })
  it('shows no section for a kind of step it never had', () => {
    const w = flow('Emails', { list: true, graph: { triggers: [], steps: [GRAPH.steps[0], GRAPH.steps[1], step('mail_9', 'send_email', { html: 'x', thread: 'reply' }), step('end_1', 'end')] } }), empty = flow('Texts', { graph: { triggers: [], steps: [step('t', 'send_sms', { body: 'x' })] } })
    expect(automationStats(w.id)).toMatchObject({ texts: [], calls: [], tasks: [], other: [], email: { steps: [{ name: 'Email 1' }, { name: 'Email 2' }] } })
    expect(automationStats(empty.id)).toMatchObject({ email: null, texts: [{ sent: 0 }], calls: [], tasks: [], other: [] })
    expect(() => automationStats('nope')).toThrow()
  })
})

describe('what it brought in', () => {
  const d = at(2027, 3, 1, 10)
  it('goes to the last email, text or answered call before it, for 90 days', () => {
    const w = flow('A', { list: true }), [a, b, c, e, f] = Array.from({ length: 5 }, () => person())
    mail(w, a.id, 'mail_1', d); deal(a.id, d + HOUR, 1_00, d + 50 * DAY); text(w, a.id, 'text_1', d + DAY); visit(a.id, d + 2 * DAY); text(w, a.id, 'text_2', d + 3 * DAY, { status: 'failed' }); visit(a.id, d + 4 * DAY)
    task(w, a.id, 'call_1', d + 5 * DAY); call(a.id, d + 6 * DAY, 'no_answer'); deal(a.id, d + 7 * DAY, 2_00); call(a.id, d + 8 * DAY); deal(a.id, d + 9 * DAY, 4_00, d + 10 * DAY)
    mail(w, b.id, 'mail_1', d); mail(w, b.id, 'mail_2', d + 80 * DAY); deal(b.id, d + 91 * DAY, 8_00) // 91 days after the first.
    text(w, c.id, 'text_1', d); visit(c.id, d + HOUR, 'cancelled'); deal(e.id, d, 16_00) // Nobody wrote to them.
    call(f.id, d + HOUR); deal(f.id, d + 2 * HOUR, 32_00) // A call without a task of an automation.
    const s = automationStats(w.id)
    expect(outcomes(s.people)).toEqual([1, 7_00, 1, 1, 5_00])
    expect([s.email!.totals.opportunities, s.email!.totals.opportunityCents, s.email!.totals.won, s.email!.totals.wonCents, s.email!.totals.meetings]).toEqual([1, 1_00, 1, 1_00, 0])
    expect([line(s.texts, 'text_1').meetings, line(s.texts, 'text_2').meetings]).toEqual([1, 0])
    expect(line(s.calls, 'call_1')).toMatchObject({ won: 1, wonCents: 4_00, meetings: 0 })
  })
  it('gives a call to the newest task that was open then, or ticked off up to an hour before', () => {
    const one = flow('One'), two = flow('Two'), [a, b, c] = [person(), person(), person()]
    task(one, a.id, 'call_1', d); task(two, a.id, 'call_1', d + HOUR); call(a.id, d + 2 * HOUR); deal(a.id, d + 3 * HOUR, 1_00)
    task(one, b.id, 'call_1', d, { completedAt: d + HOUR }); call(b.id, d + HOUR + 59 * MIN); deal(b.id, d + 3 * HOUR, 2_00)
    task(one, c.id, 'call_1', d, { completedAt: d + HOUR }); call(c.id, d + 2 * HOUR + MIN); deal(c.id, d + 3 * HOUR, 4_00)
    expect([one, two].map(w => automationStats(w.id).people.opportunityCents)).toEqual([2_00, 1_00])
  })
  it('never lets a reminder take a win from the outreach, and counts no deal for two campaigns', () => {
    const one = flow('One', { list: true }), two = flow('Two', { list: true }), reminder = flow('Reminder'), other = flow('Other'), p = person()
    mail(one, p.id, 'mail_1', d); mail(two, p.id, 'mail_1', d + DAY); text(other, p.id, 'text_1', d + 2 * DAY); text(reminder, p.id, 'text_1', d + 3 * DAY)
    const won = deal(p.id, d + 4 * DAY, 10_00, d + 5 * DAY), meeting = visit(p.id, d + 2 * DAY + HOUR)
    expect([one, two, other, reminder].map(w => outcomes(automationStats(w.id).people))).toEqual([[0, 0, 0, 0, 0], [1, 10_00, 1, 1, 10_00], [0, 0, 1, 0, 0], [1, 10_00, 0, 1, 10_00]])
    expect([cameFrom(won)?.name, cameFrom(meeting)?.name]).toEqual(['Two', 'Two'])
    // Together it is one deal of 10 dollars, not two.
    const ask = (q: object) => runQuery({ source: 'automation_results', measures: [{ metric: 'opportunities' }, { metric: 'opportunity_value' }, { metric: 'meetings' }, { metric: 'won' }, { metric: 'won_value' }], ...q }, { range: 'all', type: 'table' })
    expect(ask({}).columns.map(c => c.total)).toEqual([1, 10_00, 1, 1, 10_00])
    const by = ask({ groupBy: { field: 'result.workflow_id' } })
    expect(by.columns.map(c => c.total)).toEqual([1, 10_00, 1, 1, 10_00])
    expect(by.rows.map(r => [r.label, r.values]).sort()).toEqual([['Other', [0, 0, 1, 0, 0]], ['Reminder', [1, 10_00, 0, 1, 10_00]], ['Two', [1, 10_00, 1, 1, 10_00]]])
    expect(ask({ filters: { match: 'all', conditions: [{ field: 'result.list', op: 'is_false' }] } }).columns.map(c => c.total)).toEqual([1, 10_00, 1, 1, 10_00])
  })
  it('stays with a deleted automation instead of moving to another one', () => {
    const one = flow('One', { list: true }), two = flow('Two', { list: true }), hello = flow('Hello'), p = person()
    mail(one, p.id, 'mail_1', d, { paced: true }); text(hello, p.id, 'text_1', d); mail(two, p.id, 'mail_1', d + DAY, { paced: true }); const won = deal(p.id, d + 2 * DAY, 10_00)
    deleteWorkflow(two.id)
    expect([one, hello].map(w => automationStats(w.id).people.opportunities)).toEqual([0, 1])
    expect(cameFrom(won)?.name).toBe('Hello')
    expect(runQuery({ source: 'automation_results', measures: [{ metric: 'opportunities' }] }, { range: 'all' }).columns[0].total).toBe(1)
  })
})

// ---- Against a count that is slow and obvious ----

/** Everything there is, read once, and counted with nothing but loops, straight from the definitions. */
function everything() {
  const all = { flows: db.select().from(workflows).all(), people: db.select().from(workflowPeople).all(), runs: db.select().from(workflowRuns).all(), msgs: db.select().from(messages).all(), sends: db.select().from(emailSends).all(), calls: db.select().from(calls).all(), tasks: db.select().from(tasks).all(), logs: db.select().from(workflowLogs).all(), deals: db.select().from(opportunities).all(), visits: db.select().from(appointments).all() }
  const isList = (workflowId: string) => !!all.flows.find(w => w.id === workflowId)?.settings.sending, message = new Map(all.msgs.map(m => [m.id, m]))
  type Touch = { at: number; contactId: string; workflowId: string; stepId: string; kind: 'email' | 'text' | 'call'; practice: boolean }
  const touches: Touch[] = []
  for (const s of all.sends) if (s.sentAt > 0 && s.workflowId && s.contactId) touches.push({ at: s.sentAt, contactId: s.contactId, workflowId: s.workflowId, stepId: s.stepId ?? '', kind: 'email', practice: s.practice })
  for (const m of all.msgs) if (m.channel === 'sms' && m.direction === 'out' && m.workflowId && (m.status === 'sent' || m.status === 'delivered')) touches.push({ at: m.createdAt, contactId: m.contactId, workflowId: m.workflowId, stepId: m.stepId ?? '', kind: 'text', practice: m.simulated })
  for (const k of all.calls) {
    if (k.direction !== 'out' || k.status !== 'completed') continue
    let newest: (typeof all.tasks)[number] | null = null
    for (const t of all.tasks) if (t.type === 'call' && t.workflowId && t.contactId === k.contactId && t.createdAt <= k.startedAt && (!t.completedAt || k.startedAt <= t.completedAt + HOUR) && (!newest || t.createdAt >= newest.createdAt)) newest = t
    if (newest) touches.push({ at: k.startedAt, contactId: k.contactId, workflowId: newest.workflowId!, stepId: newest.stepId ?? '', kind: 'call', practice: message.get(k.messageId)!.simulated })
  }
  /** The touch a deal or a meeting belongs to, among email campaigns or among all the others. */
  const credit = (contactId: string | null, made: number, list: boolean, practice: boolean) => {
    let last: Touch | null = null, first = Infinity
    for (const t of touches) if (t.contactId === contactId && t.practice === practice && isList(t.workflowId) === list && t.at <= made && (!last || t.at >= last.at)) last = t
    for (const t of touches) if (last && t.contactId === contactId && t.practice === practice && t.workflowId === last.workflowId) first = Math.min(first, t.at)
    return last && made - first <= 90 * DAY ? last : null
  }
  return { ...all, touches, isList, credit }
}
const who = (list: { contactId: string | null }[]) => new Set(list.map(x => x.contactId)).size
function slow(e: ReturnType<typeof everything>, w: W, from = -Infinity, to = Infinity): Omit<AutomationStats, 'unsent' | 'email' | 'previous' | 'since' | 'practice'> & { byEmail: Record<string, number[]> } {
  const inside = (t: number | null) => t != null && t >= from && t < to, real = (m: { simulated: boolean }) => m.simulated === w.practice, now = Date.now(), draft = GRAPH.steps
  const mine = e.people.filter(p => p.workflowId === w.id), status = (p: (typeof mine)[number]): PersonStatus => {
    const r = e.runs.find(x => x.id === p.runId)
    if (!r) return p.leftOut ? 'stopped' : p.pausedAt ? 'paused' : 'waiting'
    if (r.status === 'active' || r.status === 'waiting') return p.pausedAt ? 'paused' : r.turnAt != null && (p.lastEmailAt == null || p.lastEmailAt < r.createdAt) ? 'waiting' : 'active'
    return r.status === 'failed' ? 'failed' : r.outcome ?? (r.status === 'completed' ? 'done' : 'stopped')
  }
  const deals = e.deals.flatMap(o => { const by = e.credit(o.contactId, o.createdAt, w.list, w.practice); return by?.workflowId === w.id ? [{ ...o, by }] : [] }), visits = e.visits.flatMap(v => { const by = ['cancelled', 'invalid'].includes(v.status) ? null : e.credit(v.contactId, v.createdAt, w.list, w.practice); return by?.workflowId === w.id && inside(v.createdAt) ? [{ ...v, by }] : [] })
  const came = (which: (t: { kind: string; stepId: string }) => boolean): Outcomes => {
    const added = deals.filter(o => inside(o.createdAt) && which(o.by)), won = deals.filter(o => o.status === 'won' && inside(o.closedAt) && which(o.by))
    return { opportunities: who(added), opportunityCents: added.reduce((sum, o) => sum + o.valueCents, 0), meetings: who(visits.filter(v => which(v.by))), won: who(won), wonCents: won.reduce((sum, o) => sum + o.valueCents, 0) }
  }
  const credited = (kind: string, stepId: string) => { const { meetings, won, wonCents } = came(t => t.kind === kind && t.stepId === stepId); return { meetings, won, wonCents } }
  const texts = (['text_1', 'text_2'] as const).map((stepId, i) => {
    const own = e.msgs.filter(m => m.channel === 'sms' && m.direction === 'out' && m.workflowId === w.id && m.stepId === stepId && real(m) && inside(m.createdAt)), went = own.filter(m => m.status === 'sent' || m.status === 'delivered'), answered: { contactId: string }[] = [], stopped: { contactId: string }[] = []
    for (const m of e.msgs) {
      if (m.channel !== 'sms' || m.direction !== 'in' || !real(m) || !inside(m.createdAt)) continue
      let last: (typeof e.msgs)[number] | null = null
      for (const o of e.msgs) if (o.contactId === m.contactId && o.channel === 'sms' && o.direction === 'out' && (o.status === 'sent' || o.status === 'delivered') && real(o) && o.createdAt <= m.createdAt && (!last || o.createdAt >= last.createdAt)) last = o
      if (last?.workflowId === w.id && last.stepId === stepId && m.createdAt - last.createdAt <= 30 * DAY) (m.body.toLowerCase() === 'stop' ? stopped : answered).push(m)
    }
    return { stepId, name: ['Text 1', 'Last text'][i], sent: went.length, people: who(went), delivered: own.filter(m => m.status === 'delivered').length, failed: own.filter(m => m.status === 'failed').length, answered: who(answered), stopped: who(stopped), ...credited('text', stepId) }
  })
  const jobs = (stepId: string) => { const own = e.tasks.filter(t => t.workflowId === w.id && t.stepId === stepId); return { own, done: own.filter(t => inside(t.completedAt)).length, open: own.filter(t => !t.completedAt).length, late: own.filter(t => !t.completedAt && t.dueAt && t.dueAt < now).length, added: own.filter(t => inside(t.createdAt)).length } }
  const { own, added, ...rest } = jobs('call_1'), rang = own.flatMap(t => e.calls.filter(k => k.contactId === t.contactId && k.direction === 'out' && !e.msgs.find(m => m.id === k.messageId)!.simulated === !w.practice && k.startedAt >= t.createdAt && k.startedAt <= (t.completedAt ? t.completedAt + HOUR : now) && inside(k.startedAt)))
  const { own: _own, ...todo } = jobs('todo_1'), test = new Set(e.runs.filter(r => r.test).map(r => r.id)), logged = (stepId: string, which: (l: (typeof e.logs)[number]) => boolean) => new Set(e.logs.filter(l => l.workflowId === w.id && l.stepId === stepId && !test.has(l.runId) && inside(l.createdAt) && which(l)).map(l => l.runId)).size
  const started = mine.filter(p => inside(p.startedAt)), state = mine.map(status), many = (...s: PersonStatus[]) => state.filter(x => s.includes(x)).length
  return {
    now: { waiting: many('waiting'), going: many('active', 'paused'), over: state.length - many('waiting', 'active', 'paused'), failed: many('failed'), leftOut: mine.filter(p => !p.runId && p.leftOut).length },
    people: { people: started.length, reached: started.filter(p => status(p) !== 'waiting' || p.firstEmailAt || p.firstAnswerAt || e.msgs.some(m => m.contactId === p.contactId && m.workflowId === w.id && m.channel === 'sms' && m.direction === 'out' && ['sent', 'delivered'].includes(m.status) && m.createdAt >= p.startedAt!)).length, answered: mine.filter(p => inside(p.firstAnswerAt)).length, interested: mine.filter(p => p.interest && POSITIVE.includes(p.interest) && inside(p.interestAt)).length, ...came(() => true) },
    texts, calls: [{ stepId: 'call_1', name: 'Call [first name]', tasks: added, ...rest, called: who(rang), reached: who(rang.filter(k => k.status === 'completed')), ...credited('call', 'call_1') }], tasks: [{ stepId: 'todo_1', name: 'Look them up', ...todo }],
    other: [draft[2], draft[5]].map(s => ({ stepId: s.id, name: s.name ?? 'Add tag', type: s.type, done: logged(s.id, l => l.status === 'done'), skipped: logged(s.id, l => l.status === 'skipped'), failed: logged(s.id, l => l.status === 'failed'), here: e.runs.filter(r => r.workflowId === w.id && !r.test && r.stepId === s.id && (r.status === 'active' || r.status === 'waiting')).length, paths: (s.branches ?? []).map(b => ({ id: b.id, name: b.name, runs: logged(s.id, l => (l.output as { path?: string } | null)?.path === b.id) })) })),
    byEmail: Object.fromEntries(['mail_1', 'mail_2'].map(stepId => [stepId, outcomes(came(t => t.kind === 'email' && t.stepId === stepId))])),
  }
}
it('agrees with a slow count, for every automation, section and range', () => {
  const roll = dice(7), pick = <T>(list: T[]) => list[Math.floor(roll() * list.length)], people = Array.from({ length: 60 }, () => person()), start = at(2027, 2, 20, 8), when = (from = start, days = 60) => Math.round(from + roll() * days * DAY)
  const flows = [flow('Campaign', { list: true }), flow('Second campaign', { list: true }), flow('Welcome'), flow('Reminder'), flow('Practice', { list: true, practice: true }), flow('Practice welcome', { practice: true })]
  for (const w of flows) for (const p of people) {
    if (roll() < 0.35) continue
    const t = when(), first = roll() < 0.4 ? when(t, 30) : null, label = roll() < 0.5 ? pick(['interested', 'question', 'later', 'not_interested'] as Interest[]) : null, state = pick(['active', 'waiting', 'waiting', 'completed', 'completed', 'removed', 'failed'] as const)
    const r = roll() < 0.1 ? null : enter(w, p.id, t, { firstAnswerAt: first, lastAnswerAt: first, interest: label, interestAt: label && when(t, 40), lastEmailAt: roll() < 0.4 ? t + HOUR : null, pausedAt: roll() < 0.1 ? t : null }, { status: state, stepId: pick(['if_1', 'tag_1', 'wait_1']), turnAt: roll() < 0.3 ? t + DAY : null, outcome: state === 'removed' ? pick(['replied', 'bounced', 'unsubscribed', 'stopped', null] as const) : null })
    if (!r) { enter(w, p.id, null, { leftOut: roll() < 0.3 ? 'No email address' : null, pausedAt: roll() < 0.2 ? t : null }); continue }
    for (const [stepId, type] of [['if_1', 'if_else'], ['tag_1', 'add_tag'], ['wait_1', 'wait']] as const) for (let k = 0; k < 2; k++) if (roll() < 0.5) did(w, roll() < 0.1 ? run(w, p.id, t, { test: true }).id : r.runId!, stepId, type, pick(['done', 'done', 'skipped', 'failed', 'waiting']), when(t, 20), type === 'if_else' ? pick(['yes', 'none']) : undefined)
    if (roll() < 0.6) mail(w, p.id, 'mail_1', when(t, 10), { practice: roll() < 0.05 ? !w.practice : w.practice }); if (roll() < 0.4) mail(w, p.id, 'mail_2', when(t, 30))
    for (const stepId of ['text_1', 'text_2']) if (roll() < 0.6) text(w, p.id, stepId, when(t, 40), { status: pick(['sent', 'delivered', 'delivered', 'failed', 'queued']), simulated: roll() < 0.05 ? !w.practice : w.practice })
    if (!w.practice && roll() < 0.6) { const from = when(t, 30), due = when(from, 100); task(w, p.id, 'call_1', from, { dueAt: due, completedAt: roll() < 0.5 ? when(from, 5) : null }) }
    if (!w.practice && roll() < 0.4) task(w, p.id, 'todo_1', when(t, 30), { type: 'todo', dueAt: roll() < 0.5 ? when(t, 200) : null, completedAt: roll() < 0.5 ? when(t, 40) : null })
  }
  for (const p of people) {
    for (let k = 0; k < 5; k++) {
      if (roll() < 0.7) hears(p.id, when(start, 100), pick(['Yes', 'STOP', 'Who is this?']), roll() < 0.4)
      if (roll() < 0.3) said(p.id, when(start, 100), { source: pick(['me', 'agent']), simulated: roll() < 0.3 })
      if (roll() < 0.6) call(p.id, when(start, 100), pick(['completed', 'completed', 'no_answer', 'busy']), { direction: roll() < 0.2 ? 'in' : 'out', simulated: roll() < 0.1 })
      if (roll() < 0.4) { const t = when(start, 200); deal(p.id, t, Math.ceil(roll() * 500) * 100, roll() < 0.5 ? when(t, 40) : undefined) }
      if (roll() < 0.4) visit(p.id, when(start, 160), pick(['confirmed', 'confirmed', 'cancelled']))
    }
  }
  vi.setSystemTime(at(2027, 7, 15, 12))
  const e = everything(), day = (d: string, plus = 0) => { const [y, m, x] = d.split('-').map(Number); return at(y, m, x + plus) }, seen = { texts: 0, calls: 0, emails: 0 }
  for (const range of [undefined, { from: '2027-03-01', to: '2027-03-31' }, { from: '2027-03-14', to: '2027-03-14' }, { from: '2027-04-10', to: '2027-05-20' }, { from: '2027-02-01', to: '2027-07-15' }]) for (const w of flows) {
    const { byEmail, ...want } = range ? slow(e, w, day(range.from), day(range.to, 1)) : slow(e, w), got = automationStats(w.id, range), { email, previous, since: _since, unsent: _unsent, practice, ...rest } = got
    expect(practice).toBe(w.practice)
    expect(rest).toEqual(want)
    expect(email!.steps.map(s => outcomes(s))).toEqual(Object.values(byEmail))
    if (range) { const long = Math.round((day(range.to, 1) - day(range.from)) / DAY); expect(previous).toEqual(slow(e, w, day(range.from, -long), day(range.from)).people) } else expect(previous).toBeNull()
    // Every cent and every person on top is in exactly one of the sections below.
    const parts = [...email!.steps, ...got.texts, ...got.calls]
    expect(parts.reduce((sum, x) => sum + x.wonCents, 0)).toBe(got.people.wonCents)
    expect(parts.reduce((sum, x) => sum + x.meetings, 0)).toBeGreaterThanOrEqual(got.people.meetings)
    if (!range) { seen.texts += got.texts.reduce((sum, t) => sum + t.won + t.meetings, 0); seen.calls += got.calls[0].won + got.calls[0].meetings; seen.emails += email!.totals.won + email!.totals.meetings }
    // The dashboards say the same, asked their own way.
    if (!w.practice) {
      const name = db.select().from(workflows).where(eq(workflows.id, w.id)).get()!.name, d = runQuery({ source: 'automation_results', measures: ['opportunities', 'opportunity_value', 'meetings', 'won', 'won_value'].map(metric => ({ metric })), filters: { match: 'all', conditions: [{ field: 'result.workflow_id', op: 'is', value: name }] } }, { range: range ? `${range.from}..${range.to}` : 'all', type: 'table' })
      expect(d.columns.map(c => c.total)).toEqual(outcomes(got.people))
      const top = runQuery({ source: 'automation_people', measures: ['started', 'answered', 'interested'].map(metric => ({ metric })), filters: { match: 'all', conditions: [{ field: 'person.workflow_id', op: 'is', value: name }] } }, { range: range ? `${range.from}..${range.to}` : 'all', type: 'table' })
      expect(top.columns.map(c => c.total)).toEqual([got.people.people, got.people.answered, got.people.interested])
    }
  }
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(5)
  // All together: a deal that both a campaign and a reminder can claim is one deal.
  for (const range of [undefined, { from: '2027-03-01', to: '2027-04-30' }]) {
    const [from, to] = range ? [day(range.from), day(range.to, 1)] : [-Infinity, Infinity], claimed = (contactId: string | null, made: number) => [true, false].some(list => e.credit(contactId, made, list, false)), inside = (t: number | null) => t != null && t >= from && t < to
    const added = e.deals.filter(o => inside(o.createdAt) && claimed(o.contactId, o.createdAt)), won = e.deals.filter(o => o.status === 'won' && inside(o.closedAt) && claimed(o.contactId, o.createdAt)), met = e.visits.filter(v => v.status !== 'cancelled' && inside(v.createdAt) && claimed(v.contactId, v.createdAt))
    for (const groupBy of [undefined, { field: 'result.workflow_id' }, { field: 'result.step' }, { field: 'result.channel' }]) expect(runQuery({ source: 'automation_results', measures: ['opportunities', 'opportunity_value', 'meetings', 'won', 'won_value'].map(metric => ({ metric })), groupBy }, { range: range ? `${range.from}..${range.to}` : 'all', type: 'table' }).columns.map(c => c.total))
      .toEqual([who(added), added.reduce((sum, o) => sum + o.valueCents, 0), who(met), who(won), won.reduce((sum, o) => sum + o.valueCents, 0)])
    // And in the email numbers of every automation together.
    const byMail = (o: { contactId: string | null; createdAt: number }) => [true, false].some(list => e.credit(o.contactId, o.createdAt, list, false)?.kind === 'email'), all = reportAll(range, 'all').totals
    expect(outcomes(all)).toEqual([who(added.filter(byMail)), added.filter(byMail).reduce((sum, o) => sum + o.valueCents, 0), who(met.filter(byMail)), who(won.filter(byMail)), won.filter(byMail).reduce((sum, o) => sum + o.valueCents, 0)])
  }
}, 60_000)

it('is quick with 20,000 people, 50,000 texts and 10,000 deals', () => {
  const w = flow('Big', { list: true }), small = flow('Small')
  sqlite.exec(`insert into contacts (id, first_name, type, created_at, updated_at) with recursive n(i) as (select 0 union all select i + 1 from n where i < 19999) select 'big' || i, 'P' || i, 'cold', 1, 1 from n;
    insert into conversations (id, contact_id, created_at) select 'v' || id, id, 1 from contacts where id like 'big%';
    insert into workflow_people (id, workflow_id, contact_id, started_at, created_at, first_answer_at) select 'p' || id, '${w.id}', id, ${at(2027, 5, 1)} + rowid * 1000, 1, case when rowid % 9 = 0 then ${at(2027, 5, 2)} end from contacts where id like 'big%';
    insert into messages (id, conversation_id, contact_id, channel, direction, status, body, source, workflow_id, step_id, created_at) with recursive n(i) as (select 0 union all select i + 1 from n where i < 49999) select 'm' || i, 'vbig' || (i % 20000), 'big' || (i % 20000), 'sms', case i % 5 when 0 then 'in' else 'out' end, case i % 5 when 0 then 'received' else 'delivered' end, 'x', 'workflow', case i % 5 when 0 then null else '${w.id}' end, 'text_1', ${at(2027, 5, 1)} + i * 60000 from n;
    insert into opportunities (id, name, contact_id, pipeline_id, stage_id, value_cents, created_at, updated_at, stage_changed_at) with recursive n(i) as (select 0 union all select i + 1 from n where i < 9999) select 'o' || i, 'x', 'big' || i, '${listPipelines()[0].id}', '${listPipelines()[0].stages[0].id}', 100, ${at(2027, 6, 20)}, 1, 1 from n;`)
  // Processor time and the best of three, because other programs may be busy at the same time.
  const time = (fn: () => unknown) => Math.min(...[0, 0, 0].map(() => { const t = process.cpuUsage(); fn(); const { user, system } = process.cpuUsage(t); return Math.round((user + system) / 1000) }))
  const took = { big: time(() => automationStats(w.id)), range: time(() => automationStats(w.id, { from: '2027-05-01', to: '2027-05-30' })), small: time(() => automationStats(small.id)), list: time(listSummaries) }
  console.log('ms with 20,000 people:', took)
  const s = automationStats(w.id)
  expect(s).toMatchObject({ people: { people: 20_000, opportunities: 8_000, opportunityCents: 800_000 }, texts: [{ sent: 40_000, people: 16_000 }, { sent: 0 }] })
  sqlite.exec("delete from contacts where id like 'big%'")
  expect(Math.max(...Object.values(took))).toBeLessThan(2_000)
}, 60_000)

it('answers over the web with the dates of the menu', async () => {
  const w = flow('Web'), p = person(); enter(w, p.id, NOW - DAY); text(w, p.id, 'text_1', NOW - DAY)
  const get = async (path: string) => { const r = await app.request(`http://localhost:4747/api/workflows/${w.id}/stats${path}`, { headers: { host: 'localhost:4747' } }, { door: 'home' }); return [r.status, await r.json() as any] as const }
  expect((await get(''))[1]).toMatchObject({ previous: null, people: { people: 1 }, texts: [{ sent: 1 }, { sent: 0 }] })
  expect((await get('?range=7d'))[1]).toMatchObject({ previous: { people: 0 }, people: { people: 1 } })
  expect((await get('?from=2027-06-30&to=2027-06-30'))[1]).toMatchObject({ people: { people: 0 }, texts: [{ sent: 0 }, { sent: 0 }] })
})

it('has sample data on every day of the week in which every section shows something and adds up', async () => {
  for (let day = 1; day <= 7; day++) {
    vi.setSystemTime(at(2027, 11, day, 7 + day * 2)); addSampleData()
    const [list, mixed] = listSummaries().sort((a, b) => a.name.localeCompare(b.name)), s = automationStats(mixed.id), only = automationStats(list.id)
    expect([list, mixed].map(w => [w.campaign, w.status, w.practice])).toEqual([[true, 'published', false], [true, 'paused', false]])
    expect(only).toMatchObject({ texts: [], calls: [], tasks: [], other: [], now: { waiting: 0, going: 0, over: 48 }, people: { people: 48, answered: 5, interested: 3, opportunities: 3, won: 1 }, email: { totals: { contacted: 48, replied: 5, positive: 3, autoReplied: 2, bounced: 1, unsubscribed: 1, opportunities: 3, won: 1, openable: 48 } } })
    expect(only.email!.steps.map(x => x.name)).toEqual(['Email 1', 'Email 2', 'Email 3'])
    // Nobody is lost, and what is on top is in the sections.
    expect(s.now.waiting + s.now.going + s.now.over).toBe(40); expect(s.now.going).toBeGreaterThan(0); expect(s.now.over).toBeGreaterThan(3)
    expect(s.texts[0]).toMatchObject({ answered: 1, stopped: 1, failed: 1, meetings: 1 }); expect(s.texts[0].sent).toBeGreaterThan(5)
    expect(s.calls[0]).toMatchObject({ won: 1 }); expect(s.calls[0].reached).toBeGreaterThan(0); expect(s.calls[0].called).toBeGreaterThan(s.calls[0].reached)
    expect(s.calls[0].wonCents + s.email!.totals.wonCents).toBe(s.people.wonCents)
    expect(s.tasks[0].added).toBeGreaterThan(0)
    const [paths] = s.other; expect(paths.paths.every(p => p.runs > 0)).toBe(true); expect(paths.paths[0].runs + paths.paths[1].runs).toBe(paths.done); expect(paths.paths[0].runs).toBe(s.calls[0].tasks)
    expect(s.email!.totals.replied).toBeGreaterThanOrEqual(2); expect(s.people.answered).toBeGreaterThanOrEqual(s.email!.totals.replied + 1)
    // Nothing in it lies in the future.
    for (const m of db.select().from(messages).all()) expect(m.createdAt).toBeLessThanOrEqual(Date.now())
    for (const k of db.select().from(calls).all()) expect(k.startedAt).toBeLessThanOrEqual(Date.now())
    removeSampleData()
    expect([db.select().from(workflows).all().length, db.select().from(tasks).all().length, db.select().from(emailSends).all().length, db.select().from(calls).all().length]).toEqual([0, 0, 0, 0])
  }
}, 60_000)

it('counts email answers for the emails, and the first answer of any kind on top', () => {
  const w = flow('A', { list: true }), p = person(), d = at(2027, 6, 1, 10); enter(w, p.id, d, { firstAnswerAt: d + HOUR, lastAnswerAt: d + DAY })
  noteEvent(mail(w, p.id, 'mail_1', d), { type: 'reply', at: d + DAY, ref: 'r' })
  const s = automationStats(w.id)
  expect([s.people.answered, s.email!.totals.replied]).toEqual([1, 1])
  expect(s.email).toEqual(reportOne(db.select().from(workflows).where(eq(workflows.id, w.id)).get()!))
})
