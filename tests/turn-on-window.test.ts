// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import type { WorkflowSummary } from '../shared/views'

const sending = { windows: [{ days: ['mon'], start: '09:00', end: '17:00' }], timezone: 'UTC', startDate: null, endDate: null }
const list = { id: 'w1', name: 'Cold', status: 'draft', practice: false, launchedAt: null, totalRuns: 0, activeRuns: 0, people: { total: 2, waiting: 2, going: 0, over: 0 }, settings: { stopOnResponse: true, sending, email: { mailboxes: ['main', 'a'], mailboxTags: [], shares: null } }, draft: { triggers: [], steps: [{ id: 'send_email_1', type: 'send_email', config: { subject: 'Hi', html: 'Hi' } }] } } as unknown as WorkflowSummary
const out = { label: 'Leave it out', settings: { email: { mailboxes: ['a'] } } }
vi.mock('@/lib/api', async original => ({
  ...await original<object>(),
  api: { get: async (at: string) => (at.includes('/check') ? { problems: [], warnings: [{ message: 'main@example.com is your everyday mailbox', fix: out }], people: 2, perDay: 60, perDayNow: 60, daysToFinish: 1, due: { texts: 0, tasks: 0, other: 0 } } : new Promise(() => {})), patch: async () => ({ ...list, settings: { ...list.settings, email: { ...list.settings.email, mailboxes: ['a'] } } }) },
}))
const { queryClient } = await import('../web/src/lib/queries'), { useSwitch } = await import('../web/src/features/workflows/turn-on')

it('says who sends it now, also right after one of them was left out in the same window', async () => {
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  queryClient.setQueryData(['mailboxes', 'list'], ['main', 'a'].map(id => ({ id, email: `${id}@example.com`, tags: [] })))
  queryClient.setQueryData(['workflows', 'list'], [list])
  const Screen = () => { const s = useSwitch(); return createElement('div', null, createElement('button', { id: 'on', onClick: () => s.start(list) }), s.dialog) }
  const root = createRoot(document.body.appendChild(document.createElement('div'))), press = (el: Element) => (el as HTMLElement).click()
  root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, createElement(Screen))))
  const from = () => [...document.querySelectorAll('dt')].find(d => d.textContent === 'From')?.nextElementSibling!.textContent
  await vi.waitFor(() => press(document.getElementById('on')!))
  await vi.waitFor(() => expect(from()).toBe('2 mailboxes, taking turns'))
  press([...document.querySelectorAll('button')].find(b => b.textContent === 'Leave it out')!)
  await vi.waitFor(() => expect(from()).toBe('a@example.com'))
  root.unmount()
})
