import fs from 'node:fs'
import { expect, it } from 'vitest'
// @ts-expect-error plain JavaScript, so that it also runs by itself
import { FILE, line, shipped } from '../scripts/notices.mjs'

it('names everything that people get, in the version they get. "npm run notices" writes it anew', () => {
  const said = new Set(fs.readFileSync(FILE, 'utf8').split('\n')), parts = shipped() as { name: string }[]
  expect(parts.map(p => p.name)).toEqual(expect.arrayContaining(['react', 'hono', 'better-sqlite3', 'lucide-react', '@fontsource-variable/geist', 'electron-updater']))
  expect((parts.map(line) as string[]).filter(l => !said.has(l))).toEqual([])
})
