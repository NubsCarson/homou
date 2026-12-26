import fs from 'node:fs'
import path from 'node:path'
import { set } from 'date-fns'
import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { listApprovals } from '../server/ai/approvals.ts'
import { app } from '../server/app.ts'
import { activities, db, opportunities, sqlite, workflowRuns } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent, runAs, type CrmEvent } from '../server/lib/bus.ts'
import { render } from '../server/lib/merge.ts'
import { undoWindow } from '../server/lib/undo.ts'
import { createCompany } from '../server/services/companies.ts'
import { createContact } from '../server/services/contacts.ts'
import { buildContext } from '../server/services/context.ts'
import { createField } from '../server/services/fields.ts'
import { attachFile, deleteFile, filePath, getFile, listFiles, saveFile } from '../server/services/files.ts'
import { listMessages } from '../server/services/conversations.ts'
import { sendMessage } from '../server/services/messages.ts'
import { createOpportunity, createPipeline, deletePipeline, getOpportunity, getPipeline, listOpportunities, listPipelines, releaseMoves, savePipeline, updateOpportunity } from '../server/services/opportunities.ts'
import { createTask, deleteTask, listTasks, nextDue, updateTask } from '../server/services/tasks.ts'
import { workflowsSettled } from '../server/workflows/engine.ts'
import { enroll } from './enroll.ts'
import { createWorkflow, publish, unpublish } from '../server/workflows/store.ts'
import { bringBack, deleteContacts, deleteOpportunity, eraseDeleted } from '../server/services/trash.ts'

const events: CrmEvent[] = []
beforeAll(() => { seed(); onEvent(e => { events.push(e) }) })
beforeEach(async () => { await eventsSettled(); events.length = 0 })
const day = (s: string) => new Date(`${s}T15:00`).getTime()
let n = 0
const person = () => createContact({ name: `Person ${++n}`, phone: `+1415555${3000 + n}`, email: `p${n}@example.com` })
const sentFiles = (contactId: string) => listMessages({ contactId }).flatMap(m => m.files)
const order = (stageId: string) => listOpportunities().filter(o => o.stageId === stageId).map(o => o.name)

describe('board order', () => {
  it('remembers where a card was dropped, however often the same gap is used', () => {
    const p = createPipeline({ name: 'Order', stages: [{ name: 'A' }, { name: 'B' }] }), stage = p.stages[0].id
    const c = createOpportunity({ name: 'c', stageId: stage }), b = createOpportunity({ name: 'b', stageId: stage }), a = createOpportunity({ name: 'a', stageId: stage })
    expect(order(stage)).toEqual(['a', 'b', 'c'])
    let moving = c, other = b
    for (let i = 0; i < 120; i++) {
      const top = getOpportunity(a.id).position, next = getOpportunity(other.id).position
      updateOpportunity(moving.id, { position: (top + next) / 2 });
      [moving, other] = [other, moving]
      expect(order(stage)).toEqual(['a', other.name, moving.name])
    }
    updateOpportunity(a.id, { stageId: p.stages[1].id, position: 0 })
    expect(order(p.stages[1].id)).toEqual(['a'])
  })
})

