import { QueryClientProvider } from '@tanstack/react-query'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostView } from '../shared/host.ts'
import { vercel } from '../server/host/vercel.ts'

vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', {})
vi.stubGlobal('location', { search: '?stay', hash: '', pathname: '/', assign: () => {} })
const { queryClient } = await import('../web/src/lib/queries')
const { ConfirmProvider } = await import('../web/src/components/app/confirm')
const { HOST } = await import('../web/src/features/settings/online-going')
const { Away } = await import('../web/src/features/settings/online-away')
const { OnlineSettings } = await import('../web/src/features/settings/online')

const VIEW: HostView = { phase: 'away', online: false, host: { key: 'vercel', name: 'Vercel' }, address: 'https://crm.example.com', since: 1, lines: ['Stopping it for a moment'], share: null, busy: false, problem: null, version: '1.1.0', onlineVersion: '1.0.0', cards: [vercel.card], leftover: false, runsOn: false, up: true, domain: null, connected: { vercel: { account: 'Example Studio' } }, stored: null }
/** What stands on the page of the computer. */
function page(el: ReactElement, more: Partial<HostView>) {
  queryClient.setQueryData(HOST, { ...VIEW, ...more })
  const html = renderToStaticMarkup(h(QueryClientProvider, { client: queryClient }, h(MemoryRouter, null, h(ConfirmProvider, null, el))))
  return { text: html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '), buttons: [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1].replace(/<[^>]*>/g, '')), field: /aria-label="A new token for Vercel"/.test(html) }
}
beforeEach(() => queryClient.clear())

describe('the page of the computer while the CRM runs online', () => {
  it('asks for a new token when the old one is not taken, and says where to make one', () => {
    for (const phase of ['away', 'updating'] as const) {
      const { field, buttons, text } = page(h(Away), { phase, problem: 'Vercel does not accept this token. Copy the whole token again, or make a new one.' })
      expect([field, buttons.includes('Try again'), text.includes('Make one at Vercel')], phase).toEqual([true, true, true])
    }
    expect(page(h(Away), { problem: 'Vercel has paused the project.' })).toMatchObject({ field: false, buttons: expect.arrayContaining(['Try again']) })
    expect(page(h(Away), {})).toMatchObject({ field: false, buttons: expect.not.arrayContaining(['Try again']) })
  })
  it('says that a copy still costs money only while it does', () => {
    expect(page(h(OnlineSettings), { phase: 'here', leftover: true, runsOn: true }).text).toContain('costs money')
    expect(page(h(OnlineSettings), { phase: 'here', leftover: true }).text).not.toContain('costs money')
  })
})
