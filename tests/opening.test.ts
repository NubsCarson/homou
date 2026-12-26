import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CONNECTIONS } from '../shared/connections.ts'
import { COMPANIES } from '../shared/models.ts'
import { NEEDS } from '../shared/needs.ts'
import { app } from '../server/app.ts'
import { seed } from '../server/db/seed.ts'
import { finishSetup } from '../server/services/setup.ts'
import { about, AI, choicesOf, GOALS, LOOKS, needed, needOf, START, step, steps } from '../web/src/features/opening/list.ts'
import { makeSound } from '../web/src/features/opening/sound.ts'

const root = path.resolve(import.meta.dirname, '..'), read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8')

describe('the scenes of the opening', () => {
  it('asks one thing after the other and leaves out connections nobody needs', () => {
    expect(steps(START)).toEqual(['name', 'business', 'look', 'about', 'pipeline', 'goals', 'people'])
    expect(steps({ goals: ['customers'], all: false })).toEqual(steps(START))
  })
  it('offers what the goals need, AI first and nothing twice', () => {
    expect(needed(['cold', 'texts', 'email', 'agents'])).toEqual(['ai', 'google', 'phone', 'cloud'])
    expect(needed(GOALS.map(g => g.key))).toEqual(['ai', 'google', 'phone', 'cloud', 'supabase'])
  })
  it('goes forward and back through the same scenes', () => {
    const s = { ...START, goals: ['texts', 'agents'] as const }, seen: string[] = []
    for (let at: string | null = s.at; at; at = step({ at, goals: [...s.goals], all: false }, 1)) seen.push(at)
    expect(seen).toEqual(['name', 'business', 'look', 'about', 'pipeline', 'goals', 'connect:ai', 'connect:phone', 'people'])
    for (let at: string | null = seen.at(-1)!; at; at = step({ at, goals: [...s.goals], all: false }, -1)) expect(at).toBe(seen.pop())
    expect(seen).toEqual([])
  })
  it('comes back to the whole list from any connection in it', () => {
    expect(step({ at: 'connect:github', goals: [], all: true }, 1)).toBe('all')
    expect(step({ at: 'connect:github', goals: [], all: true }, -1)).toBe('all')
    expect(step({ at: 'all', goals: [], all: true }, 1)).toBe('people')
    expect(step({ at: 'all', goals: [], all: true }, -1)).toBe('goals')
  })
  it('finds its way when a connection is not needed any more', () => {
    expect(step({ at: 'connect:phone', goals: [], all: false }, 1)).toBe('goals')
  })
  it('can say something about every connection there is', () => {
    for (const key of CONNECTIONS) expect(about(needOf(key))).toMatchObject({ why: expect.stringMatching(/\.$/), takes: expect.any(String) })
    // In the words of shared/needs.ts, and honest about the days it takes until texts reach US phones.
    expect(about('google').why).toBe(NEEDS.google.why)
    expect(about('phone').note).toContain(NEEDS.us_texts.takes)
    expect(LOOKS.map(l => l.key)).toEqual(['dark', 'light', 'glass'])
  })
})

it('never puts the steps of a connection, which are forms, into the form of the scene', () => {
  // The browser stops a form inside another one before the page hears of it, and loads the page anew.
  const [scene] = read('web/src/features/opening/scenes.tsx').split('data-panel')[0].split('<Scene ').slice(-1)
  expect(scene).toMatch(/^apart /)
})