describe('pipeline settings', () => {
  it('moves opportunities out of a deleted stage without setting off automations', async () => {
    const p = createPipeline({ name: 'Moves', stages: [{ name: 'One' }, { name: 'Two' }, { name: 'Three' }] })
    const [one, two, three] = p.stages
    createOpportunity({ name: 'stays', stageId: two.id })
    createOpportunity({ name: 'x', stageId: one.id }); createOpportunity({ name: 'y', stageId: one.id })
    await eventsSettled(); events.length = 0
    expect(() => savePipeline(p.id, { stages: [two, three] })).toThrow(/2 opportunities/)
    expect(() => savePipeline(p.id, { stages: [three], moveTo: { [one.id]: two.id, [two.id]: three.id } })).toThrow(/staying/)
    expect(getPipeline(p.id).stages).toHaveLength(3)
    savePipeline(p.id, { stages: [two, three], moveTo: { [one.id]: two.id } })
    expect(order(two.id)).toEqual(['stays', 'y', 'x'])
    await eventsSettled()
    expect(events).toEqual([])
  })
  it('keeps the opportunities of a deleted pipeline when asked, and deletes them otherwise', () => {
    const a = createPipeline({ name: 'Gone', stages: [{ name: 'S' }] }), b = createPipeline({ name: 'Target', stages: [{ name: 'T' }] })
    const kept = createOpportunity({ name: 'kept', stageId: a.stages[0].id })
    expect(() => deletePipeline(a.id, a.stages[0].id)).toThrow(/staying/)
    deletePipeline(a.id, b.stages[0].id)
    expect(getOpportunity(kept.id)).toMatchObject({ pipelineId: b.id, stageId: b.stages[0].id })
    deletePipeline(b.id)
    expect(() => getOpportunity(kept.id)).toThrow(/not found/)
  })
  it('brings a deleted stage back as the same stage on Undo', () => {
    const p = createPipeline({ name: 'Undo', stages: [{ name: 'One' }, { name: 'Two' }] })
    savePipeline(p.id, { stages: [p.stages[1]] })
    savePipeline(p.id, { stages: p.stages })
    expect(getPipeline(p.id).stages.map(s => [s.id, s.name])).toEqual(p.stages.map(s => [s.id, s.name]))
  })
  it('remembers stale days per stage, 7 unless changed, null for never', () => {
    const p = createPipeline({ name: 'Stale', stages: [{ name: 'A' }, { name: 'B', staleDays: 3 }] })
    expect(p.stages.map(s => s.staleDays)).toEqual([7, 3])
    savePipeline(p.id, { stages: [{ ...p.stages[0], staleDays: null }, { ...p.stages[1], staleDays: undefined }] })
    expect(getPipeline(p.id).stages.map(s => s.staleDays)).toEqual([null, 3])
  })
})

describe('workflows of a deleted deal', () => {
  const sms = (body: string, config = {}) => ({ id: 'send_sms_1', type: 'send_sms', config: { body, ...config } })
  const flow = (steps: any[], allowReentry = false) => publish(createWorkflow({ name: `Deal flow ${++n}`, graph: { triggers: [{ id: 't1', type: 'manual', config: {} }], steps }, settings: { allowReentry, stopOnResponse: false, window: null } }).id)
  const pause = { id: 'wait_1', type: 'wait', config: { mode: 'duration', duration: { amount: 1, unit: 'days' } } }
  const runsOf = (w: { id: string }) => db.select().from(workflowRuns).where(eq(workflowRuns.workflowId, w.id)).all()
  const about = { trigger: { type: 'opportunity_created' } }

  it.each(['deal', 'pipeline'])('keeps the history, ends what was about the deal and drops its question: %s', async what => {
    const p = createPipeline({ name: 'Short lived', stages: [{ name: 'S' }] }), c = person(), o = createOpportunity({ contactId: c.id, stageId: p.stages[0].id }), alone = createOpportunity({ name: 'No contact', stageId: p.stages[0].id })
    const [done, waits, asks, other] = [[sms('Welcome')], [pause], [sms('May I?', { approve: true })], [pause]].map(steps => flow(steps))
    for (const w of [done, waits, asks]) enroll(w.id, { contactId: c.id, opportunityId: o.id }, about)
    enroll(other.id, { contactId: c.id, opportunityId: o.id }); enroll(waits.id, { opportunityId: alone.id }, about)
    await workflowsSettled()
    const mine = () => listApprovals('pending').filter(a => a.contactId === c.id).length
    expect(mine()).toBe(1)
    if (what === 'deal') { deleteOpportunity(o.id); deleteOpportunity(alone.id) } else deletePipeline(p.id)
    await workflowsSettled()
    // What was about the deal is out of sight along with it, and nobody is asked about it any more. It still knows who has been through it.
    expect([done, waits, asks, other].map(w => runsOf(w).map(r => r.status))).toEqual([[], [], [], ['waiting']])
    expect(mine()).toBe(0)
    expect(enroll(done.id, { contactId: c.id })).toBeNull()
    bringBack([o.id, alone.id])
    expect([done, waits, asks, other].map(w => runsOf(w).map(r => r.status))).toEqual([['completed'], ['waiting', 'waiting'], ['waiting'], ['waiting']])
    expect(mine()).toBe(1)
    deleteOpportunity(o.id); deleteOpportunity(alone.id); await eraseDeleted([o.id, alone.id])
    const gone = { status: 'removed', reason: 'The opportunity was deleted', opportunityId: null }
    expect([done, waits, asks, other].map(runsOf)).toMatchObject([[{ status: 'completed', opportunityId: null }], [gone, gone], [gone], [{ status: 'waiting', opportunityId: null }]])
    expect(mine()).toBe(0)
    // It still knows who has been through it.
    expect(enroll(done.id, { contactId: c.id })).toBeNull()
    if (what === 'deal') deletePipeline(p.id)
    for (const w of [done, waits, asks, other]) unpublish(w.id, true)
  })
  it('does the same when the deal goes with a contact who took it over', async () => {
    const [first, now] = [person(), person()], o = createOpportunity({ contactId: first.id }), done = flow([sms('Welcome')]), waits = flow([pause])
    for (const w of [done, waits]) enroll(w.id, { contactId: first.id, opportunityId: o.id }, about)
    enroll(waits.id, { contactId: now.id })
    await workflowsSettled()
    updateOpportunity(o.id, { contactId: now.id })
    deleteContacts([now.id])
    expect([done, waits].map(runsOf)).toEqual([[], []])
    await eraseDeleted([now.id])
    expect([done, waits].map(runsOf)).toMatchObject([[{ contactId: first.id, status: 'completed' }], [{ contactId: first.id, status: 'removed', reason: 'The opportunity was deleted' }]])
    for (const w of [done, waits]) unpublish(w.id, true)
  })
})

