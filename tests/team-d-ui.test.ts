// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { MailboxView } from '../shared/campaigns'
import type { Me, MemberLite, SpeakerAnswer } from '../shared/team'
import type { ContactView, ConversationView, MessageView } from '../shared/types'

/** The message box with several people in the team: which mailbox, what is said about it, a colleague who was quicker, and naming one with @. */
const asked = vi.hoisted(() => ({ posts: [] as { path: string; body: any }[], answer: null as null | ((body: any) => unknown) }))
vi.mock('@/lib/api', async original => {
  const real = await original<typeof import('../web/src/lib/api')>()
  return { ...real, api: { get: () => new Promise(() => {}), patch: () => new Promise(() => {}), del: () => new Promise(() => {}), put: async () => ({}), post: async (path: string, body: any) => { asked.posts.push({ path, body }); return asked.answer?.(body) ?? { ...body, status: 'sent', files: [], createdAt: 1 } } } }
})
vi.mock('../web/src/features/ai/suggested-reply', () => ({ SuggestedReply: () => null })); vi.mock('../web/src/features/ai/waiting-draft', () => ({ WaitingDraft: () => null })); vi.mock('../web/src/features/files/file-picker', () => ({ FilePicker: () => null }))
vi.mock('../web/src/features/conversations/scheduled', () => ({ ScheduledStrip: () => null }))
const { queryClient } = await import('../web/src/lib/queries'), { ApiError } = await import('../web/src/lib/api'), { Composer } = await import('../web/src/features/conversations/composer'), { getDraft, setDraft, EMPTY, patchDraft } = await import('../web/src/features/conversations/drafts'), { stillNamed, typedName } = await import('../web/src/features/conversations/mention')

let root: Root
beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })
  Element.prototype.scrollIntoView = () => {}
})
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; asked.posts.length = 0; asked.answer = null; queryClient.clear(); setDraft('c1', EMPTY) })

const lite = (id: string, name: string) => ({ id, name, color: '#7C3AED', photoId: null, status: 'active' as const, away: false, awayUntil: null })
const team = [lite('kim', 'Kim Lee'), lite('owner', 'Sam Rivera'), lite('lee', 'Lee Novak')]
const box = (id: string, email: string, memberId: string | null, more = {}) => ({ id, email, memberId, othersSend: false, connected: true, addresses: [email], signature: null, ...more }) as unknown as MailboxView
const contact = { id: 'c1', name: 'Maya Chen', firstName: 'Maya', phone: '+14155550120', additionalPhones: [], email: 'maya@else.test', additionalEmails: [], dnd: {}, custom: {}, tags: [], sample: false } as unknown as ContactView
const last = { id: 'm1', contactId: 'c1', channel: 'sms', direction: 'in', status: 'received', fromAddress: '+14155550120' } as MessageView
async function show(speaker: SpeakerAnswer, { alone = false, boxes = [box('main', 'sam@acme.test', 'owner'), box('k', 'kim@acme.test', 'kim'), box('i', 'info@acme.test', null)], channel = 'email' as 'email' | 'sms' | 'comment', role = 'member' } = {}) {
  queryClient.setQueryData(['me'], { ...team[0], role, sees: 'all', alone, team: alone ? [] : team, rights: { give: true } } as unknown as Me)
  queryClient.setQueryData(['connections'], { phone: { connected: false, numbers: [] }, google: { connected: true, email: 'sam@acme.test' } })
  queryClient.setQueryData(['settings', 'account'], { practiceMode: false, emailSignature: 'Sam' }); queryClient.setQueryData(['prefs'], {}); queryClient.setQueryData(['mailboxes', 'list'], boxes)
  const of = boxes.map(m => `${m.id}${m.memberId ?? ''}${m.othersSend}${m.connected}`).join()
  for (const picked of [null, 'main', 'i']) queryClient.setQueryData(['messages', 'speaker', 'c1', 'email', null, picked, of], picked ? { memberId: 'kim', mailboxId: picked, name: 'Kim', signature: '', note: null } : speaker)
  patchDraft('c1', { channel, reply: null })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await thread([last], channel)
}
/** What is in the conversation right now. */
const thread = (messages: MessageView[], lastChannel = 'sms') => act(async () => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, createElement(Composer, { contact, conversation: { lastChannel, contact } as ConversationView, messages })))))
/** A number to text from, for Kim. */
async function withNumber() {
  queryClient.setQueryData(['connections'], { phone: { connected: true, numbers: [{ number: '+14155550100', label: null, sms: true, voice: true, problem: null }] }, google: { connected: true } })
  queryClient.setQueryData(['messages', 'speaker', 'c1', 'sms', null, null, '+14155550100'], { memberId: 'kim', number: '+14155550100', name: 'Kim', signature: '', note: null })
  await act(async () => { await new Promise(r => setTimeout(r, 50)) })
}
const text = () => document.body.textContent!, button = (name: string) => [...document.querySelectorAll('button')].find(b => b.textContent!.includes(name))!
const press = (el: Element) => act(async () => { (el as HTMLElement).click(); await new Promise(r => setTimeout(r, 20)) })
const own: SpeakerAnswer = { memberId: 'kim', mailboxId: 'k', name: 'Kim', signature: 'Kim at Acme', note: null }

