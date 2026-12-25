import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'

const root = path.resolve(import.meta.dirname, '..'), css = fs.readFileSync(path.join(root, 'web/src/index.css'), 'utf8')
type Rgb = number[]

/** The values of one block in the stylesheet, such as `.dark.glass { ... }`. */
const values = (selector: string) => Object.fromEntries([...css.slice(css.indexOf(`\n${selector} {`)).split('\n}')[0].matchAll(/(--[\w-]+): ([^;]+);/g)].map(m => [m[1], m[2]]))
/** An oklch colour as red, green, blue and how much it covers, with `--clear` filled in. */
function color(value: string, clear: number): [Rgb, number] {
  const text = value.replace(/calc\(([\d.]+) ([+-]) ([\d.]+) \* var\(--clear\)\)/g, (_, from, sign, by) => String(Number(from) + (sign === '+' ? 1 : -1) * Number(by) * clear))
  const [, l, c, h, , a = '1'] = /oklch\(([\d.]+) ([\d.]+) ([\d.]+)( \/ (.+))?\)$/.exec(text)!
  const [L, C, H] = [Number(l), Number(c), Number(h) * Math.PI / 180], A = C * Math.cos(H), B = C * Math.sin(H)
  const [x, y, z] = [L + 0.3963377774 * A + 0.2158037573 * B, L - 0.1055613458 * A - 0.0638541728 * B, L - 0.0894841775 * A - 1.291485548 * B].map(v => v ** 3)
  const linear = [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z]
  const cover = /calc\(([\d.]+)% - ([\d.]+)%/.exec(a), plain = Number.parseFloat(a) / (a.includes('%') ? 100 : 1)
  return [linear.map(v => 255 * Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))), cover ? (Number(cover[1]) - Number(cover[2]) * clear) / 100 : plain]
}
const over = ([top, a]: [Rgb, number], under: Rgb): Rgb => top.map((v, i) => v * a + under[i] * (1 - a))
const light = (c: Rgb) => c.map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a: Rgb, b: Rgb) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }

