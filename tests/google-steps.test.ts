// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GoogleAppView } from '../shared/views.ts'
import { TeamAddress } from '../web/src/features/settings/google-account'
import { GoogleSetup } from '../web/src/features/settings/google-setup'
import { agentPrompt, consoleUrl, googleSteps, LINKS, personalSteps, type GoogleStep } from '../web/src/features/settings/google-steps'
import { queryClient as client } from '../web/src/lib/queries'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const EMAIL = 'robin@example.com', BACK = 'http://localhost:4747/api/google/callback', ID = '998877665544-crmapp0000.apps.googleusercontent.com', NUMBER = ID.split('-')[0]
const about = { email: EMAIL, project: 'Homou', redirectUri: BACK }, WAYS = [['the long way', googleSteps, 'Homou', false], ['the shorter way', personalSteps, 'personal-mode-app', true]] as const
const onScreen = (text: string) => text.replace(/\*\*/g, ''), forAgent = (text: string) => text.replace(/\*\*(.+?)\*\*/g, '"$1"')
const said = (s: GoogleStep) => [s.why ?? '', ...s.lines.flatMap(l => [l.part ?? '', l.do, l.copy ?? '', ...(l.but ?? [])])].filter(Boolean)

const app = (more: Partial<GoogleAppView> = {}): GoogleAppView => ({ ready: false, clientId: null, personal: false, redirectUri: BACK, done: { app: false, address: null, apis: null, published: null }, ...more })
const ready = (done: Partial<GoogleAppView['done']> = {}) => app({ ready: true, clientId: ID, done: { app: true, address: true, apis: null, published: null, ...done } })
let root: Root, box: HTMLElement, copied: string[], saved: Record<string, any>
const show = async (view: GoogleAppView, props: object = {}) => {
  client.setQueryData(['google', 'status'], { connected: false, email: null, app: view }); client.setQueryData(['me'], { email: EMAIL, alone: true, team: [] }); client.setQueryData(['prefs'], saved)
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(GoogleSetup, { app: view, ...props }, 'Sign in here'))))
}
const button = (name: string | RegExp) => [...box.querySelectorAll('button')].find(b => (typeof name === 'string' ? b.textContent === name || b.getAttribute('aria-label') === name : name.test(b.textContent!)))
const press = (name: string | RegExp) => act(async () => { button(name)!.click(); await new Promise(r => setTimeout(r, 20)) })
const title = (name: string) => [...box.querySelectorAll<HTMLElement>('h4 button')].find(b => b.textContent!.endsWith(name))!
const openOnes = () => [...box.querySelectorAll('h4 [aria-expanded=true]')].map(b => b.textContent!.replace(/^\d+/, ''))
const type = (value: string) => act(async () => {
  const field = box.querySelector<HTMLInputElement>('input[type=email]')!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); field.focus(); field.blur()
  await new Promise(r => setTimeout(r, 20))
})
beforeEach(() => {
  copied = []; saved = {}
  Element.prototype.scrollIntoView = () => {}; window.matchMedia = (() => ({ matches: true })) as never
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { copied.push(t) } } })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { if (init?.method === 'PUT') saved = { ...saved, [url.split('/').at(-1)!]: JSON.parse(String(init.body)).value }; return Response.json({ ok: true }) })
  box = document.body.appendChild(document.createElement('div')); root = createRoot(box)
})
afterEach(() => { act(() => root.unmount()); box.remove(); client.clear(); vi.unstubAllGlobals() })

describe('the list of steps', () => {
  it('is in the order that works at Google', () => {
    const keys = googleSteps(about).map(s => s.key)
    expect(keys).toEqual(['project', 'apis', 'name', 'links', 'publish', 'client'])
    // "Publish app" is grey until Branding is filled in.
    expect(keys.indexOf('links')).toBeLessThan(keys.indexOf('publish'))
  })
  it.each(WAYS)('has every value, short lines and nothing half written in %s', (_, make, project) => {
    const steps = make({ ...about, project }), copies = steps.flatMap(s => s.lines.map(l => l.copy)).filter(Boolean)
    expect(copies).toContain(BACK)
    if (make === googleSteps) expect(copies).toEqual(['Homou', 'Homou', EMAIL, LINKS.home, LINKS.privacy, LINKS.domain, BACK])
    for (const s of steps) for (const text of [...said(s), s.worked, s.next]) {
      expect(text.split('**').length % 2, text).toBe(1)
      expect(text, text).not.toMatch(/undefined|null/)
      expect(text.length, text).toBeLessThan(190)
    }
  })
  it('names both places where nothing may go wrong, and all traps at Google', () => {
    const text = googleSteps(about).flatMap(said).join('\n')
    for (const trap of ['top left', 'top right', 'opens a new tab', '**New project**', '2-Step Verification', '**Internal**', 'User Data Policy', '**Missing domain: homou.io**', 'It is grey?', '**Push to production?**', 'Take the lower one', '**Authorized JavaScript origins**', 'only once', 'It says **Select a project**?', 'comes last', 'No red line?', 'links in these boxes already?', 'One is in the list already?', '**Make external**']) expect(text, trap).toContain(trap)
    expect(googleSteps(about)[2].lines.map(l => l.part).filter(Boolean)).toEqual(['App Information', 'Audience', 'Contact Information', 'Finish'])
  })
  it('opens Google with the right account and the right project, and works without knowing either', () => {
    expect(consoleUrl('auth/branding', null, EMAIL)).toBe('https://console.cloud.google.com/auth/branding?authuser=robin%40example.com')
    expect(consoleUrl('apis/enableflow?apiid=a,b', ID, EMAIL)).toBe(`https://console.cloud.google.com/apis/enableflow?apiid=a,b&project=${NUMBER}&authuser=robin%40example.com`)
    expect(consoleUrl('auth/clients')).toBe('https://console.cloud.google.com/auth/clients')
    expect(consoleUrl('auth/clients', null, 'sam')).toBe('https://console.cloud.google.com/auth/clients')
    const without = googleSteps({ ...about, email: '' })
    expect(without.flatMap(said).join('\n')).toContain('Sign in with the account you want to use')
    expect(agentPrompt(without, { email: '', project: 'Homou', personal: false })).toMatch(/Google account: ask me which one/)
  })
})

