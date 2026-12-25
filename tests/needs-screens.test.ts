// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, Activity, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NEEDS, type NeedStates } from '../shared/needs.ts'
import { EmailEditor } from '../web/src/features/conversations/email-editor'
import { setTrip, trip, type Trip } from '../web/src/features/needs/ask'
import { WayBack } from '../web/src/features/needs/line'
import { Screens } from '../web/src/features/needs/screens'
import { NEED_STATES, queryClient } from '../web/src/lib/queries'

const said = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: said, error: vi.fn(), dismiss: vi.fn() }) }))
// Who the message fields are about is asked from the server, and nothing here is about that.
vi.mock('../web/src/components/app/merge-field', () => ({ MergeMenu: () => null }))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let root: Root, box: HTMLElement
beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); vi.stubGlobal('fetch', async () => new Response('{}')) })
afterEach(() => { act(() => root.unmount()); box.remove(); said.mockClear(); setTrip(null); queryClient.clear(); vi.unstubAllGlobals() })
const pause = (ms: number) => act(() => new Promise<void>(done => setTimeout(done, ms)))

describe('an email somebody was writing', () => {
  it('is there and can be written on after they went to connect something', async () => {
    let change!: (html: string) => void
    const Screen = () => { const [html, setHtml] = useState('<p>Half written</p>'); change = setHtml; return createElement(EmailEditor, { value: html, onChange: setHtml }) }
    const show = (mode: 'visible' | 'hidden') => act(async () => root.render(createElement(Activity, { mode, children: createElement(Screen) })))
    const text = () => box.querySelector('[contenteditable=true]')?.textContent
    await show('visible')
    expect(text()).toBe('Half written')
    // Longer than the editor waits before it throws itself away.
    await show('hidden'); await pause(50)
    await act(async () => change('<p>Changed meanwhile</p>'))
    await show('visible'); await pause(50)
    expect(text()).toBe('Changed meanwhile')
    await act(async () => change('<p>And on</p>'))
    expect(text()).toBe('And on')
  })
})

describe('a screen somebody left to set something up', () => {
  it('waits as it was, also while they connect a mailbox under Automations, and not once they went on elsewhere', async () => {
    const Form = () => { const [text, setText] = useState(''); return createElement('input', { value: text, onChange: e => setText(e.target.value) }) }
    const field = () => box.querySelector('input'), router = createMemoryRouter([{ element: createElement(Screens), children: [{ path: '/workflows/:id', element: createElement(Form) }, { path: '*', element: 'Another screen' }] }], { initialEntries: ['/workflows/w1'] })
    await act(async () => root.render(createElement(RouterProvider, { router })))
    const write = (text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text); field()!.dispatchEvent(new Event('input', { bubbles: true })) })
    const leave = async (to: string) => { act(() => setTrip({ name: 'email', from: '/workflows/w1', to: '/workflows?tab=mailboxes', at: 0, had: false })); await act(async () => router.navigate(to)) }
    await write('Half written')
    await leave('/workflows?tab=mailboxes')
    expect([box.textContent, trip.get()?.name]).toEqual(['Another screen', 'email'])
    await act(async () => router.navigate(-1))
    expect(field()!.value).toBe('Half written')
    await leave('/contacts')
    expect([field(), trip.get()]).toEqual([null, null])
  })
})

describe('the news that takes you back', () => {
  const back = async (name: Trip['name'], states: Partial<NeedStates>) => {
    queryClient.setQueryData(NEED_STATES.queryKey, Object.fromEntries(Object.keys(NEEDS).map(k => [k, 'off'])) as NeedStates)
    queryClient.setQueryData(['prefs'], { told_sleep: ['phone'] })
    const router = createMemoryRouter([{ path: '*', element: createElement(WayBack) }], { initialEntries: ['/contacts', '/settings/phone'] })
    act(() => setTrip({ name, from: '/contacts', to: '/settings/phone', at: 0, had: false }))
    await act(async () => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(RouterProvider, { router }))))
    expect(said).not.toHaveBeenCalled()
    await act(async () => queryClient.setQueryData(NEED_STATES.queryKey, old => ({ ...old!, ...states })))
    await pause(1_400)
    expect(router.state.location.pathname).toBe('/contacts')
    return said.mock.calls[0] as [string, { description?: string; action?: { label: string } }]
  }
  it('does not say that texts work while US phones do not get them', async () => {
    const [title, more] = await back('texts', { phone: 'on' })
    expect(title).toBe('Your number is ready')
    expect(more).toMatchObject({ description: expect.stringMatching(/^Texts to US phones need your registration\..*few days/), action: { label: 'Register' } })
  })
  it('says it when nothing is in the way, and to whoever came for calls', async () => {
    expect((await back('texts', { phone: 'on', us_texts: 'on' }))[0]).toBe('Texts work now')
    act(() => root.unmount()); root = createRoot(box); said.mockClear()
    expect((await back('calls', { phone: 'on' }))[0]).toBe('Calls work now')
  })
  it('leads on to a booking link when somebody connected Cloudflare without asking for one', async () => {
    expect(await back('cloud', { cloud: 'on' })).toMatchObject(['Cloudflare is connected', { action: { label: 'Get a booking link' } }])
    expect(trip.get()?.name).toBe('cloud')
  })
})
