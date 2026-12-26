// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { GoingOut } from '../web/src/features/contacts/going-out'
import { queryClient } from '../web/src/lib/queries'

const { ask } = vi.hoisted(() => ({ ask: { answer: (_yes: boolean) => {} } }))
vi.mock('../web/src/components/app/confirm', () => ({ useConfirm: () => () => new Promise(resolve => { ask.answer = resolve }) }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
afterEach(() => { vi.unstubAllGlobals() })

it('holds a message to many while it asks whether to stop it, and goes on when you do not', async () => {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => { asked.push(JSON.parse(String(init.body)).do); return new Response('{"stopped":3}', { status: 200, headers: { 'content-type': 'application/json' } }) })
  const box = document.body.appendChild(document.createElement('div')), root = createRoot(box), many = { id: 'many:1', channel: 'sms', total: 5, left: 3, failed: 0, next: 0, last: 0, doneAt: 0, text: 'Hi', practice: false, paused: false, stuck: false, memberId: 'owner', why: null } as const
  await act(async () => { root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(GoingOut, { many }))) })
  const stop = () => act(async () => { [...box.querySelectorAll('button')].find(b => b.textContent === 'Stop')!.click() }), answer = (yes: boolean) => act(async () => { ask.answer(yes) })
  await stop(); expect(asked).toEqual(['pause'])
  await answer(false); expect(asked).toEqual(['pause', 'go'])
  await stop(); await answer(true); expect(asked.slice(2)).toEqual(['pause', 'stop'])
  await act(async () => root.unmount())
})