describe('the timeline of a company', () => {
  it('shows what happened to a deal that has no person on it', async () => {
    const company = createCompany({ name: 'No Contact Yet' })
    const pipeline = listPipelines()[0]
    const deal = createOpportunity({ name: 'Rollout', companyId: company.id, pipelineId: pipeline.id })
    updateOpportunity(deal.id, { stageId: pipeline.stages[1].id })
    updateOpportunity(deal.id, { status: 'won' })
    const res = await app.request(`http://localhost:4747/api/activities?companyId=${company.id}`, { headers: { host: 'localhost:4747', 'x-crm': '1' } }, { door: 'home' })
    expect((await res.json() as { type: string }[]).map(a => a.type)).toEqual(expect.arrayContaining(['opportunity_created', 'stage_changed', 'status_changed']))
  })
})

describe('dates and numbers in messages', () => {
  it('turns days that were saved as milliseconds into days, once and for deal date fields only', () => {
    const [install, visit] = ['Install date', 'Visit day'].map(name => createField({ object: 'opportunity', name, type: 'date' })), size = createField({ object: 'opportunity', name: 'Size', type: 'number' })
    const custom = { [install.key]: new Date(2026, 5, 20).getTime(), [visit.key]: new Date(2040, 2, 20).getTime(), [size.key]: 1_781_928_000_000, list: ['a', 'b'], yes: true }
    const o = createOpportunity({ name: 'Old dates', custom }), fine = createOpportunity({ name: 'New dates', custom: { [install.key]: '2026-03-04' } })
    const file = fs.readFileSync(path.join(import.meta.dirname, '../server/db/migrations/0002_records.sql'), 'utf8')
    for (let i = 0; i < 2; i++) sqlite.exec(file.split('--> statement-breakpoint').at(-1)!)
    expect(getOpportunity(o.id).custom).toEqual({ ...custom, [install.key]: '2026-06-20', [visit.key]: '2040-03-20' })
    expect(getOpportunity(fine.id).custom).toEqual({ [install.key]: '2026-03-04' })
    expect(render(`{{opportunity.${install.key}}}`, buildContext({ opportunityId: o.id }))).toBe('2026-06-20')
  })
  it('does not take 45 minutes for a moment in 1970', () => {
    const f = createField({ object: 'contact', name: 'Drive time', type: 'number' }), c = createContact({ name: 'Far Away', custom: { [f.key]: 45 } })
    const ctx = buildContext({ contactId: c.id })
    expect(render(`{{contact.${f.key}}} minutes, since {{contact.created_at}}`, ctx)).toMatch(/^45 minutes, since \w{3}, \w{3} \d+, \d{4} /)
  })
})

