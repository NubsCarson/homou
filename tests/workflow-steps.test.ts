import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { saveAiSettings, useFakeModel } from '../server/ai/client.ts'
import { draftWorkflow } from '../server/ai/workflow-draft.ts'
import { seed } from '../server/db/seed.ts'
import { setAccount } from '../server/lib/settings.ts'
import { createContact } from '../server/services/contacts.ts'
import { listMessages } from '../server/services/conversations.ts'
import { deleteFile, getFile, saveFile } from '../server/services/files.ts'
import { listTasks } from '../server/services/tasks.ts'
import { workflowsSettled } from '../server/workflows/engine.ts'
import { enroll } from './enroll.ts'
import { listRuns, runWithLogs } from '../server/workflows/runs.ts'
import { createWorkflow, publish, testWorkflow } from '../server/workflows/store.ts'
import { matchesCondition } from '../shared/conditions.ts'
import type { WorkflowGraph } from '../shared/types.ts'

/** These are about other things, so they send whatever the time is. */
const ANY_HOUR = { window: null }

const graph: WorkflowGraph = { triggers: [{ id: 't_1', type: 'manual', config: {} }], steps: [
  { id: 'create_task_1', type: 'create_task', config: { title: 'Call {{contact.name}}', due: { amount: 1, unit: 'days' } } },
  { id: 'wait_1', type: 'wait', config: { mode: 'duration', duration: { amount: 1, unit: 'days' } } },
  { id: 'add_note_1', type: 'add_note', disabled: true, config: { body: 'Note for {{contact.name}}' } },
] }
beforeAll(() => { seed() })

describe('looking at one step', () => {
  it('lists who is at a step and who did it', async () => {
    const wf = publish(createWorkflow({ name: 'Steps', settings: ANY_HOUR, graph }).id), maya = createContact({ name: 'Maya Chen' })
    enroll(wf.id, { contactId: maya.id })
    await workflowsSettled()
    const at = (stepId: string, status?: 'waiting' | 'completed' | 'failed') => listRuns(wf.id, status, stepId).map(r => r.contactName)
    expect(at('wait_1', 'waiting')).toEqual(['Maya Chen'])
    expect(at('create_task_1')).toEqual(['Maya Chen'])
    // She did this one and moved on, so nobody is waiting at it.
    expect(at('create_task_1', 'waiting')).toEqual([])
    expect(at('add_note_1')).toEqual([])
    expect(listRuns(wf.id)).toHaveLength(1)
  })
  it('tries only the chosen step, even when it is off, and changes nothing', async () => {
    const wf = createWorkflow({ name: 'Try', settings: ANY_HOUR, graph }), sam = createContact({ name: 'Sam Lee' })
    const { logs } = await testWorkflow(wf.id, sam.id, 'add_note_1')
    expect(logs.map(l => l.stepId)).toEqual(['add_note_1'])
    expect(logs[0].detail).toContain('Note for Sam Lee')
    expect(listTasks({ contactId: sam.id })).toHaveLength(0)
    expect(listMessages({ contactId: sam.id })).toHaveLength(0)
    expect(listRuns(wf.id)).toHaveLength(0)
    await expect(testWorkflow(wf.id, sam.id, 'gone_1')).rejects.toThrow()
  })
})

