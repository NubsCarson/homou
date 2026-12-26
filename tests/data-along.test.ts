// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import type { AppAbout, AppCommand } from '../shared/leads.ts'

const sent: AppCommand['do'][] = []
let about: AppAbout | null = null
vi.hoisted(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }) })
Object.assign(window, { crmApp: { listen: () => {}, send: async (c: AppCommand) => { sent.push(c.do); return c.do === 'about' ? about : undefined } } })
vi.stubGlobal('fetch', async () => new Response('[]', { headers: { 'content-type': 'application/json' } }))

/** The data screen as the app shows it. */
async function open(app: AppAbout | null) {
  about = app; vi.resetModules(); document.body.innerHTML = ''
  const { queryClient } = await import('../web/src/lib/queries'), { ConfirmProvider } = await import('../web/src/components/app/confirm'), { DataSettings } = await import('../web/src/features/settings/data')
  // Alone, and the setup is long over and the made-up people are in.
  queryClient.setQueryData(['me'], { alone: true, role: 'owner', door: 'home', rights: { delete: true }, team: [] })
  queryClient.setQueryData(['settings', 'account'], { sampleLoaded: true, practiceMode: true, dataDir: '/data' })
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => { root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, createElement(ConfirmProvider, null, createElement(DataSettings))))); await new Promise(done => setTimeout(done, 20)) })
  return [...document.querySelectorAll('button')].find(b => b.textContent === 'Take your data along')
}
it('takes the data of an older copy along after the setup, only in the downloaded app', async () => {
  const button = await open({ version: '1.0.0', update: { state: 'current' }, withComputer: false } as AppAbout)
  expect(button).toBeDefined()
  await act(async () => button!.click())
  expect(sent.at(-1)).toBe('bring')
  expect(await open(null)).toBeUndefined()
})
