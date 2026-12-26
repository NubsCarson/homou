// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../server/app.ts'
import { changed, onTopics } from '../server/lib/bus.ts'
import { removeSetting, setSetting } from '../server/lib/settings.ts'
import type { HostView } from '../shared/host.ts'
import { NEEDS } from '../shared/needs.ts'
import { FIRST_ID } from '../shared/team.ts'
import { WayIn } from '../web/src/features/team/way-in'
import { ME, queryClient } from '../web/src/lib/queries'
import { ADA, ask, makeTeam, withDigits } from './team-world.ts'

/** The way in for teammates, on the real answers of the server. `host` is what the owner's computer says about a CRM that is moving or online, which no test does for real here. */
let root: Root, router: ReturnType<typeof createMemoryRouter>, host: Partial<HostView> | null, asked: string[]
const MOVED = { phase: 'away', online: true, host: { key: 'cloudflare', name: 'Cloudflare' }, up: true } satisfies Partial<HostView>
/** The page of somebody, which hears of changes the way every open tab does. With an address everybody signs in, the owner too. */
async function show(who: string, door: 'home' | 'team' = 'home') {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    asked.push(url)
    if (host && url === '/api/host') return Response.json(host)
    return door === 'team' ? ask(who, init.method ?? 'GET', url.slice(4)) : app.request(`http://localhost:4747${url}`, { ...init, headers: { ...init.headers, host: 'localhost:4747' } }, { door })
  })
  await queryClient.fetchQuery(ME)
  router = createMemoryRouter([{ path: '/settings/team', element: createElement(WayIn) }, { path: '*', element: null }], { initialEntries: ['/settings/team'] })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(RouterProvider, { router }))))
  await vi.waitFor(() => act(async () => { expect(text()).not.toBe('') }))
}
const text = () => document.body.textContent!, link = () => document.querySelector('a'), button = (name: string) => [...document.querySelectorAll('button')].find(b => b.textContent === name || b.getAttribute('aria-label') === name)

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  makeTeam()
  withDigits()
  onTopics(topics => { for (const t of topics) void queryClient.invalidateQueries({ queryKey: [t] }) })
})
beforeEach(() => { host = null; asked = []; queryClient.clear() })
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; removeSetting('team_address'); vi.unstubAllGlobals() })

describe('before the CRM is online', () => {
  it('says what is missing and leads the owner to where it is put online', async () => {
    await show(FIRST_ID)
    expect(text()).toBe('Your teammates can sign in from their own computers once your CRM is online.Put it online')
    await act(async () => button('Put it online')!.click())
    expect(router.state.location.pathname + router.state.location.hash).toBe(NEEDS.online.to)
  })
  it('tells an admin whom to ask, and asks nothing that is only for owners', async () => {
    await show(ADA, 'team')
    expect(text()).toBe('Your teammates can sign in from their own computers once your CRM is online.Ask Olive Owner to put it online.')
    expect(document.querySelector('button, a')).toBeNull()
    expect(asked).not.toContain('/api/host')
    expect((await ask(ADA, 'GET', '/host')).status).toBe(403)
  })
  it('does not offer it again while it is on its way, and says when that has stopped', async () => {
    host = { phase: 'making', busy: true, problem: null }
    await show(FIRST_ID)
    expect(text()).toBe('Your CRM is being put online. Your teammates can sign in as soon as that is done.See how it is going')
    host = { phase: 'making', busy: false, problem: 'Your place at Cloudflare does not answer.' }
    await act(async () => { changed('host') })
    await vi.waitFor(() => act(async () => { expect(text()).toBe('Putting your CRM online has stopped.See why') }))
  })
})

describe('once it is online', () => {
  it('shows the address, copies and opens it, and says whether it works', async () => {
    setSetting('team_address', 'https://crm.example.com/'); host = MOVED
    const copied = vi.fn(async () => {}); vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: copied } }))
    await show(FIRST_ID, 'team')
    await vi.waitFor(() => act(async () => { expect(text()).toBe('Your team signs in herehttps://crm.example.comWorks right nowOpen') }))
    expect(link()!.getAttribute('href')).toBe('https://crm.example.com')
    await act(async () => button('Copy the address')!.click())
    expect(copied).toHaveBeenCalledWith('https://crm.example.com')
    host = { ...MOVED, up: false }
    await act(async () => { changed('host') })
    await vi.waitFor(() => act(async () => { expect(text()).toContain('Does not answer right now') }))
  })
  it('claims nothing about an address nobody has looked at', async () => {
    setSetting('team_address', 'https://crm.example.com')
    await show(FIRST_ID, 'team')
    expect(asked).toContain('/api/host')
    expect(text()).toBe('Your team signs in herehttps://crm.example.comOpen')
  })
  it('knows that it works for whoever came in through it, also without being an owner', async () => {
    setSetting('team_address', location.origin)
    await show(ADA, 'team')
    expect(text()).toBe(`Your team signs in here${location.origin}Works right nowOpen`)
  })
  it('follows a new address by itself, and goes back when it is taken away', async () => {
    setSetting('team_address', 'https://homou.example.workers.dev'); host = MOVED
    await show(FIRST_ID, 'team')
    setSetting('team_address', 'https://crm.example.com')
    await act(async () => { changed('team') })
    await vi.waitFor(() => act(async () => { expect(link()!.getAttribute('href')).toBe('https://crm.example.com') }))
    expect(text()).not.toContain('workers.dev')
    removeSetting('team_address'); host = null
    await act(async () => { changed('team', 'host') })
    await vi.waitFor(() => act(async () => { expect(button('Put it online')).toBeTruthy() }))
  })
})
