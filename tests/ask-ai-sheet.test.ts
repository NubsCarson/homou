// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { Sheet, SheetContent } from '../web/src/components/ui/sheet'
import { SheetHead } from '../web/src/features/records/sheet'
import { setAskRoom } from '../web/src/lib/ask-room'
import { queryClient } from '../web/src/lib/queries'

it('has a button for Ask AI on a record sheet, because the sheet lies over the other one, until the panel is open next to it', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(document.createElement('div')), asked = vi.fn(), button = () => document.querySelector<HTMLElement>('[aria-label="Ask AI about this"]')
  window.addEventListener('crm:ask', asked)
  await act(async () => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, createElement(Sheet, { open: true }, createElement(SheetContent, { showCloseButton: false, 'aria-describedby': undefined }, createElement(SheetHead, { kind: 'contact', id: 'c1', title: 'Maya Chen' })))))))
  button()!.click()
  expect(asked).toHaveBeenCalledOnce()
  await act(async () => setAskRoom(384))
  expect(button()).toBeNull()
  await act(async () => setAskRoom(0))
  expect(button()).not.toBeNull()
  await act(async () => root.unmount())
})