describe('glass', () => {
  // What macOS makes of a white, black, red, green and blue desktop, measured. The pictures in lib/scenes.ts are kept within the same.
  const behind: Record<string, Rgb[]> = { '.dark.glass': [[142, 142, 142], [24, 24, 24], [142, 34, 25], [24, 142, 24], [24, 24, 142]], '.glass': [[114, 114, 114], [234, 234, 234], [234, 126, 118], [114, 234, 114], [114, 114, 234]] }
  for (const [selector, desktops] of Object.entries(behind)) for (const clear of [0, 0.7, 1]) {
    it(`keeps words readable over any desktop: ${selector}, ${clear * 100}% clear`, () => {
      const v = values(selector), get = (name: string) => color(v[name], clear)
      for (const desktop of desktops) {
        const pane = over(get('--pane'), desktop), row = over(get('--pane-fill'), pane), field = over(get('--pane-well'), pane)
        for (const on of [pane, row, field]) for (const word of ['--pane-foreground', '--pane-muted', '--pane-red']) expect(contrast(get(word)[0], on), `${word} on ${on.map(Math.round)}`).toBeGreaterThanOrEqual(4.5)
        expect(contrast(get('--pane-brand')[0], pane)).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
  // The sheet in the middle lies on the pane, and on it lie boxes, and grey pills in those.
  for (const clear of [0, 0.2, 1]) it(`keeps words readable in the middle, ${clear * 100}% clear`, () => {
    const solid = { ...values(':root'), ...values('.dark') }
    for (const [selector, words] of Object.entries({ '.dark.glass': values('.dark.glass .glass-work'), '.glass': { ...values(':root'), ...values('.glass .glass-work'), '--card': 'oklch(1 0 0 / 0%)', '--muted': 'oklch(1 0 0 / 0%)' } })) {
      const v = values(selector), all: Record<string, string> = { ...(selector === '.glass' ? {} : solid), ...words }, get = (name: string) => color(all[name], clear)
      for (const desktop of behind[selector]) {
        const sheet = over(color(v['--work'], clear), over(color(v['--pane'], clear), desktop)), box = over(get('--card'), sheet)
        for (const word of ['--foreground', '--muted-foreground', '--brand', '--destructive', '--success', '--warning']) expect(contrast(get(word)[0], box), `${word} on ${box.map(Math.round)}`).toBeGreaterThanOrEqual(4.5)
        expect(contrast(get('--muted-foreground')[0], over(get('--muted'), box))).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
  it('covers what scrolls under a bar that stays in place', () => {
    const css = fs.readFileSync(path.join(root, 'web/src/index.css'), 'utf8'), [, bar, not] = css.match(/\n  (\.glass \.sticky:is\([^{]+\)) \{\s*container-type[^{]*?&(:not\([^)]+\))::before \{[^}]*opacity: 0/)!
    // The same words, or the rule that hides the cover wins over the one that shows it.
    expect(css).toContain(`${bar}${not}::before { opacity: 1; }`)
  })
  it('gives what floats a surface that never lets a white or black page through', () => {
    // An email is a white page in dark too. What is behind is dimmed or lifted first, by the number in the filter.
    const dark = values('.dark.glass'), bright = values('.glass')
    const share = (v: Record<string, string>) => { const m = /calc\(([\d.]+)% - ([\d.]+)%/.exec(v['--float-clear'])!; return (Number(m[1]) - Number(m[2])) / 100 }
    const under = 255 * Number(/brightness\(([\d.]+)\)/.exec(dark['--float-behind'])![1])
    const words = /\n\.dark\.glass :is\(\.bg-popover[^{]+\{([^}]+)\}/.exec(css)![1]
    for (const [, name, value] of words.matchAll(/(--[\w-]+): ([^;]+);/g)) expect(contrast(color(value, 1)[0], over([color(dark['--float'], 1)[0], share(dark)], [under, under, under])), name).toBeGreaterThanOrEqual(4.5)
    expect(contrast(color('oklch(0.44 0.014 285.9)', 1)[0], over([color(bright['--float'], 1)[0], share(bright)], [0, 0, 0]))).toBeGreaterThanOrEqual(4.5)
  })
})

it('lets no words through a button that floats over them', () => {
  // In dark an outlined button is see-through, which is right everywhere but over a list.
  const floating = ['features/conversations/thread.tsx', 'features/workflows/ask-ai.tsx'].flatMap(file => [...fs.readFileSync(path.join(root, 'web/src', file), 'utf8').matchAll(/<Button [^>]*variant="outline"[^>]*className="([^"]*(?:absolute|pointer-events-auto)[^"]*)"/g)].map(m => m[1]))
  expect(floating).toHaveLength(2)
  for (const classes of floating) expect(classes).toMatch(/(^| )bg-popover .*dark:bg-popover dark:hover:bg-accent/)
})

describe('the look before the first paint', () => {
  function page(kept: Record<string, string>, asks: string[] = [], app?: { glass: boolean }, full = false) {
    const classes = new Set<string>(), style: Record<string, string> = {}
    const html = { dataset: {}, classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name) } }, style: Object.assign(style, { setProperty: (name: string, value: unknown) => { style[name] = String(value) } }) }
    const window: Record<string, unknown> = { crmApp: app, navigator: app ? { windowControlsOverlay: { visible: !full } } : {}, document: { documentElement: html }, localStorage: { getItem: (k: string) => kept[k] ?? null }, matchMedia: (query: string) => ({ matches: asks.some(a => query.includes(a)) }) }
    window.window = window
    vm.runInNewContext(fs.readFileSync(path.join(root, 'web/public/theme.js'), 'utf8'), window)
    return { classes: [...classes].filter(c => ['dark', 'glass', 'see-through'].includes(c)).sort().join(' '), style }
  }
  const on = { look: '{"glass":true,"clear":0.4}', 'look-dark': 'data:night', 'look-light': 'data:day' }

  it('is solid and follows the computer until something is chosen', () => {
    expect(page({}).classes).toBe('')
    expect(page({}, ['prefers-color-scheme: dark']).classes).toBe('dark')
    expect(page({ theme: 'light' }, ['prefers-color-scheme: dark']).classes).toBe('')
  })
  it('shows the picture that goes with light or dark', () => {
    expect(page({ ...on, theme: 'dark' })).toMatchObject({ classes: 'dark glass', style: { backgroundImage: 'url(data:night)', '--clear': '0.4' } })
    expect(page({ ...on, theme: 'light' })).toMatchObject({ classes: 'glass', style: { backgroundImage: 'url(data:day)' } })
  })
  it('shows the desktop where the window can', () => {
    expect(page({ ...on, theme: 'dark' }, [], { glass: true })).toMatchObject({ classes: 'dark glass see-through', style: { backgroundImage: '' } })
    expect(page({ ...on, theme: 'dark' }, [], { glass: false }).classes).toBe('dark glass')
  })
  it('takes the picture in full screen, where nothing is behind the window', () => {
    expect(page({ ...on, theme: 'dark' }, [], { glass: true }, true)).toMatchObject({ classes: 'dark glass', style: { backgroundImage: 'url(data:night)' } })
  })
  it('stays solid for who asked the computer for less transparency or more contrast', () => {
    for (const ask of ['prefers-reduced-transparency: reduce', 'prefers-contrast: more', 'forced-colors: active']) expect(page({ ...on, theme: 'dark' }, [ask], { glass: true })).toMatchObject({ classes: 'dark', style: { backgroundImage: '' } })
  })
})

describe('from one look to the next', () => {
  type Told = { at: number; glass: boolean; theme: string }
  /** lib/look.ts in a page that is the app's window, with a browser that fades. */
  async function app(theme: string, glass: boolean) {
    vi.resetModules()
    vi.useFakeTimers()
    const kept: Record<string, string> = { theme, look: JSON.stringify({ glass, clear: 0.2 }) }, told: Told[] = [], start = Date.now(), data: Record<string, string> = {}
    const window = {
      crmApp: { glass: true, listen: () => () => {}, send: async (c: { do: string; glass: boolean; theme: string }) => { if (c.do === 'look') told.push({ at: Date.now() - start, glass: c.glass, theme: c.theme }) } }, addEventListener: () => {}, removeEventListener: () => {},
      showLook: Object.assign((look: { glass?: boolean }, t: string) => (window.showLook.last = { glass: !!look.glass, desktop: !!look.glass, dark: t === 'dark' }), { last: { glass, desktop: glass, dark: theme === 'dark' } }),
    }
    vi.stubGlobal('window', window)
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('matchMedia', () => ({ addEventListener: () => {} }))
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v } })
    vi.stubGlobal('document', { documentElement: { dataset: data }, startViewTransition: (fn: () => Promise<void>) => ({ ready: Promise.resolve(), finished: fn().then(() => new Promise(done => setTimeout(done, 450))) }) })
    const look = await import('../web/src/lib/look.ts')
    return { ...look, kept, told, data }
  }
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it('puts the desktop behind glass at once, and takes it away only after the glass has faded', async () => {
    const { fade, setLook, told, data } = await app('dark', false)
    void fade(() => setLook({ glass: true }))
    await vi.advanceTimersByTimeAsync(1000)
    expect(told).toEqual([{ at: 0, glass: true, theme: 'dark' }])
    told.length = 0
    const done = fade(() => setLook({ glass: false }))
    await vi.advanceTimersByTimeAsync(440)
    expect([told, data.behind]).toEqual([[], 'stays'])
    await vi.advanceTimersByTimeAsync(100)
    await done
    expect([told.map(t => t.glass), data.behind]).toEqual([[false], undefined])
  })
  it('changes what is behind the glass halfway from dark to light, while it is covered', async () => {
    const { fade, showLook, told, kept, data } = await app('dark', true)
    void fade(() => { kept.theme = 'light'; showLook() })
    await vi.advanceTimersByTimeAsync(200)
    expect([told, data.behind]).toEqual([[], 'changes'])
    await vi.advanceTimersByTimeAsync(400)
    expect(told).toEqual([{ at: 225, glass: true, theme: 'light' }])
  })
  it('makes every Mac window with the material, or glass that is switched on later turns black around what floats', () => {
    const main = fs.readFileSync(path.join(root, 'desktop/main.ts'), 'utf8')
    expect(main).toMatch(/mac \? \{ visualEffectState: 'active', vibrancy: 'fullscreen-ui' \}/)
    expect(main).toMatch(/if \(mac && !style\.glass\) win\.setVibrancy\(null\)/)
  })
})
