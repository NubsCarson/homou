import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentView, saveAgent } from '../server/ai/agents.ts'
import { getTool } from '../server/ai/all-tools.ts'
import { startChat } from '../server/ai/chat.ts'
import { saveAiSettings, useFakeModel } from '../server/ai/client.ts'
import { startAi } from '../server/ai/index.ts'
import { ClaudeProblem } from '../server/ai/models.ts'
import { useTool, type Session } from '../server/ai/loop.ts'
import { app } from '../server/app.ts'
import { aiRuns, db, messages, notifications } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled } from '../server/lib/bus.ts'
import { AppError } from '../server/lib/errors.ts'
import { setAccount, setSetting } from '../server/lib/settings.ts'
import { inAccount, patchState } from '../server/providers/google-auth.ts'
import { emailProvider } from '../server/providers/index.ts'
import { saveState } from '../server/providers/twilio-api.ts'
import { listCalendars, updateCalendar } from '../server/services/calendars.ts'
import { createContact } from '../server/services/contacts.ts'
import { needStates } from '../server/services/needs.ts'
import { saveWidget } from '../server/services/widget.ts'
import { NEEDS, needText } from '../shared/needs.ts'
import { lastWords } from '../web/src/features/ai/agent-text'
import { asked, askForError } from '../web/src/features/needs/ask'

