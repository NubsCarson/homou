// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskView } from '../shared/types'
import { ContactSearch } from '../web/src/components/app/contact'
import { ContactCell, DueCell, TitleCell } from '../web/src/features/tasks/cells'
import { DraftContext, NEW, useDraft } from '../web/src/features/tasks/use-draft'
import { queryClient } from '../web/src/lib/queries'

vi.mock('../web/src/features/conversations/email-body', () => ({ EmailBody: () => null }))
vi.mock('../web/src/features/conversations/email-editor', () => ({ EmailEditor: () => null }))

const PEOPLE = [{ id: 'c1', name: 'Maya Chen' }, { id: 'c2', name: 'Mason Reed' }]
/** Every search waits here until `answer` lets it go. */
let waiting: { search: string; send: () => void }[] = [], root: Root
beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })
  Element.prototype.scrollIntoView = () => {}
})
beforeEach(() => {
  waiting = []
  vi.stubGlobal('fetch', (url: string) => new Promise(done => {
    const search = new URL(url, 'http://localhost').searchParams.get('search') ?? ''
    waiting.push({ search, send: () => done(Response.json({ rows: PEOPLE.filter(p => p.name.toLowerCase().includes(search)), total: 0 })) })
  }))
})
afterEach(async () => { await act(async () => root.unmount()); queryClient.clear(); document.body.innerHTML = '' })
const draw = (el: React.ReactNode) => act(async () => { root = createRoot(document.body.appendChild(document.createElement('div'))); root.render(createElement(QueryClientProvider, { client: queryClient }, el)) })
const answer = () => act(async () => { for (const w of waiting.splice(0)) w.send(); await new Promise(done => setTimeout(done, 10)) })
const key = (el: Element, name: string) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })) })
const type = (el: Element, text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text); el.dispatchEvent(new Event('input', { bubbles: true })) })
const box = () => document.querySelector('[cmdk-input]')!

describe('an Enter that is quicker than the search', () => {
  it('picks the first one as soon as the answer is here', async () => {
    const onPick = vi.fn(), onType = vi.fn()
    await draw(createElement(ContactSearch, { value: null, onPick, onType }))
    await answer()
    await type(box(), 'mas'); await key(box(), 'Enter')
    expect([onPick.mock.calls.length, onType.mock.calls.length]).toEqual([0, 0])
    await answer()
    expect(onPick.mock.calls.map(([c]) => c.name)).toEqual(['Mason Reed'])
    expect(onType).not.toHaveBeenCalled()
  })
  it('never takes someone who is known already for a new person', async () => {
    const onPick = vi.fn(), onType = vi.fn()
    await draw(createElement(ContactSearch, { value: null, onPick, onType }))
    // Not even the first list is here yet.
    await type(box(), 'maya'); await key(box(), 'Enter'); await answer()
    expect([onPick.mock.calls.length, onType.mock.calls.length]).toEqual([1, 0])
  })
  it('adds the name when there is nobody like that, and forgets the Enter when you type on', async () => {
    const onPick = vi.fn(), onType = vi.fn()
    await draw(createElement(ContactSearch, { value: null, onPick, onType }))
    await answer()
    await type(box(), 'nora'); await key(box(), 'Enter'); await answer()
    expect(onType.mock.calls).toEqual([['nora']])
    await type(box(), 'ma'); await key(box(), 'Enter'); await type(box(), 'maso'); await answer()
    expect([onPick.mock.calls.length, onType.mock.calls.length]).toEqual([0, 1])
  })
})

describe('the name the search starts with', () => {
  it('is only a guess: what you type takes its place, and what you typed yourself stays', async () => {
    await draw(createElement(ContactSearch, { value: null, start: 'maya', onPick: vi.fn() }))
    const input = box() as HTMLInputElement
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['maya', 0, 4])
    await type(input, 'maso'); input.setSelectionRange(4, 4)
    await act(async () => { input.blur(); input.focus() })
    expect(input.selectionStart).toBe(4)
  })
})

describe('Esc in a new task', () => {
  const onClose = vi.fn(), blank = { id: NEW, title: '' } as TaskView
  function Row() {
    const draft = useDraft({ open: true, onClose })
    return createElement(DraftContext, { value: draft }, createElement('div', draft.row, createElement(TitleCell, { task: blank }), createElement(ContactCell, { task: blank }), createElement(DueCell, { task: blank })))
  }
  it('closes what is open over the row first, and only then the row', async () => {
    onClose.mockClear()
    await draw(createElement(Row))
    const title = document.querySelector<HTMLInputElement>('[data-title]')!, due = document.querySelector<HTMLInputElement>('[aria-label=Due]')!
    await type(title, 'Ring them')
    await act(async () => due.focus())
    await type(due, 'friday')
    expect(due.getAttribute('data-state')).toBe('open')
    // A browser draws between two listeners of one key press, so the row hears of it when the window is closed already.
    document.body.addEventListener('keydown', () => flushSync(() => {}), { capture: true, once: true })
    await key(due, 'Escape')
    expect([due.getAttribute('data-state'), title.value, onClose.mock.calls.length]).toEqual(['closed', 'Ring them', 0])
    await key(due, 'Escape')
    expect(onClose).toHaveBeenCalledOnce()
  })
})
