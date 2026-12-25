import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { draftAgent } from '../server/ai/agents.ts'
import { approvalView, approve, requestApproval } from '../server/ai/approvals.ts'
import { saveAiSettings, useFakeModel } from '../server/ai/client.ts'
import { seed } from '../server/db/seed.ts'
import { createContact } from '../server/services/contacts.ts'
import type { AiStep } from '../shared/types.ts'
import { ActionEditor, shortAction } from '../web/src/features/ai/action-view'
import { scheduleText, triggerText } from '../web/src/features/ai/agent-text'
import { streamChat } from '../web/src/features/ai/data'
import { Markdown } from '../web/src/features/ai/markdown'
import { allSkipped, groupText, stepText } from '../web/src/features/ai/steps'
import { groupThreads } from '../web/src/features/chat/group'
import { NO_NAMES } from '../web/src/features/workflows/describe'

// The email parts need a browser as soon as they load, and nothing here shows an email.
vi.mock('../web/src/features/conversations/data', () => ({ plainText: String }))
vi.mock('../web/src/features/conversations/email-body', () => ({ EmailBody: () => null }))
vi.mock('../web/src/features/conversations/email-editor', () => ({ EmailEditor: () => null }))

const html = (text: string, writing = false) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Markdown, { text, writing })))

describe('what AI writes is shown safely', () => {
  it('draws lists, bold and links inside the app', () => {
    const out = html('**Two** people:\n- [Maya Chen](/contacts/1) & co\n- Tom')
    expect(out).toContain('<strong class="font-semibold">Two</strong>')
    expect(out).toMatch(/<a [^>]*href="\/contacts\/1"[^>]*>Maya Chen<\/a> &amp; co/)
  })
  it('never makes elements from tags, loads pictures or keeps links that run code', () => {
    const out = html('<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n![secret](https://evil.example/?q=1) [a](javascript:alert(1)) [b](//evil.example) [c](data:text/html,x)')
    expect(out).not.toMatch(/<(img|script)/)
    expect(out).not.toMatch(/<a /)
    expect(out).toContain('&lt;script&gt;')
  })
  it('says where a link outside the app really goes', () => expect(html('[your bank](https://evil.example/login)')).toContain('(evil.example)'))
  it('hides marks that are only half there while it is being written', () => {
    for (const [half, whole] of [['Ask [Maya Chen](/cont', 'Ask Maya Chen'], ['Ask [Maya', 'Ask Maya'], ['This is **very imp', 'This is **very imp**'], ['This is **', 'This is '], ['Run `npm st', 'Run `npm st`'], ['Prices:\n\n| Name | Price |', 'Prices:'], ['Prices:\n\n| Name | Price |\n|---|-', 'Prices:'], ['Steps\n\n1. One\n2.', 'Steps\n\n1. One'], ['Steps\n\n##', 'Steps'], ['```ts\nlet a = `x\n``', '```ts\nlet a = `x']]) expect(html(half, true)).toBe(html(whole))
    // Inside code and once it is finished, everything is meant as it is.
    expect(html('```\n**a [b\n', true)).toContain('**a [b')
    expect(html('Two ** stars')).toContain('**')
  })
  it('gives code a name and a copy button', () => { const out = html('```ts\nconst a = 1 < 2\n```'); expect(out).toContain('const a = 1 &lt; 2'); expect(out).toContain('aria-label="Copy code"') })
})

describe('steps and actions in plain words', () => {
  const step = (name: string, label: string, result: string, more: Partial<Extract<AiStep, { type: 'tool' }>> = {}) => stepText({ type: 'tool', name, label, input: {}, result, status: 'done', at: 0, ...more })
  it('says what was looked up, done, held and skipped', () => {
    expect(step('find_opportunities', 'Find opportunities', '12 found, $4,000 in total.', { input: { status: 'open' } })).toBe('Looked up 12 open opportunities')
    expect(step('add_tag', 'Tag Maya with "vip"', 'Tagged with "vip"')).toBe('Tagged Maya with "vip"')
    expect(step('send_sms', 'Text Maya: Hi: there', 'x', { status: 'waiting' })).toBe('Wants to text Maya')
    expect(step('send_sms', 'Text Maya: Hi', 'You said no', { status: 'failed' })).toBe('Skipped: text Maya')
    expect(step('send_email', 'Email Maya, "Hello": Hi', 'Test run, so nothing happened. You would be asked first: Email Maya, "Hello": Hi')).toBe('Would email Maya')
    expect(step('send_email', 'Email Maya, "Hello": Hi', 'Not sent yet. No connection to Google. This email goes out by itself once you are back online.')).toBe('Will email Maya later')
  })
  it('sums up steps in a row in one line', () => {
    const s = (name: string, label: string, status: 'done' | 'failed' = 'done') => ({ type: 'tool' as const, name, label, input: {}, result: 'x', status, at: 0 })
    const looked = [s('get_contact', 'Read Maya'), s('get_today', 'Look at today')]
    expect([groupText(looked), groupText(looked, true), groupText([...looked, s('add_tag', 'Tag Maya with "vip"')]), groupText([s('add_tag', 'Tag Maya'), s('save_tag', 'Make the tag "x"'), s('get_contact', 'Read Tom', 'failed')])])
      .toEqual(['Looked at 2 things', 'Looked at today', 'Tagged Maya with "vip"', 'Did 2 things, 1 did not work'])
  })
  it('groups past chats by day, pinned ones first', () => {
    const now = new Date(2026, 5, 10, 9).getTime(), row = (id: string, daysAgo: number, pinned = false) => ({ id, title: id, pinned, updatedAt: now - daysAgo * 86_400_000, state: null })
    expect(groupThreads([row('p', 90, true), row('a', 0), row('b', 1), row('c', 6), row('d', 8)], now).map(g => [g.label, g.rows.map(r => r.id).join()])).toEqual([['Pinned', 'p'], ['Today', 'a'], ['Yesterday', 'b'], ['Last 7 days', 'c'], ['Older', 'd']])
  })
  it('keeps chips short', () => {
    expect(shortAction({ tool: 'create_task', label: '', args: { title: 'Send quote' } }, [])).toBe('Add task: send quote')
    expect(shortAction({ tool: 'update_opportunity', label: '', args: { opportunityId: '1', stageId: 'Demo booked' } }, [])).toBe('Move to Demo booked')
    expect(shortAction({ tool: 'update_contact', label: '', args: { contactId: '1', email: 'a@b.test' } }, [])).toBe('Save email: a@b.test')
  })
  it('knows when nothing it asked for was allowed', () => {
    const asked = (result: string): AiStep => ({ type: 'tool', name: 'send_sms', label: '', input: {}, result, status: 'failed', approvalId: '1', at: 0 })
    expect(allSkipped([asked('You said no')])).toBe(true)
    expect(allSkipped([asked('You said no'), asked('Sent')])).toBe(false)
    expect(allSkipped([])).toBe(false)
  })
  it('reads triggers out loud', () => {
    expect(scheduleText({ every: 'week', day: 'mon', time: '08:00' })).toBe('Every Monday at 8:00 AM')
    expect(scheduleText({ every: 'month', dayOfMonth: 22 })).toBe('On the 22nd of each month at 9:00 AM')
    expect(triggerText({ type: 'event', event: 'contact_created', filters: { match: 'all', conditions: [{ field: 'contact.type', op: 'includes_any', value: ['lead'] }] } }, { ...NO_NAMES, field: () => ({ path: 'contact.type', label: 'Type', kind: 'select', options: [{ value: 'lead', label: 'Lead' }] }) })).toBe('When a new contact is added, only if type is Lead')
    expect(triggerText({ type: 'event', event: 'appointment_status', filters: { match: 'all', conditions: [{ field: 'appointment.status', op: 'includes_any', value: ['no_show', 'cancelled'] }] } })).toBe('When an appointment is missed or cancelled')
  })
})