describe('the instructions for an AI agent', () => {
  it.each(WAYS)('say everything the screen says, in %s', async (_, make, project, personal) => {
    const steps = make({ ...about, project }), prompt = agentPrompt(steps, { email: EMAIL, project, personal })
    saved = { google_steps: { short: personal } }
    await show(app())
    for (const s of steps) {
      if (!openOnes().includes(s.title)) await act(async () => { title(s.title).click(); await new Promise(r => setTimeout(r, 20)) })
      expect(openOnes()).toEqual([s.title])
      expect(prompt).toContain(consoleUrl(s.path, null, EMAIL))
      expect(box.querySelector('h4 + div a')!.getAttribute('href')).toBe(consoleUrl(s.path, null, EMAIL))
      for (const text of said(s)) { expect(box.textContent).toContain(onScreen(text)); expect(prompt).toContain(forAgent(text)) }
      for (const l of s.lines) if (l.copy) { await press(`Copy ${l.copy}`); expect(copied.at(-1)).toBe(l.copy) }
    }
    await press('Copy the instructions')
    expect(copied.at(-1)).toBe(prompt)
  })
  it('leave signing in, saying yes and everything with the secret to the person', () => {
    for (const [, make, project, personal] of WAYS) {
      const steps = make({ ...about, project }), prompt = agentPrompt(steps, { email: EMAIL, project, personal }), mine = prompt.split('\n').filter(l => l.includes('I DO THIS MYSELF: '))
      expect(mine).toHaveLength(steps.flatMap(s => s.lines).filter(l => l.self).length)
      for (const words of ['Sign in as', 'Tick', 'Download JSON', personal ? 'Choose "Continue"' : 'Choose "Create", the blue button']) expect(mine.some(l => l.includes(words)), words).toBe(true)
      for (const rule of ['Never open, change or delete anything else', 'Never turn on billing', 'password, a code or a yes', 'never open, read, copy or repeat the secret or the file', 'Work in my own browser', 'filled in there already stays as it is', 'You do not have to ask me again', 'when I am signed in already, go on by yourself', `next to the one from step ${personal ? 1 : 6}. Homou then shows me each click`]) expect(prompt, rule).toContain(rule)
    }
  })
  it('have no secret and no name of an app in them, also when there was one before', async () => {
    await show(app({ ready: true, clientId: ID }), { replace: true })
    await press('Copy the instructions')
    expect(copied[0]).not.toMatch(/GOCSPX|googleusercontent|998877665544/)
    // The one before stays as it is.
    expect(copied[0]).toContain('Project: "Homou 2"')
  })
  it('say what comes next once they are copied, and open the place for the file', async () => {
    await show(app())
    expect(box.textContent).not.toContain('Copied. Now:')
    await press('Copy the instructions')
    expect(box.querySelector('[role=status]')!.textContent).toMatch(/Copied\. Now:.*Paste it.*Stay close.*Drop the file in below/)
    expect(openOnes()).toEqual(['Bring the file here'])
    // Another account makes them wrong again.
    await type('sam@example.com')
    expect(button('Copy the instructions')).toBeTruthy()
    await press('Copy the instructions')
    expect(copied.at(-1)).toContain('Google account: sam@example.com')
  })
  it('can be read, and stand there when the browser does not let them be copied', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    await show(app())
    expect(box.querySelector('pre')).toBeNull()
    await press('Copy the instructions')
    expect(box.querySelector('pre')!.textContent).toContain('STEP 6 OF 6')
    expect(box.textContent).not.toContain('Copied. Now:')
  })
})