it('offers no link to another page while a number is bought in it, because Home has to stay underneath', () => {
  const [, order] = read('web/src/features/settings/registration/card.tsx').split('function BuyingOrder(')
  expect(order).toMatch(/film = useFilm\(\)/)
  expect(order.match(/<Link /g)).toHaveLength(1)
  expect(order).toMatch(/\(film \? ' That is for after this setup\.' : <> <Link /)
})

it('keeps the way on in view next to a list that is longer than the window', () => {
  const [scene] = read('web/src/features/opening/scenes.tsx').split('function Everything()')[1].split('\n}')
  expect(scene).toMatch(/data-foot[^>]*'fixed bottom-3 z-1'[^>]*><On \/>/)
  expect(read('web/src/features/opening/opening.css')).toContain('[data-stage]:has([data-panel], [data-foot]) ~ [data-row] { opacity: 0')
})
it('offers every company with AI models in one scene, however many there are', () => {
  expect(AI.slice(0, 3)).toEqual(['claude', 'openai', 'openrouter'])
  expect([...choicesOf('ai')].sort()).toEqual([...COMPANIES].sort())
  expect(CONNECTIONS.filter(c => needOf(c) === 'ai').sort()).toEqual([...COMPANIES].sort())
  expect(choicesOf('claude')).toEqual(['claude'])
  expect(choicesOf('phone')).toEqual(['phone'])
})

describe('the look that is chosen', () => {
  const kept: Record<string, string> = {}, told: { glass: boolean; theme: string; opening: boolean }[] = []
  /** The page as it opens, from what is kept. */
  function open(opening?: string) {
    const classes = new Set<string>(), html = { dataset: opening ? { opening } : {}, classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name) } }, style: { setProperty: () => {} } }
    const window: Record<string, unknown> = { crmApp: { glass: true }, navigator: {}, document: { documentElement: html }, localStorage: { getItem: (k: string) => kept[k] ?? null }, matchMedia: () => ({ matches: false }) }
    vm.runInNewContext(read('web/public/theme.js'), Object.assign(window, { window }))
    return ['dark', 'glass'].filter(c => classes.has(c)).join(' ') || 'light'
  }
  async function page() {
    vi.resetModules()
    vi.useFakeTimers()
    for (const key of Object.keys(kept)) delete kept[key]
    told.length = 0
    const showLook = Object.assign((look: { glass?: boolean }, t: string | null) => (showLook.last = { glass: !!look.glass, desktop: !!look.glass, dark: t === 'dark' }), { last: { glass: false, desktop: false, dark: true } }), data: Record<string, string> = { opening: 'film' }
    vi.stubGlobal('window', { crmApp: { glass: true, listen: () => () => {}, send: async (c: any) => { if (c.do === 'look') told.push(c) } }, addEventListener: () => {}, removeEventListener: () => {}, showLook })
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('matchMedia', () => ({ addEventListener: () => {} }))
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v } })
    vi.stubGlobal('document', { documentElement: { dataset: data }, startViewTransition: (fn: () => Promise<void>) => ({ ready: Promise.resolve(), finished: fn().then(() => new Promise(done => setTimeout(done, 450))) }) })
    return { ...await import('../web/src/lib/look.ts'), data }
  }
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it.each(LOOKS)('$label is what the page and the window are in, and what they open in the next time', async ({ key, theme, glass }) => {
    const { fade, tryLook, keepLook, showLook, data } = await page()
    // Whatever was looked at before, one right after the other, and the opening going back to dark.
    for (const l of [...LOOKS, ...LOOKS]) { void fade(() => tryLook({ theme: l.theme, glass: l.glass })); await vi.advanceTimersByTimeAsync(60) }
    tryLook({ theme: 'dark', glass: false })
    void fade(() => keepLook({ theme, glass }))
    await vi.advanceTimersByTimeAsync(700)
    delete data.opening
    showLook()
    await vi.advanceTimersByTimeAsync(700)
    expect(told.at(-1)).toEqual({ do: 'look', theme, glass, opening: false })
    expect(open()).toBe(key === 'glass' ? 'dark glass' : key)
  })
  it('is kept before the last light is on, and shows only then', async () => {
    const { rememberLook, keepLook } = await page()
    rememberLook({ theme: 'light', glass: true })
    await vi.advanceTimersByTimeAsync(700)
    expect(told).toEqual([])
    expect(open()).toBe('glass')
    keepLook({ theme: 'light', glass: true })
    await vi.advanceTimersByTimeAsync(700)
    expect(told.at(-1)).toMatchObject({ theme: 'light', glass: true })
  })
  it('is black with its light until the opening was seen to the end', () => { kept.theme = 'light'; expect(open('first')).toBe('dark') })
})

