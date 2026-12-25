import fs from 'node:fs'
import path from 'node:path'
import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'

// The app has no title bar, so the window's own buttons lie in the top row of the page: left on a Mac, right on Windows and Linux. How that
// works is written in web/src/index.css. Here is what a new screen could forget.
const ROOT = path.join(import.meta.dirname, '..'), WEB = path.join(ROOT, 'web/src'), read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8')
type Tag = { file: string; name: string; classes: string; empty: boolean }
const tags: Tag[] = fs.readdirSync(WEB, { recursive: true, encoding: 'utf8' }).map(f => f.replaceAll('\\', '/')).filter(f => f.endsWith('.tsx') && !f.startsWith('components/ui/')).flatMap(file => {
  const code = fs.readFileSync(path.join(WEB, file), 'utf8'), found: Tag[] = [], text = (n: { start: number; end: number }) => code.slice(n.start, n.end)
  const walk = (node: any) => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object') return
    if (node.type === 'JSXOpeningElement') {
      const classes = node.attributes.find((a: any) => a.type === 'JSXAttribute' && a.name.name === 'className')
      found.push({ file, name: text(node.name), classes: classes ? text(classes) : '', empty: node.selfClosing })
    }
    Object.values(node).forEach(walk)
  }
  walk(parseSync(file, code).program)
  return found
})
const say = (t: Tag) => `${t.file}: <${t.name}> ${t.classes}`