describe('going through the steps', () => {
  it('opens one at a time, goes on when it is done, goes back, and is still there after loading anew', async () => {
    await show(app())
    expect(openOnes()).toEqual(['Open the right project'])
    await press('Done, next step')
    await press('Done, next step')
    expect(openOnes()).toEqual(['Give it a name'])
    expect(box.querySelectorAll('[aria-label=Done]')).toHaveLength(2)
    await act(async () => { title('Open the right project').click(); await new Promise(r => setTimeout(r, 20)) })
    expect(openOnes()).toEqual(['Open the right project'])
    // Back to where they were, not to the one after it.
    await press('Done, next step')
    expect(openOnes()).toEqual(['Give it a name'])
    act(() => root.unmount()); root = createRoot(box); client.clear()
    await show(app())
    expect(openOnes()).toEqual(['Give it a name'])
    for (let i = 0; i < 4; i++) await press('Done, next step')
    expect(openOnes()).toEqual(['Bring the file here'])
    expect(box.textContent).toContain('Drop the file here')
    // What somebody ticked off stays that way with the file. Another app begins at the first step.
    await show(ready())
    expect(box.querySelectorAll('[aria-label=Done]')).toHaveLength(7)
    await show(ready(), { replace: true })
    expect(openOnes()).toEqual(['Open the right project'])
    expect(box.querySelectorAll('[aria-label=Done]')).toHaveLength(0)
  })
  it('stays on the page at Google where it can, and says when a new one has to be opened', async () => {
    await show(app())
    const hint = 'Only if your page at Google is gone. Then the top left has to say Homou.', seen: boolean[] = []
    for (let i = 0; i < 6; i++) { seen.push(box.textContent!.includes(hint)); await press('Done, next step') }
    expect(seen).toEqual([false, true, false, true, true, true])
  })
  it('knows your address, keeps another one, and does without one that is none', async () => {
    await show(app())
    expect(box.querySelector<HTMLInputElement>('input[type=email]')!.value).toBe(EMAIL)
    await type('sam@example.com')
    expect(saved.google_steps.email).toBe('sam@example.com')
    expect(box.querySelector('h4 + div a')!.getAttribute('href')).toContain('authuser=sam%40example.com')
    await type('sam')
    expect(box.querySelector('h4 + div a')!.getAttribute('href')).not.toContain('authuser')
    expect(box.textContent).toContain('It has to say the address you want to use.')
  })
  it('changes to the shorter way and back', async () => {
    await show(app())
    await press('There is a shorter way')
    expect([...box.querySelectorAll('h4 button')].map(b => b.textContent!.replace(/^\d+/, ''))).toEqual(['Get the file for Homou', 'Turn on Gmail and Calendar', 'Bring the file here'])
    await press('Take the longer way')
    expect(box.querySelectorAll('h4 button')).toHaveLength(7)
  })
  it('folds up once the file is here, and only what is known to be wrong stays open', async () => {
    await show(ready())
    expect(openOnes()).toEqual([])
    expect(box.textContent).toContain('Sign in here')
    expect(box.textContent).not.toContain('Let your AI agent do it')
    // The project, its name and the file have to be there. Whether it is published is not known yet.
    expect(box.querySelectorAll('[aria-label=Done]')).toHaveLength(4)
    await show(ready({ published: false }))
    expect(box.textContent).toContain('Google signs you out after 7 days')
    expect(box.textContent).toContain('Choose Publish app.')
    expect(box.querySelector('h4 + div a')!.getAttribute('href')).toContain(`auth/audience?project=${NUMBER}`)
    await show(ready({ address: false }))
    expect(box.textContent).toContain('Google does not know this address yet')
    expect(button(`Copy ${BACK}`)).toBeTruthy()
    expect(box.textContent).not.toContain('Create client')
  })
})

describe('when the CRM has another address', () => {
  const NEW = 'https://crm.example.com/api/google/callback'
  const look = async (view: GoogleAppView, works = false) => {
    client.setQueryData(['google', 'status'], { connected: true, email: EMAIL, app: view, teamUri: { url: NEW, works } }); client.setQueryData(['me'], { email: EMAIL, alone: true, team: [] }); client.setQueryData(['prefs'], { google_steps: { email: 'sam@example.com' } })
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(TeamAddress))))
  }
  it('shows each click at Google until the owner says that it is there', async () => {
    await look({ ...ready(), redirectUri: NEW })
    expect(box.textContent).toMatch(/Tell Google about crm\.example\.com.*Accounts that are connected go on.*already stays/)
    expect(box.querySelector('a')!.getAttribute('href')).toBe(`https://console.cloud.google.com/auth/clients?project=${NUMBER}&authuser=sam%40example.com`)
    await press(`Copy ${NEW}`); expect(copied).toEqual([NEW])
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { asked.push(`${init.method} ${url}`); return Response.json({ connected: true, email: EMAIL, app: ready(), teamUri: { url: NEW, works: true } }) })
    await press('I added it')
    expect(asked).toEqual(['POST /api/google/address'])
    expect(box.textContent).toBe('')
  })
  it('says nothing when Google knows it, or before there is an app', async () => {
    await look(ready(), true); expect(box.textContent).toBe('')
    await look(app()); expect(box.textContent).toBe('')
  })
})