describe('repeating tasks', () => {
  it('counts from the first date and skips dates already gone', () => {
    expect(nextDue({ every: 'month', n: 1 }, day('2026-01-31'), day('2026-02-28') + 1)).toBe(day('2026-03-31'))
    expect(nextDue({ every: 'weekday', n: 1 }, day('2026-12-25'), day('2026-12-25'))).toBe(day('2026-12-28'))
    expect(nextDue({ every: 'week', n: 2 }, day('2026-12-01'), day('2026-12-24'))).toBe(day('2026-12-29'))
  })
  it('makes the next one when ticked, and takes it back when un-ticked', () => {
    const c = person(), dueAt = Date.now() + 3_600_000
    const t = createTask({ title: 'Weekly check-in', type: 'call', contactId: c.id, dueAt, repeat: { every: 'week', n: 1 } })
    updateTask(t.id, { completedAt: Date.now() })
    const open = () => listTasks({ contactId: c.id, done: false })
    expect(open()).toMatchObject([{ title: 'Weekly check-in', type: 'call', dueAt: dueAt + 7 * 86_400_000, repeat: { every: 'week', n: 1 } }])
    updateTask(t.id, { completedAt: null })
    expect(open()).toMatchObject([{ id: t.id, repeat: { every: 'week', n: 1 } }])
    updateTask(t.id, { repeat: null })
    updateTask(t.id, { completedAt: Date.now() })
    expect(open()).toEqual([])
  })
  it('does not leave two running copies when an old one is reopened', () => {
    const c = person()
    const t = createTask({ title: 'Loop', contactId: c.id, repeat: { every: 'day', n: 1 } })
    expect(t.dueAt).toBe(set(Date.now(), { hours: 23, minutes: 59, seconds: 0, milliseconds: 0 }).getTime())
    updateTask(t.id, { completedAt: Date.now() })
    updateTask(listTasks({ contactId: c.id, done: false })[0].id, { completedAt: Date.now() })
    updateTask(t.id, { completedAt: null })
    expect(listTasks({ contactId: c.id, done: false }).filter(x => x.repeat)).toHaveLength(1)
    listTasks({ contactId: c.id, done: false }).forEach(x => deleteTask(x.id))
  })
})

describe('files on messages', () => {
  it('keeps library files in place and lets one file go out many times', async () => {
    const a = person(), b = person()
    const price = saveFile({ name: 'Prices.pdf', mime: 'application/pdf', data: Buffer.from('pdf'), folder: 'Sales' })
    for (const c of [a, b]) await sendMessage({ contactId: c.id, channel: 'sms', body: 'Here', fileIds: [price.id] })
    expect([a, b].map(c => sentFiles(c.id).map(f => f.name))).toEqual([['Prices.pdf'], ['Prices.pdf']])
    expect(getFile(price.id)).toMatchObject({ folder: 'Sales', messageId: null, contactId: null })
    deleteFile(price.id)
    expect(fs.readFileSync(filePath(sentFiles(a.id)[0]), 'utf8')).toBe('pdf')
    for (const c of [a, b]) deleteFile(sentFiles(c.id)[0].id)
    expect(fs.existsSync(filePath(price))).toBe(false)
  })
  it('moves a loose upload instead of leaving a copy behind', async () => {
    const c = person()
    const f = saveFile({ name: 'photo.png', mime: 'image/png', data: Buffer.from('x') })
    const m = await sendMessage({ contactId: c.id, channel: 'sms', body: '', fileIds: [f.id] })
    expect(listFiles({ contactId: c.id }).map(x => [x.id, x.messageId])).toEqual([[f.id, m.id]])
    expect(attachFile(f.id, { messageId: m.id, contactId: c.id }).id).not.toBe(f.id)
  })
  it("leaves a file on the person it belongs to when it is sent to someone else", async () => {
    const [a, b] = [person(), person()]
    const f = saveFile({ name: 'plan.pdf', mime: 'application/pdf', data: Buffer.from('x'), contactId: a.id })
    await sendMessage({ contactId: b.id, channel: 'email', subject: 'Plan', body: 'Here', fileIds: [f.id] })
    expect(getFile(f.id)).toMatchObject({ contactId: a.id, messageId: null })
    expect(sentFiles(b.id).map(x => x.name)).toEqual(['plan.pdf'])
  })
  it('lets the CRM show a PDF inside its own page only', async () => {
    const f = saveFile({ name: 'a.pdf', mime: 'application/pdf', data: Buffer.from('x') })
    const res = await app.request(`http://localhost:4747/api/files/${f.id}/content`, { headers: { host: 'localhost:4747' } }, { door: 'home' })
    expect(res.headers.get('content-security-policy')).toBe("frame-ancestors 'self'")
  })
})

