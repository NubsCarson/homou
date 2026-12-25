// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { RESULTS } from '../shared/calls.ts'
import { ConfirmProvider } from '../web/src/components/app/confirm'
import { PhoneNumbers } from '../web/src/features/settings/phone-numbers'
import { queryClient } from '../web/src/lib/queries'

let root: Root | undefined
/** Requests that nobody has answered yet, by address. */
const open = new Map<string, (body: unknown) => void>()
beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })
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