describe('files', () => {
  it('go along with an email, stay in the library, and stop the step when they were deleted', async () => {
    const pdf = saveFile({ name: 'Prices.pdf', mime: 'application/pdf', data: Buffer.from('x'), folder: 'General' })
    const wf = publish(createWorkflow({ name: 'Brochure', settings: ANY_HOUR, graph: { triggers: graph.triggers, steps: [{ id: 'send_email_1', type: 'send_email', config: { subject: 'Hi', html: '<p>Attached</p>', fileIds: [pdf.id] } }] } }).id)
    const send = async (email: string) => { const c = createContact({ name: 'Reader', email }); enroll(wf.id, { contactId: c.id }); await workflowsSettled(); return listMessages({ contactId: c.id })[0] }
    expect((await send('a@files.test')).files.map(f => f.name)).toEqual(['Prices.pdf'])
    expect((await send('b@files.test')).files.map(f => f.name)).toEqual(['Prices.pdf'])
    expect(getFile(pdf.id).messageId).toBeNull()
    deleteFile(pdf.id)
    expect(await send('c@files.test')).toBeUndefined()
    expect(runWithLogs(listRuns(wf.id, 'failed')[0].id).logs.at(-1)!.detail).toMatch(/was deleted/)
    expect(() => publish(wf.id)).toThrow(/Fix one thing/)
  })
})

describe('after hours', () => {
  afterEach(() => { vi.useRealTimers() })
  const outside = { field: 'right_now.clock', op: 'not_between' as const, value: { start: '09:00', end: '17:00' } }
  it('knows which times of day fall inside, also past midnight', () => {
    const at = (clock: string | undefined, start: string, end: string, op: 'between' | 'not_between' = 'between') => matchesCondition({ right_now: { clock } }, { field: 'right_now.clock', op, value: { start, end } })
    expect(['08:59', '09:00', '16:59', '17:00'].map(t => at(t, '09:00', '17:00'))).toEqual([false, true, true, false])
    expect(['21:59', '22:00', '03:00', '06:00'].map(t => at(t, '22:00', '06:00'))).toEqual([false, true, true, false])
    expect(at('08:59', '09:00', '17:00', 'not_between')).toBe(true)
    expect(at(undefined, '09:00', '17:00', 'not_between')).toBe(false)
  })
  it('takes the path for the hour and day it is where the owner lives', async () => {
    setAccount({ timezone: 'America/New_York' })
    const step = (id: string) => ({ id, type: 'add_note', config: { body: 'Hi' } })
    const wf = createWorkflow({ name: 'Hours', settings: ANY_HOUR, graph: { triggers: [{ id: 't_1', type: 'manual', config: {} }], steps: [{ id: 'if_else_1', type: 'if_else', config: {}, branches: [
      { id: 'b_1', name: 'After hours', filters: { match: 'any', conditions: [outside, { field: 'right_now.weekday', op: 'includes_any', value: ['sat', 'sun'] }] }, steps: [step('add_note_1')] }, { id: 'none', name: 'Everyone else', steps: [step('add_note_2')] }] }] } })
    const who = createContact({ name: 'Ana Cruz' }), took = async (time: string) => { vi.useFakeTimers({ now: new Date(time), toFake: ['Date'] }); return (await testWorkflow(wf.id, who.id)).logs.at(-1)!.stepId }
    expect(await took('2027-03-03T14:30:00Z')).toBe('add_note_2') // Wednesday 9:30 AM
    expect(await took('2027-03-03T23:30:00Z')).toBe('add_note_1') // Wednesday 6:30 PM
    expect(await took('2027-03-06T15:30:00Z')).toBe('add_note_1') // Saturday 10:30 AM
  })
  it('keeps the hours AI writes, and drops ones that are not times', async () => {
    const answer = (value: unknown) => useFakeModel(async () => ({ text: JSON.stringify({ name: 'After hours', triggers: [{ type: 'customer_replied', config: { channel: 'sms' }, filters: { match: 'any', conditions: [{ ...outside, value }] } }], steps: [{ id: 'send_sms_1', type: 'send_sms', config: { body: 'I will call you in the morning.' } }] }) }))
    saveAiSettings({ mode: 'signin' })
    answer(outside.value)
    expect((await draftWorkflow({ prompt: 'x' })).graph.triggers[0].filters?.conditions).toEqual([outside])
    answer('evening')
    expect((await draftWorkflow({ prompt: 'x' })).graph.triggers[0].filters).toBeUndefined()
    useFakeModel(null); saveAiSettings({ mode: null })
  })
})
