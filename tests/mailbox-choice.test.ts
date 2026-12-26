// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { EmailSettings } from '../shared/types'
import type { WorkflowSummary } from '../shared/views'

const sent = vi.hoisted(() => [] as Partial<EmailSettings>[])
vi.mock('@/lib/api', async original => ({ ...await original<object>(), api: { get: () => new Promise(() => {}), patch: async (_: string, { settings }: { settings: { email: Partial<EmailSettings> } }) => { sent.push(settings.email); return new Promise(() => {}) } } }))
const { queryClient } = await import('../web/src/lib/queries'), { useWorkflow } = await import('../web/src/features/workflows/data'), { Mailboxes } = await import('../web/src/features/workflows/mailbox-shares')

let root: Root
beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })
  Element.prototype.scrollIntoView = () => {}
  // Nothing has a size here. Every way to say it fits.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { get: () => 500 })
})
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; sent.length = 0; queryClient.clear() })

const box = (id: string, more = {}) => ({ id, email: `${id}@example.com`, tags: [], health: 'good', healthNote: null, problem: null, paused: false, main: false, sentToday: 3, limitToday: 30, ...more })
async function show(email: Partial<EmailSettings>) {
  queryClient.setQueryData(['mailboxes', 'list'], [box('sam', { main: true }), box('maya', { tags: ['outreach'] }), box('hello', { tags: ['outreach'], paused: true })])
  queryClient.setQueryData(['workflows', 'one', 'w1'], { id: 'w1', settings: { email, sending: {} }, draft: { triggers: [], steps: [] } } as unknown as WorkflowSummary)
  const Screen = () => createElement(Mailboxes, { workflow: useWorkflow('w1').data! })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, createElement(Screen)))))
}
const field = () => document.querySelector<HTMLElement>('[role=combobox][aria-label=Mailboxes]')!
const press = (el: Element) => act(async () => (el as HTMLElement).click())
const tick = (text: string) => press([...document.querySelectorAll('[role=option]')].find(o => o.textContent!.startsWith(text))!)
/** A click is on screen a moment later, and nobody makes the next one before that. */
const shows = (text: string) => vi.waitFor(() => act(async () => { expect(field().textContent).toBe(text) }))

it('picks mailboxes one by one and by tag in one dropdown, and the split goes along', async () => {
  await show({ mailboxes: ['sam', 'maya'], shares: { sam: 60, maya: 40 } })
  expect(document.querySelectorAll('[role=checkbox]')).toHaveLength(0)
  expect(field().textContent).toBe('sam@example.com and maya@example.com')
  await press(field()); await tick('maya@'); await shows('sam@example.com'); await tick('All tagged outreach')
  expect(sent).toEqual([{ mailboxes: ['sam'], mailboxTags: [], shares: null }, { mailboxes: ['sam'], mailboxTags: ['outreach'] }])
  await shows('All tagged outreach and sam@example.com')
  // Who that is right now, and what would surprise.
  for (const said of ['Now sam@example.com, maya@example.com, and hello@example.com.', 'hello@example.com: Paused, so it sends nothing', 'sam@example.com: Your everyday mailbox']) expect(document.body.textContent).toContain(said)
})
it('keeps the proportions of a split when one more comes in', async () => {
  await show({ mailboxes: ['sam', 'maya'], shares: { sam: 75, maya: 25 } })
  await press(field()); await tick('hello@')
  expect(sent).toEqual([{ mailboxes: ['sam', 'maya', 'hello'], mailboxTags: [], shares: { sam: 50, maya: 17, hello: 33 } }])
})
