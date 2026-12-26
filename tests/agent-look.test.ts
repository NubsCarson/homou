import { eq } from 'drizzle-orm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOOKS, type AgentView } from '../shared/ai.ts'
import { agentView, deleteAgent, getAgent, listAgents, saveAgent, startAgent } from '../server/ai/agents.ts'
import { approve, deny, listApprovals } from '../server/ai/approvals.ts'
import { saveAiSettings, useFakeModel } from '../server/ai/client.ts'
import { startAi } from '../server/ai/index.ts'
import { app } from '../server/app.ts'
import { activities, agents, aiRuns, approvals, db } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onChanged } from '../server/lib/bus.ts'
import { createContact } from '../server/services/contacts.ts'
import { AgentFace, moodOf } from '../web/src/features/ai/agent-face'
import { jobText, lastWords } from '../web/src/features/ai/agent-text'

let n = 0
const make = (more: Parameters<typeof saveAgent>[1] = {}) => saveAgent(null, { name: 'Bot', instructions: 'Help.', ...more })
const person = (name = 'Maya Chen') => createContact({ name, phone: `+1415776${String(2000 + ++n)}` })
const says = (text: string, act: (use: (name: string, args: object) => Promise<unknown>) => Promise<unknown> = async () => {}) => useFakeModel(async r => { await act(async (name, args) => r.tools!.find(t => t.name === name)!.run(args)); return { text } })
const start = (id: string, contactId: string | null = null, more = {}) => startAgent(getAgent(id), { contactId, why: 'Test.', outside: false, byHand: true, depth: 0, ...more })

beforeAll(() => { seed(); startAi() })
beforeEach(async () => {
  await eventsSettled()
  db.delete(approvals).run(); db.delete(aiRuns).run(); db.delete(agents).run()
  saveAiSettings({ mode: 'signin', paused: false, monthlyCapUsd: 20, disclosure: '', problem: null })
})

describe('the face of an agent', () => {
  it('differs from the ones next to it and stays when others go', () => {
    const made = Array.from({ length: 12 }, () => make()), before = listAgents()
    before.forEach((a, i) => { for (const b of before.slice(Math.max(0, i - 3), i)) { expect(b.look.color).not.toBe(a.look.color); expect(b.look.face).not.toBe(a.look.face) } })
    for (const a of made.slice(0, 5)) deleteAgent(a.id)
    make()
    expect(listAgents().slice(0, 7).map(a => a.look)).toEqual(before.slice(5).map(a => a.look))
  })
  it('is the one you pick, without counting as a change to its job', async () => {
    const a = make(), was = getAgent(a.id).updatedAt, patch = (look: unknown) => app.request(`http://localhost:4747/api/ai/agents/${a.id}`, { method: 'PATCH', headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: JSON.stringify({ look }) }, { door: 'home' })
    expect(await (await patch({ color: 2, face: 7 })).json()).toMatchObject({ look: { color: 2, face: 7 } })
    expect((await patch({ color: LOOKS.colors, face: 0 })).status).toBe(400)
    make()
    expect([agentView(a.id).look, getAgent(a.id).updatedAt]).toEqual([{ color: 2, face: 7 }, was])
    expect(make({ look: { color: 4, face: 11 } }).look).toEqual({ color: 4, face: 11 })
  })
  it('is drawn in as many ways as there are to pick, asleep with its eyes shut and still for whoever wants no movement', () => {
    const draw = (face: number, mood?: 'working' | 'asleep') => renderToStaticMarkup(createElement(AgentFace, { look: { color: 0, face }, mood, light: true }))
    const all = Array.from({ length: LOOKS.faces }, (_, i) => draw(i))
    expect(new Set(all).size).toBe(LOOKS.faces)
    expect([all[0], draw(0, 'working'), draw(0, 'asleep')].map(x => x.includes('bg-success'))).toEqual([true, true, false])
    expect(all[0]).not.toContain('animate')
    expect(draw(0, 'working').match(/\S*animate-\S*/g)!.every(c => c.includes('motion-safe:'))).toBe(true)
  })
  it('sleeps when it is off or has used up its month, and never when it only works by hand', () => {
    const on = { enabled: true, trigger: { type: 'event' as const, event: 'customer_replied' as const } }, a = make(on)
    expect([a, { ...a, enabled: false }, { ...a, monthlyCapUsd: 1, spentThisMonthUsd: 1 }, make(), { ...a, working: true }].map(moodOf)).toEqual(['awake', 'asleep', 'asleep', 'awake', 'working'])
  })
})