describe('the message box of a teammate', () => {
  it('says whose mailbox it is, and that they wrote to another one, with the way to answer from there', async () => {
    await show({ ...own, theirs: 'i' })
    expect(text()).toContain('your mailbox'); expect(text()).toContain('Maya wrote to info@acme.test. Answer from that one'); expect(text()).toContain('Your signature is added')
    await press(button('Answer from that one'))
    expect(getDraft('c1').from).toBe('i'); expect(text()).not.toContain('Maya wrote to')
  })
  it('names one that only a colleague may use without offering it', async () => {
    await show({ ...own, theirs: 'main' })
    expect(text()).toContain('Maya wrote to sam@acme.test.'); expect(button('Answer from that one')).toBeUndefined()
  })
  it('says before anybody types that there is nothing to send from, and where to change that', async () => {
    await show({ nothing: 'You have no mailbox yet.' }, { boxes: [box('main', 'sam@acme.test', 'owner')] })
    expect(text()).toContain('You have no mailbox yet.'); expect(document.querySelector('a[href="/settings/profile#connections"]')!.textContent).toBe('Connect yours')
    expect(button('Send')).toBeUndefined(); expect(button("Use the team's")).toBeUndefined()
  })
  it('is what it always was while somebody works alone', async () => {
    await show(own, { alone: true, boxes: [box('main', 'sam@acme.test', null)] })
    for (const said of ['your mailbox', 'wrote to', 'no mailbox']) expect(text()).not.toContain(said)
  })
})
describe('a comment in a team', () => {
  const area = () => document.querySelector('textarea')!
  const type = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area(), value); area().setSelectionRange(value.length, value.length); area().dispatchEvent(new Event('input', { bubbles: true })) })
  const key = (k: string) => act(async () => { area().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); await new Promise(r => setTimeout(r, 20)) })
  it('names somebody with @, the cursor right behind the name, and asks before anybody is let in', async () => {
    await show(own, { channel: 'comment' })
    expect(text()).toContain('Only your team sees this')
    await type('Can you, @le')
    expect([...document.querySelectorAll('[role=option]')].map(o => o.textContent)).toEqual(['LNLee Novak'])
    await key('Enter')
    expect([area().value, area().selectionStart, asked.posts.length]).toEqual(['Can you, @Lee ', 14, 0])
    asked.answer = body => { if (body.channel && !body.again) throw new ApiError('Lee Novak does not see Maya Chen.', 'not_seen', { ids: ['lee'] }) }
    await key('Enter')
    expect(asked.posts.at(-1)).toMatchObject({ path: '/messages', body: { channel: 'comment', mentionIds: ['lee'] } })
    expect(getDraft('c1').text).toBe('Can you, @Lee '); expect(text()).toContain('Lee does not see Maya, and will not hear of this.')
    await press(button('Let Lee see Maya'))
    expect(asked.posts.slice(-2).map(p => [p.path, p.body.ids ?? p.body.again])).toEqual([['/contacts/c1/followers', ['lee']], ['/messages', true]])
    expect(getDraft('c1').text).toBe('')
  })
  it('keeps what was written when a colleague was quicker, and sends it only when told to', async () => {
    await show(own, { channel: 'sms' })
    await withNumber(); await type('It is 20 a month')
    asked.answer = body => { if (!body.again) throw new ApiError('Lee Novak answered 20 seconds ago.', 'answered', { by: 'lee', at: 1 }) }
    await press(button('Send'))
    expect(asked.posts.at(-1)!.body).toMatchObject({ seenId: 'm1', body: 'It is 20 a month' }); expect(area().value).toBe('It is 20 a month'); expect(text()).toContain('Lee Novak answered 20 seconds ago.')
    await press(button('Send anyway'))
    expect(asked.posts.at(-1)!.body).toMatchObject({ again: true, body: 'It is 20 a month' }); expect(area().value).toBe('')
  })
  it('also asks when the answer of a colleague is on screen by the time you send, because you began to write before it', async () => {
    await show(own, { channel: 'sms' }); await withNumber()
    const lees = { ...last, id: 'm2', direction: 'out', status: 'sent', source: 'me', memberId: 'lee', body: 'It is 25 a month' } as MessageView
    asked.answer = body => { if (!body.again && body.seenId !== 'm2') throw new ApiError('Lee Novak answered 4 seconds ago.', 'answered', { by: 'lee', at: 1 }) }
    await type('It is'); await thread([last, lees]); await type('It is 20 a month'); await press(button('Send'))
    expect(asked.posts.at(-1)!.body.seenId).toBe('m1'); expect(text()).toContain('Lee Novak answered 4 seconds ago.'); expect(area().value).toBe('It is 20 a month')
    // Now it was read, so the same words may go.
    await press(button('Look first')); await type('Lee is right, it is 25'); await press(button('Send'))
    expect(asked.posts.at(-1)!.body.seenId).toBe('m2'); expect(area().value).toBe('')
    // And the next one is about what is there when it is begun.
    await type('Anything else?'); await press(button('Send'))
    expect(asked.posts.at(-1)!.body.seenId).toBe('m2')
  })
  it('only means whoever is still named in it', () => {
    expect([typedName('Hi @ki', 6), typedName('kim@ex', 6), typedName('@', 1), typedName('Hi @Kim there', 13)]).toEqual(['ki', undefined, '', undefined])
    const mate = (id: string, name: string, status = 'active') => ({ id, name, status }) as MemberLite, team = [mate('owner', 'Sam Ray'), mate('kim', 'Kim Lee'), mate('lee', 'Lee Novák'), mate('ana', 'Ana Lee', 'left')]
    const named = (text: string, picked: string[] = []) => stillNamed(picked, text, { team, callIt: id => (id === 'owner' ? 'You' : team.find(p => p.id === id)!.name.split(' ')[0]) })
    expect([named('Ask @Lee', ['lee', 'kim']), named('ask @lee novak, please'), named('@Kim (@Lee)'), named('@Leeds, info@lee.example and @Ana')]).toEqual([['lee'], ['lee'], ['kim', 'lee'], []])
  })
})