/** Bars that are never at the very top of the window. A side sheet and a dialog keep clear by themselves. */
const FURTHER_DOWN: Record<string, string> = {
  'features/dashboards/widget-sheet.tsx': 'in a side sheet',
  'features/files/file-preview.tsx': 'in a dialog',
  'features/knowledge/source-sheet.tsx': 'in a side sheet',
  'features/leads/exports.tsx': 'under the bar of its page',
  'features/mailboxes/mailbox-sheet.tsx': 'in a side sheet',
  'features/opportunities/board.tsx': 'above a column of the board',
  'features/phone/phone-window.tsx': 'floats, and stops below the top row',
  'features/records/sheet.tsx': 'in a side sheet',
  'features/workflows/email-panel.tsx': 'beside the steps, and the preview in it',
  'features/workflows/person-sheet.tsx': 'in a side sheet',
  'pages/approvals.tsx': 'a heading on the page',
  'pages/home.tsx': 'a heading on the page',
  'pages/settings.tsx': 'a heading on the page',
}
const bars = tags.filter(t => t.name === 'header' || (/(^|[\s'"`])h-(1[1-6]\b|\(--top-h\))/.test(t.classes) && /\bborder-b\b/.test(t.classes)))
const top = tags.filter(t => /\btop-row\b/.test(t.classes))

describe('the top row of the window', () => {
  it('moves the window, wherever a bar is at the top', () => {
    expect(bars.filter(t => !top.includes(t) && !(t.file in FURTHER_DOWN)).map(say), 'A bar at the very top is a `top-row`, see web/src/index.css. One further down goes on the list in this test.').toEqual([])
    expect(Object.keys(FURTHER_DOWN).filter(file => !bars.some(t => t.file === file)), 'has no bar any more').toEqual([])
  })
  it('keeps the place of the buttons free on the left', () => {
    // The column next to a conversation is never the first one.
    const inside = (t: Tag) => t.empty || (t.file === 'pages/conversations.tsx' && t.classes === 'className="top-row glass-pane flex h-(--top-h) shrink-0 items-center border-b px-4"')
    // The header of an open conversation holds its room one level further in.
    const deeper = (t: Tag) => t.file === 'pages/conversations.tsx' && /@container/.test(t.classes)
    expect(top.length).toBeGreaterThan(8)
    expect(top.filter(t => !inside(t) && !deeper(t) && t.name !== 'SidebarHeader' && !/pl-(\(--top-start\)|\[[^\]]*--room-left)/.test(t.classes)).map(say)).toEqual([])
    expect(tags.some(t => t.file === 'pages/conversations.tsx' && /max-md:pl-\[max\(0\.75rem,var\(--room-left\)\)\]/.test(t.classes))).toBe(true)
    // In the menu they have a row of their own.
    expect(read('web/src/components/app/shell.tsx')).toMatch(/<SidebarHeader className="top-row [^>]*>(\s*\{\/\*.*\*\/\})?\s*<div className="mt-\[[^"]*--room-top-left/)
  })
  it('keeps the place of the buttons free on the right', () => {
    // One column of several, and a sheet that opens on the left.
    const inside = (t: Tag) => t.empty || t.name === 'SidebarHeader' || t.file === 'pages/chat.tsx' || t.file === 'pages/conversations.tsx'
    expect(top.filter(t => !inside(t) && !/pr-(\(--top-end\)|\[[^\]]*--room-right)/.test(t.classes)).map(say)).toEqual([])
    expect(tags.filter(t => t.file === 'pages/conversations.tsx' && /pr-\(--top-end\)/.test(t.classes))).toHaveLength(2)
    const shell = read('web/src/components/app/shell.tsx'), ends = [...shell.matchAll(/\[--top-end:([^\]]+)\]/g)].map(m => m[1])
    // Only with Ask AI open next to it a bar does not reach the edge.
    expect(ends.filter(e => !e.includes('var(--room-right)'))).toEqual(['1rem'])
    expect(read('web/src/features/ai/assistant-panel.tsx')).toMatch(/data-ask-button[^>]*absolute top-1\.5 right-\[calc\(0\.5rem\+var\(--room-right\)\)\][^>]*sm:right-\[calc\(0\.75rem\+var\(--room-right\)\)\]/)
  })
  it('is there on every screen', () => {
    const screens = [...read('web/src/app.tsx').matchAll(/lazy\(\(\) => import\('@\/(pages\/[\w-]+)'\)\)/g)].map(m => `${m[1]}.tsx`)
    expect(screens.length).toBeGreaterThan(15)
    // The registration only hands on to where it lives.
    const at = (file: string) => { const code = read(`web/src/${file}`), on = code.match(/^export \{ default \} from '(?:@\/|\.\.\/)([\w/.-]+)'/)?.[1]; return on ? `${on}.tsx` : file }
    expect(screens.map(at).filter(file => !tags.some(t => t.file === file && (t.name === 'Page' || /\btop-row\b/.test(t.classes))))).toEqual([])
  })
})

describe('what opens over a page', () => {
  it('has room for its whole height below the top row', () => {
    const dialogs = tags.filter(t => /(Dialog|AlertDialog)Content$/.test(t.name))
    expect(dialogs.length).toBeGreaterThan(20)
    // At the least height of the window nine tenths of it still fit.
    const tooTall = (c: string) => [...c.matchAll(/\b(?:max-)?h-\[(?:min\([^,]+,)?(\d+)[sd]?vh/g)].some(m => m[1] !== '100' && +m[1] > 90) || (/100[sd]?vh-/.test(c) && !c.includes('-var(--room-top)'))
    expect(dialogs.filter(t => tooTall(t.classes)).map(say)).toEqual([])
    for (const file of ['dialog', 'alert-dialog']) expect(read(`web/src/components/ui/${file}.tsx`)).toContain('translate-y-(--dialog-y)')
  })
  it('lets the window move in a side sheet too', () => {
    const sheet = read('web/src/components/ui/sheet.tsx')
    expect(sheet).toMatch(/"crmApp" in window && <SheetTop \/>\}\s*\{children\}/)
    expect(sheet).toMatch(/className="top-row pointer-events-none/)
  })
})

describe('the window', () => {
  const main = read('desktop/main.ts')
  it('has no title bar on any system, and says where its buttons are', () => {
    expect(main).toMatch(/new BrowserWindow\(\{\s*titleBarStyle: 'hidden', \.\.\.\(mac \? \{ titleBarOverlay: true, trafficLightPosition: lights\(1\) \} : \{ titleBarOverlay: corner\(1\)/)
  })
  it('puts its buttons in the middle of the top row, in every size of the page', () => {
    // 44 pixels is --top-h, and each round button is 14 pixels high.
    const at = (name: string, zoom: number, dark = true, opening = false) => new Function('nativeTheme', 'style', `return (${main.match(new RegExp(`const ${name} = \\(zoom: number\\) => (.+)`))![1]})`.replace(/zoom/g, String(zoom)))({ shouldUseDarkColors: dark }, { opening }) as { y: number; height: number; symbolColor: string }
    for (const zoom of [0.58, 0.8, 1, 1.2, 1.5, 2.07]) {
      expect(Math.abs(at('lights', zoom).y + 7 - 22 * zoom)).toBeLessThanOrEqual(0.5)
      expect(at('corner', zoom).height).toBeLessThanOrEqual(44 * zoom)
    }
    expect(main.match(/lineUp\(\)/g)!.length).toBeGreaterThanOrEqual(3)
    // The opening is black, also while the light look is tried in it.
    expect([at('corner', 1).symbolColor, at('corner', 1, false).symbolColor, at('corner', 1, false, true).symbolColor]).toEqual(['#f4f4f5', '#18181b', '#f4f4f5'])
  })
  it('can be moved before the CRM is there', () => {
    expect(read('desktop/start.html')).toMatch(/body \{[^}]*-webkit-app-region: drag[^}]*\}\s*button, code \{ -webkit-app-region: no-drag \}/)
  })
  it('asks nothing of a browser', () => {
    const css = read('web/src/index.css')
    expect(css).toContain('--room-left: env(titlebar-area-x, 0px);')
    expect(css).toContain('--room-right: max(0px, 100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw));')
    for (const rule of css.match(/^.*\{[^{}]*-webkit-app-region[^}]*\}/gm)!) expect(rule).toMatch(/^\.app /)
  })
})