describe('what it is doing and did last', () => {
  it('is at work until it is done, and then says what it did', async () => {
    let done!: () => void
    const wait = new Promise<void>(r => { done = r })
    useFakeModel(async () => { await wait; return { text: 'Looked at **three** things.' } })
    const a = make(), { finished } = start(a.id, person().id)
    expect(agentView(a.id)).toMatchObject({ working: true, latest: null })
    done(); await finished
    const after = agentView(a.id)
    expect(after).toMatchObject({ working: false, latest: { text: 'Looked at **three** things.', failed: false, contactName: 'Maya Chen' } })
    expect(lastWords(after)).toEqual({ text: 'Looked at three things.', note: 'Maya Chen, just now' })
  })
  it('leaves tests out and says when it went wrong', async () => {
    const a = make()
    says('Only a test.'); await start(a.id, null, { test: true }).finished
    expect(agentView(a.id).latest).toBeNull()
    useFakeModel(async () => { throw new Error('No answer from Claude.') }); await start(a.id).finished
    expect(agentView(a.id).latest).toMatchObject({ failed: true })
    expect(lastWords(agentView(a.id)).text).toMatch(/^That did not work\. ./)
  })
  it('does not go on about a yes it no longer waits for, and open screens hear of it', async () => {
    const a = make({ tools: [{ name: 'send_sms', mode: 'ask' }] }), c = person(), ask = async () => { says('It waits for your yes.', use => use('send_sms', { contactId: c.id, body: 'Hi' })); await start(a.id, c.id).finished; return listApprovals('pending')[0].id }
    deny(await ask()); await eventsSettled()
    expect(agentView(a.id).latest!.text).toBe('You skipped what it wanted to do.')
    const id = await ask()
    // Longer than changes are held together for, so the one at the start of it does not count.
    useFakeModel(async () => { await new Promise(r => setTimeout(r, 300)); return { text: 'Sent it.' } })
    let last: AgentView['latest'] = null
    const off = onChanged(topics => { if (topics.includes('agents')) last = agentView(a.id).latest })
    await approve(id); await eventsSettled()
    await vi.waitFor(() => expect(last?.text).toBe('Sent it.')); off()
    expect(agentView(a.id).working).toBe(false)
  })
  it('is named in the timeline of the person', async () => {
    const a = make({ tools: [{ name: 'create_task', mode: 'auto' }] }), c = person()
    says('Made a task.', use => use('create_task', { contactId: c.id, title: 'Call back' })); await start(a.id, c.id).finished
    expect(db.select().from(activities).where(eq(activities.contactId, c.id)).all().find(x => x.type === 'task_created')).toMatchObject({ actor: 'agent', meta: { agentId: a.id } })
  })
})

describe('its job in one sentence', () => {
  const job = (more: Partial<Parameters<typeof jobText>[0]>) => jobText({ trigger: { type: 'manual' }, scope: {}, tools: [{ name: 'send_sms', mode: 'ask' }], description: null, ...more })
  const replied = { type: 'event' as const, event: 'customer_replied' as const }
  it('says what sets it off and what it does', () => {
    expect([job({ trigger: replied }), job({ trigger: replied, scope: { channels: ['sms'] } }), job({ trigger: replied, tools: [] }), job({ trigger: replied, scope: { workflowIds: [] } }), job({})])
      .toEqual(['Answers new texts and emails', 'Answers new texts', 'Reads new texts and emails', 'Answers what people write back to your email campaigns', 'Works when you start it'])
    expect(job({ trigger: { type: 'event', event: 'appointment_status', filters: { match: 'all', conditions: [{ field: 'appointment.status', op: 'includes_any', value: ['no_show'] }] } } })).toBe('When an appointment is missed, it writes to them')
  })
  it('puts your own words first, with the time when they leave it out', () => {
    const schedule = { type: 'schedule' as const, schedule: { every: 'week' as const, day: 'mon' as const, time: '09:00' } }
    expect([job({ trigger: replied, description: 'Helps with billing.' }), job({ trigger: schedule, description: 'Reviews your pipeline.' }), job({ trigger: schedule, description: 'Every Monday it reviews your pipeline.' }), job({ trigger: schedule })])
      .toEqual(['Helps with billing.', 'Every Monday at 9:00 AM: reviews your pipeline.', 'Every Monday it reviews your pipeline.', 'Works every Monday at 9:00 AM'])
  })
})
