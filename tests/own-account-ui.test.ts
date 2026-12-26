// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { MailboxView } from '../shared/campaigns'
import { CONNECTIONS, MY_ACCOUNT, type ConnectionKey } from '../shared/connections'
import type { Me } from '../shared/team'

/** Where one's own account stands on screen, the question right after connecting, and what the inbox and the switch say. */
const patched = vi.hoisted(() => [] as { path: string; body: any }[])
vi.mock('@/lib/api', async original => ({ ...await original<object>(), api: { get: () => new Promise(() => {}), put: async () => ({}), post: async () => ({}), del: async () => ({}), patch: async (path: string, body: any) => { patched.push({ path, body }); return new Promise(() => {}) } } }))
const { queryClient } = await import('../web/src/lib/queries'), { GoogleSettings } = await import('../web/src/features/settings/google'), { ProfileSettings } = await import('../web/src/features/settings/profile'), { BusinessSettings } = await import('../web/src/features/settings/business')
const { sectionsFor } = await import('../web/src/features/settings/sections'), { AskWhose, ComesIn } = await import('../web/src/features/mailboxes/whose-mail'), { offText, stateOf } = await import('../web/src/features/mailboxes/mailbox-state'), { WaitingNotes, WayBack } = await import('../web/src/features/needs/line'), { setTrip } = await import('../web/src/features/needs/ask'), { ConnectCards } = await import('../web/src/features/setup/connect'), { MessageItem } = await import('../web/src/features/conversations/message-item')

let root: Root
beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })
  Element.prototype.scrollIntoView = () => {}
})
afterEach(async () => { await act(async () => root?.unmount()); document.body.innerHTML = ''; patched.length = 0; queryClient.clear() })

const box = (id: string, more: Partial<MailboxView> = {}) => ({ id, email: `${id}@example.com`, memberId: null, othersSend: false, connected: true, main: false, problem: null, fix: null, endsAt: null, syncMail: true, newContactsFromMail: false, asksWhose: false, syncCalendar: false, calendarAllowed: true, importing: false, paused: false, pausedReason: null, tags: [], automations: 0, addresses: [], lastSyncAt: 1, ...more }) as unknown as MailboxView
const person = (more: Partial<Me> = {}) => ({ id: 'owner', name: 'Robin Reed', email: 'robin@example.com', phone: null, title: null, signature: '', role: 'owner', alone: true, online: false, lookingAs: null, team: [], rights: {}, daysOff: [], notices: {}, hasPassword: false, awayUntil: null, mailboxId: null, ...more }) as unknown as Me
const lite = (id: string, name: string) => ({ id, name, color: '#7C3AED', photoId: null, status: 'active' as const, away: false, awayUntil: null })
async function show(what: ReactElement, { me = person(), boxes = [] as MailboxView[], ready = true, published = null as boolean | null } = {}) {
  queryClient.setQueryData(['me'], me); queryClient.setQueryData(['prefs'], {}); queryClient.setQueryData(['mailboxes', 'list'], boxes); queryClient.setQueryData(['settings', 'account'], { businessName: 'Acme', website: '', address: '', timezone: 'UTC', currency: 'USD', aboutBusiness: '', aiVoice: '' })
  queryClient.setQueryData(['google', 'status'], { connected: boxes.length > 0, email: null, signatureFromCrm: true, inviteGuests: false, syncCalendar: false, teamUri: null, app: { ready, clientId: ready ? '1-a.apps.googleusercontent.com' : null, personal: false, redirectUri: 'http://localhost:4747/api/google/callback', done: { app: ready, address: ready || null, apis: null, published } } })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, what))))
}
const text = () => document.body.textContent!, link = (name: string) => [...document.querySelectorAll('a')].find(a => a.textContent === name)?.getAttribute('href')
const press = (name: RegExp) => act(async () => { [...document.querySelectorAll<HTMLElement>('button')].find(b => name.test(b.textContent!))!.click(); await new Promise(r => setTimeout(r, 20)) })

describe('My profile of somebody alone', () => {
  it('is in the menu, with what is about them and nothing of a team', async () => {
    expect(sectionsFor(person())[0]).toMatchObject({ key: 'profile', description: 'Your name and signature, and your own email and calendar.' })
    await show(createElement(ProfileSettings))
    for (const said of ['Name', 'Signature', 'My email and calendar']) expect(text()).toContain(said)
    for (const said of ['Title', 'Working hours', 'Notices', 'Signing in', 'teammates', 'Nobody else']) expect(text()).not.toContain(said)
  })
  it('has it alone: Your business says nothing about them any more', async () => {
    await show(createElement(BusinessSettings))
    expect(text()).toContain('Business name'); for (const said of ['Your name', 'Phone', 'signature']) expect(text()).not.toContain(said)
  })
  it('leads to the Google app while there is none, and asks for the account after that', async () => {
    await show(createElement(ProfileSettings), { ready: false })
    expect(link('Set up Google')).toBe('/settings/connections#google'); expect(text()).not.toContain('Connect Google')
    await act(async () => root.unmount()); document.body.innerHTML = ''
    await show(createElement(ProfileSettings))
    expect(text()).toContain('Google warns that it has not checked this app'); expect([...document.querySelectorAll('button')].some(b => b.textContent === 'Connect Google')).toBe(true)
  })
  it('shows their own accounts, and the shared ones only on the card of Google', async () => {
    const boxes = [box('robin', { main: true, syncCalendar: true }), box('home', { memberId: 'owner' }), box('info'), box('sales', { shared: true, syncCalendar: true })]
    await show(createElement(ProfileSettings), { boxes }); expect(text()).toContain('home@example.com'); for (const shared of ['info', 'sales']) expect(text()).not.toContain(`${shared}@example.com`)
    await act(async () => root.unmount()); document.body.innerHTML = ''
    await show(createElement(GoogleSettings), { boxes })
    expect(text()).toContain('robin@example.com and home@example.com. You change it under My profile.'); expect(link('Open My profile')).toBe(MY_ACCOUNT)
    for (const shared of ['info', 'sales']) expect([...document.querySelectorAll('section button')].map(b => b.textContent)).toContain(`${shared}@example.com`)
  })
})

