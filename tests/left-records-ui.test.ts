// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, MemoryRouter, RouterProvider, useNavigate } from 'react-router'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { StartCard } from '../web/src/components/app/start-card'
import { FirstRun } from '../web/src/features/setup/first-run'
import { useGone } from '../web/src/hooks/use-gone'
import { useSearchParams } from '../web/src/hooks/use-search-params'
import { showError } from '../web/src/lib/api'
import { oneEach } from '../web/src/lib/one-click'
import { queryClient, useAccount, useConnections, usePref } from '../web/src/lib/queries'

beforeAll(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }) })

describe('changing the address', () => {
  type Set = ReturnType<typeof useSearchParams>[1]
  let set: Set, go: ReturnType<typeof useNavigate>, shown = '', close = () => {}
  async function start(address: string) {
    window.history.replaceState(null, '', address)
    const page = () => { const [params, change] = useSearchParams(); set = change; go = useNavigate(); shown = params.toString(); return null }
    const root = createRoot(document.createElement('div')), router = createBrowserRouter([{ path: '/people', Component: page, loader: () => new Promise(done => setTimeout(done, 5)) }, { path: '/other', Component: page }])
    await act(async () => { root.render(createElement(RouterProvider, { router })); await new Promise(done => setTimeout(done, 30)) })
    close = () => { act(() => root.unmount()); router.dispose() }
  }
  const put = (key: string, value: string | null, options?: Parameters<Set>[1]) => set(old => { const p = new URLSearchParams(old); if (value) p.set(key, value); else p.delete(key); return p }, options)
  const settled = () => act(() => new Promise(done => setTimeout(done, 40)))
  afterEach(() => close())

  it('keeps both of two changes that come within milliseconds', async () => {
    await start('/people?page=2')
    const steps = window.history.length
    act(() => { put('type', 'lead', { state: { from: 'list' } }); put('q', 'maya', { replace: true }) })
    await settled()
    expect([window.location.search, shown]).toEqual(['?page=2&type=lead&q=maya', 'page=2&type=lead&q=maya'])
    // The first one was a step of its own, so Back still goes there, and what it left for the page is not lost.
    expect([window.history.length, window.history.state.usr]).toEqual([steps + 1, { from: 'list' }])
    // A box that waits before it searches still has the function from before.
    const old = set
    act(() => put('type', null)); await settled()
    act(() => put('sort', 'name')); await settled()
    act(() => old(p => { p.set('q', 'ana'); return p })); await settled()
    expect(window.location.search).toBe('?page=2&q=ana&sort=name')
  })
  it('starts from the page you are on after going elsewhere', async () => {
    await start('/people?q=maya')
    act(() => { put('type', 'lead'); void go('/other?tab=2') })
    await settled()
    act(() => put('q', 'ana')); await settled()
    expect(window.location.pathname + window.location.search).toBe('/other?tab=2&q=ana')
  })
})

describe('what every screen needs', () => {
  it('is not asked for again and again when it fails, and comes by itself later', async () => {
    const asked: string[] = []
    let broken = true
    vi.stubGlobal('fetch', async (url: string) => { asked.push(url); return broken ? new Response('{"error":"Something went wrong"}', { status: 500 }) : new Response(url.endsWith('/prefs') ? '{"width":7}' : '{}') })
    let opened = 0
    const Screen = () => { const [width] = usePref('width', 3); useAccount(); useConnections(); useEffect(() => { opened++ }, []); return createElement('p', null, `Screen ${width}`) }
    const box = document.createElement('div'), root = createRoot(box)
    const show = (key: number) => act(async () => { root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, { key }, createElement(FirstRun, null, createElement(Screen))))); await new Promise(done => setTimeout(done, 150)) })
    await show(1); await show(2); await show(3)
    expect(asked).toEqual(expect.arrayContaining(['/api/account', '/api/connections', '/api/prefs', '/api/setup']))
    expect(asked).toHaveLength(new Set(asked).size)
    expect(box.textContent).toBe('Screen 3')
    // The CRM says when it is back. What is on screen stays there meanwhile, with whatever was typed into it.
    const before = opened
    await act(async () => { await queryClient.invalidateQueries(); await new Promise(done => setTimeout(done, 50)) })
    broken = false
    await act(async () => { await queryClient.invalidateQueries(); await new Promise(done => setTimeout(done, 50)) })
    expect([box.textContent, opened]).toEqual(['Screen 7', before])
    act(() => root.unmount())
    queryClient.clear(); vi.unstubAllGlobals()
  })
  it('an error can be said without a page', () => {
    // As in a test or a script, where nothing is on screen.
    vi.stubGlobal('document', undefined)
    try { expect(() => showError(new Error('The CRM is not running'))).not.toThrow() } finally { vi.unstubAllGlobals() }
  })
})

describe('a double click', () => {
  it('makes one of whatever a button adds, and is two clicks anywhere else', () => {
    document.addEventListener('click', oneEach, true)
    const hits = (html: string) => {
      const box = document.createElement('div'), root = createRoot(box)
      let n = 0
      document.body.append(box)
      act(() => root.render(createElement('form', { onSubmit: e => { e.preventDefault(); n++ }, onClick: e => { if (!(e.target as Element).closest('[type=submit]')) n++ }, dangerouslySetInnerHTML: { __html: html } })))
      const on = box.querySelector('button, [role]')!, inner = on.querySelector('svg, span') ?? on
      for (const detail of [1, 2, 3, 1]) inner.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
      act(() => root.unmount()); box.remove()
      return n
    }
    try {
      expect(hits('<button type="button"><svg></svg>Add pipeline</button>')).toBe(2)
      expect(hits('<button type="submit">Create token</button>')).toBe(2)
      expect(hits('<button type="button" aria-label="Add a stage to Sales"><svg></svg></button>')).toBe(2)
      expect(hits('<div role="menuitem">Duplicate</div>')).toBe(2)
      expect(hits(renderToStaticMarkup(createElement(StartCard, { name: 'Support agent', description: 'Answers' })))).toBe(2)
      // Going a month on twice, or on and off again, is what somebody means by it. An address is no "add".
      for (const label of ['Next month', 'Sort by name', 'Address', 'Newsletter']) expect(hits(`<button type="button">${label}</button>`)).toBe(4)
    } finally { document.removeEventListener('click', oneEach, true) }
  })
})

describe('a link to something that was deleted', () => {
  it('is noticed once everything is known, but not for what you delete while it is open', () => {
    const box = document.createElement('div'), root = createRoot(box)
    const Look = ({ id, all }: { id: string | null; all?: string[] }) => createElement('p', null, useGone(id, all?.map(x => ({ id: x }))) ? 'gone' : 'fine')
    const says = (id: string | null, all?: string[]) => { act(() => root.render(createElement(Look, { id, all }))); return box.textContent }
    expect([says('a'), says('a', ['b']), says(null, ['b'])]).toEqual(['fine', 'gone', 'fine'])
    expect([says('b', ['b', 'c']), says('b', ['c']), says('d', ['c'])]).toEqual(['fine', 'fine', 'gone'])
    act(() => root.unmount())
  })
})
