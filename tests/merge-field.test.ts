// @vitest-environment jsdom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { MergeField } from '../web/src/components/app/merge-field'

let root: Root | undefined
beforeAll(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); vi.stubGlobal('fetch', async () => new Response('[]', { headers: { 'content-type': 'application/json' } })) })
afterEach(async () => { await act(async () => root?.unmount()); document.body.innerHTML = '' })
async function show(value: string, multiline = false) {
  const Field = () => { const [v, setV] = useState(value); return createElement(MergeField, { value: v, onChange: setV, multiline }) }
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Field))))
}
const box = () => document.querySelector<HTMLInputElement>('input, textarea')!, said = () => document.querySelector('span[aria-hidden]')?.textContent ?? null

it('says the names of the tags in one line, and shows what is really there while somebody types', async () => {
  await show('Call {{contact.name}} about {{contact.nothing_like_it | their order}}')
  expect(said()).toBe('Call Full name about {{contact.nothing_like_it | their order}}')
  expect(box().value).toBe('Call {{contact.name}} about {{contact.nothing_like_it | their order}}')
  expect(box().className).toContain('text-transparent')
  await act(async () => box().focus())
  expect(said()).toBe(null)
  expect(box().className).not.toContain('text-transparent')
  await act(async () => box().blur())
  expect(said()).toContain('Full name')
})
it('leaves lines without a tag and boxes with several lines as they are', async () => {
  await show('Call them')
  expect([said(), box().className.includes('text-transparent')]).toEqual([null, false])
  await act(async () => root!.unmount())
  await show('Hi {{contact.first_name}}', true)
  expect([said(), box().className.includes('text-transparent')]).toEqual([null, false])
})