describe('the card of Google', () => {
  const halves = () => [...document.querySelectorAll('li svg[aria-label]')].map(s => s.getAttribute('aria-label'))
  it('says which half is missing, and its next click is one\'s own account', async () => {
    await show(createElement(GoogleSettings)); expect(link('Connect your own account')).toBe(MY_ACCOUNT)
    await act(async () => root.unmount()); document.body.innerHTML = ''
    await show(createElement(GoogleSettings), { boxes: [box('info')], me: person({ alone: false, team: [lite('owner', 'Robin Reed')] }) })
    expect(halves()).toEqual(['There', 'Missing']); expect(link('Connect your own account')).toBe(MY_ACCOUNT)
    await act(async () => root.unmount()); document.body.innerHTML = ''
    await show(createElement(GoogleSettings), { boxes: [box('robin', { main: true })], ready: false })
    expect(halves()).toEqual(['Missing', 'There']); expect(text()).toContain('Google needs a new secret')
    await act(async () => root.unmount()); document.body.innerHTML = ''
    await show(createElement(GoogleSettings), { boxes: [box('robin', { main: true })], published: false })
    expect(halves()).toEqual(['Missing', 'There']); expect(text()).toContain('Not published yet')
  })
})

describe('a sign-in that has ended', () => {
  it('has no tick on the card, although the account is there', async () => {
    await show(createElement(GoogleSettings), { boxes: [box('robin', { main: true, problem: 'Google needs you to sign in again.', fix: 'sign_in' })] })
    expect([...document.querySelectorAll('li svg[aria-label]')].map(s => s.getAttribute('aria-label'))).toEqual(['There', 'Missing'])
  })
  it('is reached from an email that waits: at one\'s own account, or at the mailbox it goes out from', async () => {
    const At = () => { const { pathname, search, hash } = useLocation(); return createElement('i', null, pathname + search + hash) }
    const waits = (mailboxId: string, error = 'Google needs you to sign in again. This email goes out by itself once you do.') => ({ id: 'm1', contactId: 'c1', channel: 'email', direction: 'out', status: 'failed', source: 'me', provider: 'gmail', subject: 'Hello', body: 'Hi', files: [], createdAt: 1, mailboxId, error })
    const lead = async (mailboxId: string, me: Me, error?: string) => {
      queryClient.setQueryData(['needs'], { google: 'on' })
      await show(createElement('div', null, createElement(At), createElement(MessageItem, { message: waits(mailboxId, error), contact: { id: 'c1', name: 'Maya Chen', dnd: {}, additionalEmails: [], tags: [] }, first: true, last: true, onToggle: () => {} } as never)), { me, boxes: [box('robin', { main: true, memberId: 'owner' }), box('kim', { memberId: 'kim' }), box('info')] })
      await press(/^Open Google/); const at = document.querySelector('i')!.textContent; await act(async () => root.unmount()); document.body.innerHTML = ''; return at
    }
    const kim = person({ id: 'kim', role: 'member', alone: false, team: [lite('kim', 'Kim Lee'), lite('owner', 'Robin Reed')] })
    // What only the app needs is on the card.
    expect(await lead('robin', person(), 'Gmail is turned off in your Google project. Open Settings, Connections to fix it.')).toBe('/settings/connections#google')
    expect([await lead('robin', person()), await lead('kim', kim), await lead('info', kim)]).toEqual([MY_ACCOUNT, MY_ACCOUNT, '/workflows?tab=mailboxes&box=info'])
  })
})

