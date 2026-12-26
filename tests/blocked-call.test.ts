// @vitest-environment jsdom
import { EventEmitter } from 'node:events'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { PhoneProvider, usePhone } from '../web/src/features/phone/phone-provider'
import { queryClient } from '../web/src/lib/queries'

/** What the browser gets from Twilio: a call that can end at any moment, without a word about why. */
class Line extends EventEmitter { parameters = {}; customParameters = new Map(); disconnect() { this.emit('disconnect') } }
let line: Line
vi.mock('../web/src/features/phone/use-line', () => ({ useLine: () => ({ online: true, open: { current: async () => ({ connect: async () => (line = new Line()) }) } }), checkMicrophone: async () => {}, explain: () => 'The call did not go through.' }))

it('stays on the screen and says why when Twilio ends a call at once, and goes away when you hang up yourself', async () => {
  let blocked: string | null = 'It has not verified who you are.'
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} } })
  vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url === '/api/me' ? { id: 'owner', alone: true, team: [], rights: { calls: true } } : url === '/api/connections' ? { phone: { connected: true }, google: {} } : url === '/api/phone/dial' ? { phone: '+14155550123', contactId: 'c', name: 'Maya Chen', connected: true, practice: false, from: null } : url === '/api/phone/blocked' ? { why: blocked } : []), { status: 200 }))
  const box = document.body.appendChild(document.createElement('div')), root = createRoot(box), pass = () => act(() => new Promise(r => setTimeout(r, 30)))
  let phone!: ReturnType<typeof usePhone>
  const Page = () => { phone = usePhone(); return null }
  await act(async () => { root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, createElement(PhoneProvider, null, createElement(Page))))) }); await pass()
  const call = async () => { phone.call({ phone: '+14155550123' }); await pass() }

  await call(); line.emit('disconnect'); await pass()
  expect(box.textContent).toMatch(/It has not verified who you are\..*Try again/)
  blocked = null
  await call(); line.emit('disconnect'); await pass()
  expect(box.textContent).toMatch(/The call did not go through\..*Try again/)
  await call(); phone.controls!.hangUp(); await pass()
  expect(phone.live).toBeNull()
  act(() => root.unmount())
})
