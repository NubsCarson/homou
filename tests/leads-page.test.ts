// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import type { AppInfo } from '../shared/leads.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })
const SITE = { id: 'a', name: 'Apollo', url: 'https://app.example.com' }, HERE: AppInfo = { mac: false, built: false, inApp: false, unread: 0, awake: false }
let root: Root, box: HTMLElement
/** `door`: the page as it comes from the computer itself, or from the CRM online. */
async function show(info: AppInfo | null, me: object = {}, door?: 'team') {
  vi.resetModules()
  if (door) document.documentElement.dataset.door = door
  const { BrowserView } = await import('../web/src/features/leads/browser-view'), { ME } = await import('../web/src/lib/queries')
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, enabled: false } } })
  client.setQueryData(['leads-check', SITE.url], { embeddable: false, reason: 'app.example.com does not let itself be shown inside another page' })
  client.setQueryData(['leads', 'downloads'], { on: false, folder: '~/Downloads', problem: null })
  if (info) client.setQueryData(['leads', 'app'], info)
  client.setQueryData(ME.queryKey, { id: 'me', role: 'owner', alone: true, team: [], ...me } as never)
  box = document.body.appendChild(document.createElement('div')); root = createRoot(box)
  act(() => root.render(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, createElement(BrowserView, { site: SITE, quiet: false })))))
  const section = box.querySelector('section')!
  return { says: section.querySelector('h2')!.textContent, more: section.querySelector('p')!.textContent, ways: [...section.querySelectorAll('button, a')].map(b => b.textContent) }
}
afterEach(() => { act(() => root.unmount()); box.remove(); delete document.documentElement.dataset.door })

it('says first that it opens inside in the app, with the button to get it, and the window next to the CRM second', async () => {
  expect(await show(HERE)).toEqual({ says: 'Apollo opens right here in the Homou app', more: expect.stringMatching(/^In a browser it needs a window of its own/), ways: ['Get the app', 'Open beside the CRM'] })
  expect(box.querySelector('section a')!.getAttribute('href')).toBe('https://homou.io/#download')
})
it('opens the app that was made from this folder', async () => { expect((await show({ ...HERE, mac: true, built: true })).ways).toEqual(['Open the app', 'Open beside the CRM']) })
it('says where the app is when the CRM runs in it already', async () => {
  const { more, ways } = await show({ ...HERE, inApp: true })
  expect(more).toMatch(/You have it already: open Homou on this computer/)
  expect(ways).toEqual(['Open beside the CRM'])
})
it('tells the owner online to use the app, and a teammate only about the window', async () => {
  expect(await show(null, {}, 'team')).toMatchObject({ says: 'Apollo opens right here in the Homou app', more: expect.stringContaining('the computer you put your CRM online from'), ways: ['Open beside the CRM'] })
  act(() => root.unmount()); box.remove()
  expect(await show(null, { role: 'member' }, 'team')).toMatchObject({ says: 'Apollo needs a window of its own', ways: ['Open beside the CRM'] })
  root = createRoot(box = document.createElement('div'))
})