describe('reading an answer as it is written', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  const answer = (chunks: string[]) => vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(x)); c.close() } })))
  const on = () => { const seen: unknown[] = []; return { seen, onStart: (x: unknown) => seen.push(x), onText: (x: string) => seen.push(x), onStep: (x: unknown) => seen.push(x), onOpen: (x: string) => seen.push(x) } }
  it('puts split pieces back together and returns the finished run', async () => {
    answer(['event: start\ndata: {"runId":"r","threadId":"t"}\n\nevent: te', 'xt\ndata: {"delta":"Hel"}\n\nevent: text\nda', 'ta: {"delta":"lo"}\n\nevent: open\ndata: {"path":"/tasks"}\n\nevent: done\ndata: {"id":"r"}\n\n'])
    const o = on()
    expect(await streamChat({ threadId: null, message: 'x', context: { path: '/' } }, o)).toEqual({ id: 'r' })
    expect(o.seen).toEqual([{ runId: 'r', threadId: 't' }, 'Hel', 'lo', '/tasks'])
  })
  it('fails when the server says so, and when it goes away halfway', async () => {
    answer(['event: error\ndata: {"error":"Stopped","code":"stopped"}\n\n'])
    await expect(streamChat({ threadId: null, message: 'x', context: { path: '/' } }, on())).rejects.toMatchObject({ message: 'Stopped', code: 'stopped' })
    answer(['event: text\ndata: {"delta":"Hel"}\n\n'])
    await expect(streamChat({ threadId: null, message: 'x', context: { path: '/' } }, on())).rejects.toMatchObject({ code: 'offline' })
  })
})

describe('approving in practice mode', () => {
  beforeAll(() => { seed() })
  it('does not claim that a practice text was sent', async () => {
    const c = createContact({ name: 'Maya Chen', phone: '+14155550199' })
    const { id } = requestApproval({ tool: 'send_sms', args: { contactId: c.id, body: 'Hi' }, title: 'Text Maya', contactId: c.id })
    await approve(id)
    expect(approvalView(id)).toMatchObject({ status: 'approved', result: expect.stringMatching(/^Practice/) })
  })
})

describe('changing what AI wants to do', () => {
  it('keeps the message box when everything in it is deleted', () => {
    const call = (args: Record<string, unknown>) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(ActionEditor, { call: { tool: 'send_sms', title: '', args }, from: { contactId: '1', body: 'Hi' }, onChange: () => {} })))
    expect(call({ contactId: '1', body: '' })).toContain('<textarea')
  })
})

describe('an agent written from a sentence', () => {
  afterEach(() => { useFakeModel(null); saveAiSettings({ mode: null }) })
  it('only starts for the kind of appointment that was asked for', async () => {
    saveAiSettings({ mode: 'signin' })
    const draft = { name: 'No-show', description: '', instructions: 'Text them.', tools: ['send_sms'], starts: 'event', event: 'appointment_status', only: ['no_show', 'won'], every: 'day', time: '09:00', day: 'mon', dayOfMonth: 1, weekdaysOnly: false }
    useFakeModel(async () => ({ text: '', data: draft }))
    expect((await draftAgent('when someone misses their appointment')).trigger).toEqual({ type: 'event', event: 'appointment_status', filters: { match: 'all', conditions: [{ field: 'appointment.status', op: 'includes_any', value: ['no_show'] }] } })
    useFakeModel(async () => ({ text: '', data: { ...draft, event: 'contact_created' } }))
    expect((await draftAgent('new leads')).trigger).toEqual({ type: 'event', event: 'contact_created' })
  })
})
