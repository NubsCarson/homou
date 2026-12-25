import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
/** Cloudflare keeps the page running the way it did on this day. */
export const COMPATIBLE = '2026-12-01'
export type Built = { main: string; modules: { name: string; code: string }[]; hash: string }

/** Turns the page and everything it imports into plain JavaScript, one module per file. Runs on the Mac, just before an upload. */
export function buildPage(entry = path.join(import.meta.dirname, 'worker.ts')): Built {
  const modules = new Map<string, string>()
  const nameOf = (file: string) => path.relative(ROOT, file).replace(/[^\w.-]/g, '_').replace(/\.ts$/, '.js')
  const add = (file: string) => {
    const name = nameOf(file)
    if (modules.has(name)) return name
    modules.set(name, '')
    const code = stripTypeScriptTypes(fs.readFileSync(file, 'utf8'))
      .replace(/^((?:import|export)\b[^'"`;]*?\bfrom\s*|import\s*)(['"])([^'"]+)\2/gm, (_, before: string, quote: string, from: string) => {
        if (!from.startsWith('.')) throw new Error(`${name} imports "${from}". The public page can only use files from this project.`)
        return `${before}${quote}./${add(path.resolve(path.dirname(file), from))}${quote}`
      })
    modules.set(name, code)
    return name
  }
  const main = add(entry), list = [...modules].map(([name, code]) => ({ name, code })).sort((a, b) => a.name < b.name ? -1 : 1)
  return { main, modules: list, hash: createHash('sha256').update(JSON.stringify([COMPATIBLE, list])).digest('hex').slice(0, 12) }
}
