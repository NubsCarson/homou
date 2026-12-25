// @vitest-environment jsdom
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, expect, it, vi } from 'vitest'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../web/src/components/ui/dialog.tsx'

// Where the keyboard goes when a dialog closes that something else on the screen opened.
beforeAll(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } }) })
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 30)) })
function Screen() {
  const [open, setOpen] = useState(false)
  return createElement('div', null,
    createElement('button', { id: 'opens', onClick: () => setOpen(true) }, 'Add'),
    createElement(Dialog, { open, onOpenChange: setOpen }, createElement(DialogContent, null, createElement(DialogTitle, null, 'New'), createElement(DialogDescription, null, 'Something new'), createElement('input', { id: 'name', autoFocus: true }))))
}
it.each([['by keyboard, it goes back to the button', true, 'opens'], ['with the mouse, nothing gets marked', false, '']])('%s', async (_name, byKeyboard, after) => {
  const matches = Element.prototype.matches
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, s: string) { return s === ':focus-visible' ? byKeyboard : matches.call(this, s) })
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(createElement(Screen)))
  const button = document.getElementById('opens')!
  button.focus()
  await act(async () => button.click())
  await settle()
  expect(document.activeElement?.id).toBe('name')
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  await settle()
  expect(document.querySelector('[role=dialog]')).toBeNull()
  expect(document.activeElement?.id).toBe(after)
  await act(async () => root.unmount())
  vi.restoreAllMocks()
})
