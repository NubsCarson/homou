import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import '../server/ai/all-tools.ts'
import { findTool } from '../server/ai/registry.ts'
import { lookAt } from '../server/ai/screen.ts'
import { seed } from '../server/db/seed.ts'
import { TooltipProvider } from '../web/src/components/ui/tooltip'

// The email parts need a browser as soon as they load, and nothing here shows an email.
vi.mock('../web/src/features/conversations/data', () => ({ plainText: String }))
vi.mock('../web/src/features/conversations/email-body', () => ({ EmailBody: () => null }))
vi.mock('../web/src/features/conversations/email-editor', () => ({ EmailEditor: () => null }))
vi.hoisted(() => { vi.stubGlobal('window', { addEventListener() {} }); vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} }) })

const WEB = path.join(import.meta.dirname, '../web/src')
const files = readdirSync(WEB, { recursive: true, encoding: 'utf8' }).filter(f => /\.tsx?$/.test(f)).map(f => ({ f, code: readFileSync(path.join(WEB, f), 'utf8') }))

describe('the buttons at the top right', () => {
  it('are the dialer, light or dark, and Ask AI, on every screen, and Settings is the last line of the menu', () => {
    const shell = files.find(({ f }) => f.endsWith('shell.tsx'))!.code, [, top] = shell.split('<div data-top-buttons'), order = ["'Close dialer' : 'Open dialer'", "'Light mode' : 'Dark mode'", '<AskButton'].map(what => top.indexOf(what))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order[0]).toBeGreaterThan(0)
    expect(shell).toMatch(/<NavItem to="\/settings"[^>]*\/><\/SidebarMenu>\s*<\/SidebarFooter>/)
  })
  it('says what it does and whether the panel is open', async () => {
    const { AskButton } = await import('../web/src/features/ai/assistant-panel')
    const html = (open: boolean) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TooltipProvider, null, createElement(AskButton, { open, onClick: () => {} }))))
    expect(html(false)).toMatch(/aria-label="Ask AI about this" aria-expanded="false"/)
    expect(html(true)).toMatch(/aria-label="Close Ask AI" aria-expanded="true"/)
  })
  it('gets its room in every top bar, also in one a screen draws itself', () => {
    const bars = files.filter(({ f, code }) => !f.startsWith('components/ui') && code.includes('<SidebarTrigger'))
    expect(bars.length).toBeGreaterThan(1)
    expect(bars.filter(({ code }) => !code.includes('pr-(--top-end)')).map(b => b.f)).toEqual([])
  })
})

describe('Ask AI in the menu', () => {
  it('goes back to the chat you last had open', async () => {
    const { chatPath, openThread } = await import('../web/src/features/chat/store')
    expect(chatPath()).toBe('/chat')
    openThread('t1')
    expect([chatPath(), chatPath('t2'), chatPath(null)]).toEqual(['/chat/t1', '/chat/t2', '/chat'])
    openThread(null)
    expect(chatPath()).toBe('/chat')
  })
  it('is the only name for it', () => { expect(files.filter(({ code }) => /AI chat\b/.test(code)).map(x => x.f)).toEqual([]) })
})

describe('what AI knows about itself', () => {
  beforeAll(() => { seed() })
  it('calls its own page by the name in the menu', () => {
    expect([lookAt('/chat').label, lookAt('/chat/t1').label]).toEqual(['Ask AI', 'Ask AI'])
    expect(findTool('open_screen')!.title!({ path: '/chat' })).toBe('Open Ask AI')
  })
})