const call = async (method: string, path: string, body?: unknown) => { const res = await app.request(`http://localhost:4747/api${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, { door: 'home' }); return { status: res.status, body: await res.json() } }
const problem = (fn: () => unknown) => { try { fn() } catch (err) { return err as AppError } throw new Error('It worked') }
let n = 0
const lead = (firstName: string) => createContact({ firstName, type: 'lead', email: `${firstName.toLowerCase()}${++n}@example.com` })

beforeAll(() => { seed(); startAi() })
afterEach(() => { asked.set(null); vi.unstubAllGlobals() })
afterAll(() => useFakeModel(null))

describe('an agent without an AI', () => {
  const answered: string[] = []
  let id = ''
  const missed = () => agentView(id).missed.map(p => p.name)
  const told = () => db.select().from(notifications).all().filter(x => /waiting for AI/.test(x.title))
  beforeEach(async () => {
    saveAiSettings({ mode: null, problem: null })
    answered.length = 0
    useFakeModel(async req => { answered.push(req.prompt); return { text: 'Looked at it.', data: undefined } })
    db.delete(aiRuns).run(); db.delete(notifications).run()
    id = saveAgent(null, { name: 'Welcome', instructions: 'Say hello.', tools: [], trigger: { type: 'event', event: 'contact_created' }, enabled: true } as never).id
  })
  afterEach(() => { saveAgent(id, { enabled: false } as never) })

  it('keeps who came, and tells you once', async () => {
    lead('Nora'); lead('Omar')
    await eventsSettled()
    expect(missed()).toEqual(['Nora', 'Omar'])
    expect(told()).toMatchObject([{ title: 'Welcome is waiting for AI', link: `/agents/${id}`, body: expect.stringContaining('Nora') }])
    expect(lastWords({ ...agentView(id), waits: true }).text).toBe('2 people came by, and I need an AI to look at them.')
    expect(lastWords({ ...agentView(id), waits: false }).text).toMatch(/Shall I look at them now/)
    expect(lastWords({ ...agentView(id), missed: [], waits: true }).text).toBe('I start as soon as an AI is connected.')
  })
  it('looks at them after all once you say so, and knows that it is late', async () => {
    lead('Nora'); lead('Omar')
    await eventsSettled()
    expect((await call('POST', `/ai/agents/${id}/missed`, { look: true })).body).toMatchObject({ code: 'not_connected', data: 'claude' })
    saveAiSettings({ mode: 'key' })
    expect(missed()).toHaveLength(2)
    expect((await call('POST', `/ai/agents/${id}/missed`, { look: true })).status).toBe(200)
    await vi.waitFor(() => expect(answered).toHaveLength(2))
    expect(answered[0]).toMatch(/This contact was just added\. That was on .* so you come late/)
    await vi.waitFor(() => expect(missed()).toEqual([]))
  })
  it('leaves out whoever you wrote to yourself, and everybody when you say so', async () => {
    const nora = lead('Nora')
    lead('Omar')
    await eventsSettled()
    db.insert(messages).values({ contactId: nora.id, conversationId: (await call('GET', `/contacts/${nora.id}/conversation`)).body.id, channel: 'email', direction: 'out', source: 'me', status: 'sent', body: 'Hi Nora', createdAt: Date.now() + 1_000 } as never).run()
    expect(missed()).toEqual(['Omar'])
    await call('POST', `/ai/agents/${id}/missed`, { look: false })
    expect(missed()).toEqual([])
    await new Promise(r => setTimeout(r, 5))
    lead('Pia')
    await eventsSettled()
    expect(missed()).toEqual(['Pia'])
  })
  it('keeps who came while the AI did not answer, also when it still does not', async () => {
    saveAiSettings({ mode: 'signin' })
    const out = () => useFakeModel(async () => { throw new ClaudeProblem('signin', 'Your sign-in has ended.') })
    out(); lead('Quin')
    await eventsSettled(); await vi.waitFor(() => expect(missed()).toEqual(['Quin']))
    useFakeModel(async () => { throw new ClaudeProblem('plan_limit', 'You have reached the limit of your plan for now.', Date.now() + 60_000) })
    lead('Rosa')
    await eventsSettled(); await vi.waitFor(() => expect(missed()).toEqual(['Quin', 'Rosa']))
    // Looked at too soon: nobody gets lost, and it does not try the whole list in vain.
    saveAiSettings({ problem: null }); out()
    const before = db.select().from(aiRuns).all().length
    await call('POST', `/ai/agents/${id}/missed`, { look: true })
    await vi.waitFor(() => expect(db.select().from(aiRuns).all().filter(r => r.status === 'failed')).toHaveLength(3))
    await new Promise(r => setTimeout(r, 50))
    expect([missed().toSorted(), db.select().from(aiRuns).all().length - before]).toEqual([['Quin', 'Rosa'], 1])
    useFakeModel(async req => { answered.push(req.prompt); return { text: 'Looked at it.', data: undefined } })
    await call('POST', `/ai/agents/${id}/missed`, { look: true })
    await vi.waitFor(() => expect(missed()).toEqual([]))
    expect(answered).toHaveLength(2)
    for (const said of answered) expect(said.match(/That was on/g)).toHaveLength(1)
    // What failed for another reason is not put on the list.
    useFakeModel(async () => { throw new Error('broken') })
    lead('Sven')
    await eventsSettled()
    await vi.waitFor(() => expect(db.select().from(aiRuns).all().filter(r => r.status === 'failed')).toHaveLength(4))
    expect(missed()).toEqual([])
  })
})

describe('Twilio without a number', () => {
  it('is half way, and the next step is the number', () => {
    expect(needStates().phone).toBe('off')
    setSetting('practice_mode', false)
    saveState({ accountSid: `AC${'a'.repeat(32)}`, accountName: 'Robin Studio', lines: [] } as never)
    expect(needStates().phone).toBe('soon')
    expect(NEEDS.phone.next.to).toBe('/settings/phone')
  })
})

describe('what the server says is missing', () => {
  it('leads to the mailboxes when the one a message goes out from is gone', () => {
    const err = problem(() => emailProvider({ sample: false }, 'gone'))
    expect(err).toMatchObject({ code: 'not_connected', data: { need: 'email', link: '/workflows?tab=mailboxes' }, message: expect.stringMatching(/not connected any more/) })
    vi.stubGlobal('location', { pathname: '/conversations' })
    expect(askForError(err)).toBe(true)
    expect(asked.get()).toEqual({ name: 'email', to: '/workflows?tab=mailboxes', why: err.message })
  })
  it('opens that mailbox when it is still there and only signed out', () => {
    inAccount('sales', () => patchState({ email: 'sales@example.com' }))
    expect(problem(() => emailProvider({ sample: false }, 'sales'))).toMatchObject({ data: { need: 'email', link: '/workflows?tab=mailboxes&box=sales' } })
  })
  it('names the detail of your business the website chat waits for', () => {
    expect(problem(() => saveWidget({ on: true }))).toMatchObject({ code: 'not_set_up', data: 'business_name' })
    setAccount({ businessName: 'Acme' })
    expect(problem(() => saveWidget({ on: true }))).toMatchObject({ code: 'not_set_up', data: 'your_email' })
    setAccount({ ownerEmail: 'name@example.com' })
    expect(saveWidget({ on: true }).settings.on).toBe(true)
  })
})

describe('Ask AI, asked for something that is not there', () => {
  const session = (agentId: string | null) => { const run = db.insert(aiRuns).values({ kind: agentId ? 'agent' : 'assistant' }).returning().get(); return { runId: run.id, agentId, contactId: null, outside: false, depth: 0, test: false, tools: agentId ? [{ name: 'get_booking_link', mode: 'auto' }] : null, ownerAsked: true, model: 'smart', maxSteps: 5, system: '', prompt: '' } as unknown as Session }
  it('hears why, what it costs and the link for the booking link, and its agents only that there is none', async () => {
    const cal = listCalendars().find(c => c.active)!, tool = getTool('get_booking_link')
    expect([tool.available!(null), tool.available!('some-agent')]).toEqual([true, false])
    for (const c of listCalendars()) updateCalendar(c.id, { booking: { ...c.booking, on: false } as never })
    expect((await useTool(session(null), tool, {})).text).toMatch(/every booking page is still off.*\[Calendar\]\(\/calendar\)/)
    updateCalendar(cal.id, { booking: { ...cal.booking, on: true } as never })
    const said = await useTool(session(null), tool, {})
    expect(said).toMatchObject({ failed: true, text: expect.stringContaining(needText('booking_links')) })
    for (const part of [NEEDS.cloud.why, 'Costs: Free to start.', '[Connect Cloudflare](/settings/connections#cloud)']) expect(said.text).toContain(part)
    // Those can end up in front of a customer.
    const agent = await useTool(session('some-agent'), tool, { calendarId: cal.id })
    expect(agent.failed).toBe(true)
    expect(agent.text).not.toMatch(/Cloudflare|settings/)
  })
  it('starts every chat knowing what is missing and where to connect it', async () => {
    const heard: string[] = []
    saveAiSettings({ mode: 'key' })
    useFakeModel(async req => { heard.push(req.prompt, req.system); return { text: 'Booking links need Cloudflare.', data: undefined } })
    await startChat({ message: 'Send Maya my booking link' }).finished
    // Twilio was connected above, so only a number is missing there.
    for (const { action, to } of [NEEDS.phone.next, NEEDS.google, NEEDS.cloud]) expect(heard[0]).toContain(`[${action}](${to})`)
    expect(heard[1]).toMatch(/not connected or set up yet, say so in one sentence with the reason/)
  })
  it('keeps the screen short: only the error itself is written down', async () => {
    const s = session(null)
    await useTool(s, getTool('get_booking_link'), {})
    const [step] = db.select().from(aiRuns).where(eq(aiRuns.id, s.runId)).get()!.steps
    expect(step).toMatchObject({ status: 'failed', result: needText('booking_links') })
  })
})