describe('what the opening hands over to', () => {
  it('is still marked in the app', () => {
    const shell = read('web/src/components/app/shell.tsx'), home = read('web/src/pages/home.tsx')
    for (const part of ['mark', 'name']) expect(shell).toContain(`data-film="${part}"`)
    for (const part of ['home', 'hello']) expect(home).toContain(`data-film="${part}"`)
    expect(home).toContain('aria-label="Get set up"')
    // Its lists light up row by row (opening.css).
    expect(home).toMatch(/<section[\s\S]*<ul[\s\S]*<li/)
    expect(read('web/src/features/ai/assistant-panel.tsx')).toContain('data-ask-button')
  })
  it('has the same first picture in the app as in the page, so nothing jumps between them', () => {
    const light = (file: string) => [...read(file).matchAll(/radial-gradient\([^;]*\)(?=[; ]*\})/g)].map(m => m[0].replace(/\b0\./g, '.'))
    expect(light('web/index.html')).toHaveLength(2)
    expect(light('desktop/start.html')).toEqual(light('web/index.html'))
  })
})

describe('the sound', () => {
  /** Stands in for the browser's: every knob can be turned, and it says whether it was closed. */
  function listen() {
    const node = (): any => ({ connect: () => {}, start: () => {}, stop: () => {}, ...Object.fromEntries(['gain', 'frequency', 'detune', 'Q'].map(k => [k, { value: 0, ...Object.fromEntries(['cancelScheduledValues', 'setValueAtTime', 'linearRampToValueAtTime', 'setTargetAtTime'].map(f => [f, () => {}])) }])) })
    const heard = { made: 0, closed: 0 }
    vi.useFakeTimers()
    vi.stubGlobal('AudioContext', class {
      state = 'running'; currentTime = 0; sampleRate = 100; destination = node()
      constructor() { heard.made++ }
      createGain = node; createOscillator = node; createBiquadFilter = node; createConvolver = node
      createBuffer = (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) })
      async close() { if (this.state === 'closed') throw new Error('Cannot close a closed AudioContext'); this.state = 'closed'; heard.closed++ }
    })
    return heard
  }
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
  it('rings out after the lights are on, also when the opening is over by then', async () => {
    const heard = listen(), sound = makeSound()
    sound.start(); sound.start(); sound.answer(); sound.open(); sound.end()
    expect(heard).toEqual({ made: 1, closed: 0 })
    await vi.advanceTimersByTimeAsync(10_000)
    sound.end()
    expect(heard.closed).toBe(1)
  })
  it('stops at once when somebody leaves in the middle, and is never made for nobody', () => {
    const heard = listen(), quiet = makeSound()
    quiet.answer(); quiet.set(false); quiet.end()
    expect(heard.made).toBe(0)
    const sound = makeSound()
    sound.start(); sound.end(); sound.end()
    expect(heard).toEqual({ made: 1, closed: 1 })
  })
})

/** The page is made by the build. */
describe.skipIf(!fs.existsSync(path.join(root, 'dist/index.html')))('the page of a new copy', () => {
  const page = async (at: string) => (await app.request(`http://localhost:4747${at}`, { headers: { host: 'localhost:4747' } }, { door: 'home' })).text()
  beforeAll(() => seed())
  it('starts black at the front door only, until setup is over', async () => {
    expect(await page('/')).toContain('<html data-opening="first"')
    expect(await page('/settings')).not.toContain('data-opening="first" lang')
    finishSetup()
    expect(await page('/')).not.toContain('<html data-opening')
  })
})
