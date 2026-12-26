// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { RESULTS } from '../shared/calls.ts'
import { ConfirmProvider } from '../web/src/components/app/confirm'
import { MyNumbers, PhoneNumbers } from '../web/src/features/settings/phone-numbers'
import { ME, queryClient } from '../web/src/lib/queries'
import { RIGHTS, type Me } from '../shared/team.ts'

let root: Root | undefined
/** Requests that nobody has answered yet, by address. */
const open = new Map<string, (body: unknown) => void>()
beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })
  Element.prototype.scrollIntoView = () => {}
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', (url: string) => new Promise(done => { open.set(String(url).replace(/.*\/api/, ''), body => done(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }))) }))
})
afterEach(async () => { await act(async () => root?.unmount()); queryClient.clear() })
const answer = (at: string, body: unknown) => act(async () => { open.get(at)!(body); await new Promise(r => setTimeout(r, 20)) })

it('shows the results of calls only together with the numbers, so nothing is pushed down', async () => {
  const box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
  await act(async () => root!.render(createElement(MemoryRouter, null, createElement(QueryClientProvider, { client: queryClient }, createElement(ConfirmProvider, null, createElement(PhoneNumbers))))))
  expect(open.has('/phone/status')).toBe(true)
  expect(box.textContent).not.toContain('How calls went')
  await answer('/phone/status', { connected: false, accountName: null, lines: [], numbers: [] })
  expect(box.textContent).toMatch(/Phone numbers come from Twilio.*How calls went/s)
  if (open.has('/phone/results')) await answer('/phone/results', RESULTS)
  expect(box.textContent).toContain('Do not call')
})

it('lets an owner pick their number on My profile, and a member only see it', async () => {
  const person = (id: string, name: string) => ({ id, name, email: `${id}@example.com`, status: 'active', role: 'member', numbers: [], mailboxes: [] })
  const line = (sid: string, number: string, memberId: string | null) => ({ sid, number, label: null, sms: true, voice: true, memberId, isDefault: memberId === null, ring: null, texting: { state: 'registered' }, monthly: null, usedBy: [], greeting: null, toVoicemail: false, record: false, notice: '', transcripts: false, gone: false, elsewhere: null })
  const page = async (role: string) => {
    queryClient.setQueryData(ME.queryKey, { ...person('kim', 'Kim Lee'), role, sees: 'all', number: null, hours: null, rights: { ...Object.fromEntries(Object.keys(RIGHTS).map(r => [r, true])), calls: false }, alone: false, team: [person('kim', 'Kim Lee'), person('sam', 'Sam Rivera')], door: 'home', online: false, lookingAs: null } as unknown as Me)
    queryClient.setQueryData(['connections', 'phone'], { connected: true, accountName: 'Studio', lines: [line('PN1', '+14155550100', null), line('PN2', '+14155550101', 'sam')], numbers: [], spoken: {}, greeting: '' })
    const box = document.body.appendChild(document.createElement('div'))
    root = createRoot(box)
    await act(async () => root!.render(createElement(MemoryRouter, null, createElement(QueryClientProvider, { client: queryClient }, createElement(ConfirmProvider, null, createElement(MyNumbers))))))
    return box
  }
  const own = await page('owner')
  expect(own.textContent).toContain('Assigned to you')
  const picker = own.querySelector<HTMLElement>('[aria-label="Number"]')!
  await act(async () => { picker.click(); await new Promise(r => setTimeout(r, 20)) })
  // Sam's number is not on offer.
  expect([...document.querySelectorAll('[role=option]')].map(o => o.textContent).join()).toMatch(/555-0100/)
  expect(document.body.textContent).not.toContain('555-0101')
  await act(async () => root?.unmount())
  const member = await page('member')
  expect(member.textContent).toContain('An admin can give you one of your own'); expect(member.querySelector('[aria-label="Number"]')).toBeNull()
})