describe('whose emails come in', () => {
  it('is answered with one click, for all that ask', async () => {
    const boxes = [box('robin', { main: true, asksWhose: true }), box('info', { asksWhose: true })]
    await show(createElement(AskWhose, { boxes }), { boxes })
    expect(text()).toContain('Whose emails come into Homou?'); expect(text()).toContain('robin@example.com and info@example.com')
    await press(/^Everybody who writes to me/)
    expect(patched).toMatchObject([{ path: '/mailboxes/robin', body: { newContactsFromMail: true } }, { path: '/mailboxes/info', body: { newContactsFromMail: true } }])
    expect(queryClient.getQueryData<MailboxView[]>(['mailboxes', 'list'])!.every(m => m.newContactsFromMail && !m.asksWhose)).toBe(true)
  })
  it('stands at the account until it is answered, and as a choice after that', async () => {
    await show(createElement(ProfileSettings), { boxes: [box('robin', { main: true, asksWhose: true })] })
    expect(document.querySelectorAll('[role=radio]')).toHaveLength(0)
    await press(/^Only people in my contacts/)
    expect([...document.querySelectorAll('[role=radio]')].map(r => r.getAttribute('aria-checked'))).toEqual(['true', 'false'])
  })
  it('is asked for the account that was just connected, also while a shared inbox still waits for its answer', async () => {
    const boxes = [box('robin', { main: true, memberId: 'owner' }), box('info', { asksWhose: true }), box('home', { memberId: 'owner', asksWhose: true })]
    await show(createElement(ProfileSettings), { boxes }); expect(text()).toContain('From home@example.com.')
    await act(async () => root.unmount()); document.body.innerHTML = ''
    await show(createElement(GoogleSettings), { boxes }); expect(text()).toContain('From info@example.com.')
  })
  it('keeps nobody waiting for a question that is not on the page', async () => {
    queryClient.setQueryData(['needs'], { google_calendar: 'on' }); setTrip({ name: 'google_calendar', from: '/settings/calendars', to: MY_ACCOUNT, at: 0, had: false })
    const boxes = [box('robin', { main: true, memberId: 'owner' }), box('info', { asksWhose: true })]
    await show(createElement(WayBack), { boxes }); expect(text()).toContain('Done. Taking you back.')
    await act(async () => { queryClient.setQueryData(['mailboxes', 'list'], [{ ...boxes[0], asksWhose: true }, boxes[1]]); await new Promise(r => setTimeout(r, 20)) }); expect(text()).toContain('Answer the question here')
    setTrip(null)
  })
  it('is said by an inbox nothing has come into, with the way to change it for whoever may', async () => {
    const say = async (boxes: MailboxView[], me = person()) => { await show(createElement('p', null, createElement(ComesIn)), { boxes, me }); const now = [text(), link('Change')]; await act(async () => root.unmount()); document.body.innerHTML = ''; return now }
    expect(await say([box('robin', { main: true })])).toEqual(['Only email with people in your contacts comes in from robin@example.com. Change', MY_ACCOUNT])
    expect(await say([box('robin', { main: true, newContactsFromMail: true })])).toEqual(['Email from everybody who writes to robin@example.com comes in. Newsletters are skipped. Change', MY_ACCOUNT])
    expect((await say([box('robin', { main: true, syncMail: false })]))[0]).toContain('switched off')
    expect(await say([box('robin', { main: true, newContactsFromMail: true }), box('info')])).toEqual(['Some of your 2 mailboxes only bring in email with people in your contacts. Change', '/workflows?tab=mailboxes&box=info'])
    const kim = person({ id: 'kim', role: 'member', alone: false, team: [lite('kim', 'Kim Lee'), lite('owner', 'Robin Reed')] })
    // What is the team's is not hers to change, and the owner's own is nobody's business.
    expect(await say([box('info'), box('robin', { memberId: 'owner' })], kim)).toEqual(['Only email with people in your contacts comes in from info@example.com.', undefined])
    expect(await say([box('info'), box('kim', { memberId: 'kim' })], kim)).toEqual(['Only email with people in your contacts comes in from your 2 mailboxes. Change', MY_ACCOUNT])
    expect(await say([])).toEqual(['', undefined])
  })
})

it('the switch for automations says what goes on, by what the mailbox is used for', () => {
  expect(offText(box('a', { syncCalendar: true }))).toBe('Off: automations stop sending from here. Writing by hand, incoming email, and the calendar go on.')
  expect(offText(box('a'))).toBe('Off: automations stop sending from here. Writing by hand and incoming email go on.')
  expect(stateOf(box('a', { paused: true })).text).toBe('Off for automations. Everything else goes on.')
})
it('the first setup leads to the Google app, and to one\'s own account once that is there', async () => {
  const connected = Object.fromEntries(CONNECTIONS.map(k => [k, false])) as Record<ConnectionKey, boolean>, at = () => document.querySelector('[data-connection=google]')!.getAttribute('href')
  await show(createElement(ConnectCards, { connected })); expect(at()).toBe('/settings/connections#google')
  await act(async () => { queryClient.setQueryData(['needs'], { google: 'soon' }); await new Promise(r => setTimeout(r, 20)) }); expect(at()).toBe(MY_ACCOUNT)
})
it('details about you and about your business are asked for page by page', async () => {
  queryClient.setQueryData(['needs'], { your_name: 'off', your_phone: 'off', business_name: 'off', website: 'on' })
  await show(createElement(WaitingNotes, { names: ['your_name', 'your_phone', 'business_name'] }))
  expect(text()).toContain('This needs your name and your phone number.'); expect(text()).toContain('This needs the name of your business'); expect([...document.querySelectorAll('button')].filter(b => b.textContent === 'Add them')).toHaveLength(1)
})
