import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { LOGO_FROM, MARK, TAB_ICON, WORD } from '../shared/logo.ts'
import { page } from '../cloud/store.ts'

// The logo is drawn in logo/logo.svg and nowhere else. Everything that shows it was made from that by "npm run logo".
type Made = { texts: Record<string, string>; pictures: [file: string, size: number, svg: string][] }
const root = path.resolve(import.meta.dirname, '..'), read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n'), MAKE: string = path.join(root, 'logo/make.mjs')
const { all, stamp } = await import(MAKE) as { all: (source: string) => Made; stamp: (source: string) => string }, source = read('logo/logo.svg'), made = all(source)

describe('the logo', () => {
  it('is the one in logo.svg everywhere. If this fails, run "npm run logo"', () => {
    for (const [file, text] of Object.entries(made.texts)) expect(read(file), file).toBe(text)
    // The pictures are made in the same run, so they are as new as this.
    expect(LOGO_FROM).toBe(stamp(source))
  })
  it('has every picture in the size it is for', () => {
    for (const [file, size] of made.pictures) {
      const png = fs.readFileSync(path.join(root, file))
      expect([file, png.toString('latin1', 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([file, 'PNG', size, size])
    }
  })
  it('takes another drawing in one go', () => {
    const other = all(source.replaceAll(MARK.rest, 'M1 1H2V2Z').replaceAll('cx="8" cy="6" r="4"', 'cx="9" cy="9" r="3"'))
    for (const text of Object.values(other.texts)) expect(text).toMatch(/M1 1H2V2Z|cx="9"/)
    for (const [, , svg] of other.pictures) expect(svg).toContain('cx="9" cy="9" r="3"')
    expect(other.texts['shared/logo.ts']).toContain('dot: [9,9,3]')
  })
  it('has a dot for the light of the opening to land in, on its own and in the word', () => {
    for (const { dot: [x, y, r] } of [MARK, WORD]) expect(x >= r && y >= r && r > 0).toBe(true)
    expect(read('web/src/components/app/shell.tsx')).toMatch(/data-film="mark"[^>]*><Mark /)
    expect(read('web/src/features/opening/opening.tsx')).toMatch(/data-part="mark"[^>]*>\s*<Mark bare /)
  })
  it('is drawn nowhere by hand', () => {
    const files = ['web/src', 'cloud', 'server', 'desktop'].flatMap(dir => fs.readdirSync(path.join(root, dir), { recursive: true }).map(f => `${dir}/${String(f)}`)).filter(f => /\.(?:tsx?|html|css|js)$/.test(f))
    for (const file of files) for (const shape of [MARK.rest, WORD.h, WORD.letters]) expect(read(file).includes(shape), file).toBe(false)
  })
  it('is in the browser tab of the public pages, which are allowed to show it', async () => {
    const res = page('Gone'), csp = res.headers.get('content-security-policy')!
    expect(await res.text()).toContain(`<link rel="icon" href="${TAB_ICON}">`)
    expect(csp).toContain('img-src data:')
    expect(TAB_ICON).not.toMatch(/["<>\n]/)
  })
})
it('gives a phone an icon and a window of its own', () => {
  const manifest = JSON.parse(read('web/public/app.webmanifest')), sizes = Object.fromEntries(made.pictures.map(([file, size]) => [file, `${size}x${size}`]))
  expect(read('web/index.html')).toContain('<link rel="manifest" href="/app.webmanifest" />'); expect(manifest).toMatchObject({ name: 'Homou', start_url: '/', display: 'standalone' })
  for (const icon of manifest.icons) expect(sizes[`web/public${icon.src}`], icon.src).toBe(icon.sizes)
})