describe('undoing a move', () => {
  const heard: string[] = []
  beforeAll(() => { onEvent(e => { if (e.type.startsWith('opportunity.') && e.type.endsWith('_changed')) heard.push(`${e.data.from}>${e.data.to}`) }) })
  beforeEach(() => { heard.length = 0; undoWindow.ms = 40 })
  afterEach(() => { undoWindow.ms = 0 })
  const settle = async (ms = 90) => { await new Promise(resolve => setTimeout(resolve, ms)); await eventsSettled() }
  const deal = () => { const [p] = listPipelines(); const o = createOpportunity({ name: 'Undo me', stageId: p.stages[0].id }); return { o, s: p.stages.map(x => x.id) } }
  const lines = (id: string) => db.select().from(activities).where(eq(activities.opportunityId, id)).all().map(a => a.type)

  it('never tells automations about a move that was taken back, and keeps the days in the stage', async () => {
    const { o, s } = deal()
    db.update(opportunities).set({ stageChangedAt: 1000 }).where(eq(opportunities.id, o.id)).run()
    updateOpportunity(o.id, { stageId: s[2] })
    updateOpportunity(o.id, { status: 'won' })
    updateOpportunity(o.id, { status: 'open' })
    const back = updateOpportunity(o.id, { stageId: s[0] })
    await settle()
    expect(heard).toEqual([])
    expect(back).toMatchObject({ stageChangedAt: 1000, status: 'open', closedAt: null })
    expect(lines(o.id)).toEqual(['opportunity_created'])
  })
  it('tells them once, from where it started to where it ended up', async () => {
    const { o, s } = deal()
    updateOpportunity(o.id, { stageId: s[1] })
    updateOpportunity(o.id, { stageId: s[2] })
    expect(heard).toEqual([])
    await settle()
    expect(heard).toEqual([`${s[0]}>${s[2]}`])
  })
  it('does not wait for moves made by automations, and passes on a move by hand first', async () => {
    const { o, s } = deal()
    updateOpportunity(o.id, { stageId: s[1] })
    runAs({ actor: 'workflow', depth: 1 }, () => updateOpportunity(o.id, { stageId: s[2] }))
    await eventsSettled()
    expect(heard).toEqual([`${s[0]}>${s[1]}`, `${s[1]}>${s[2]}`])
    await settle()
    expect(heard).toHaveLength(2)
  })
  it('passes everything on when the CRM closes, and copes with a deal deleted meanwhile', async () => {
    const { o, s } = deal(), gone = deal().o
    updateOpportunity(o.id, { stageId: s[1] })
    updateOpportunity(gone.id, { stageId: s[1] })
    deleteOpportunity(gone.id)
    releaseMoves()
    await eventsSettled()
    expect(heard).toEqual([`${s[0]}>${s[1]}`])
  })
})
