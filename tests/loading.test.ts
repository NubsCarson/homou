import { execFile } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, expect, it } from 'vitest'

const ROOT = path.join(import.meta.dirname, '..'), dir = mkdtempSync(path.join(tmpdir(), 'crm-load-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Runs in Node itself, because the test runner forgives circles. The mark on the address gives every file its own fresh copy of ours, packages are shared. */
const SCRIPT = `
  import { registerHooks } from 'node:module'
  const [root, ...files] = process.argv.slice(1), broken = [], loaded = new Map()
  registerHooks({
    resolve: (name, from, next) => { const r = next(name, from), mark = from.parentURL?.match(/\\?for=\\d+$/)?.[0]; return mark && r.url.startsWith(root) && !r.url.includes('node_modules') ? { ...r, url: r.url.replace(/\\?.*/, '') + mark } : r },
    load: (url, about, next) => { const file = url.replace(/\\?.*/, ''); if (!loaded.has(file)) loaded.set(file, { ...next(url, about), shortCircuit: true }); return loaded.get(file) },
  })
  for (const [i, file] of files.entries()) try { await import(root + file + '?for=' + i) } catch (err) { broken.push(file + ': ' + err) }
  process.stdout.write('\\nBroken:' + JSON.stringify(broken), () => process.exit(0))`

/** What a file of ours needs before it can start. Types are gone by then. */
const needs = (file: string) => [...readFileSync(file, 'utf8').matchAll(/^(?:import|export) (?!type\b)(?:([^'"]*?) from )?'(\.[^']+)'/gm)].filter(m => !/^\{(\s*type [^,}]+,?)+\s*\}$/.test(m[1] ?? '')).map(m => path.resolve(path.dirname(file), m[2]))
/** With everything those need in turn. */
function allNeeds(file: string) {
  const seen = new Set([file])
  for (const f of seen) for (const next of needs(f)) seen.add(next)
  return seen
}

// AI's tools use every service. A service that needs those tools to start is one import away from a circle, so what it wants from AI goes through server/lib/ai-hooks.ts.
it('starts every service without the tools of AI, and never in a circle with an AI file', () => {
  const dir = path.join(ROOT, 'server/services'), ai = path.join(ROOT, 'server/ai'), tools = path.join(ai, 'all-tools.ts')
  const wrong = readdirSync(dir).flatMap(n => {
    const service = path.join(dir, n)
    return needs(service).filter(f => f.startsWith(ai + path.sep) && (allNeeds(f).has(service) || allNeeds(f).has(tools))).map(f => `${n} needs ai/${path.basename(f)}`)
  })
  expect(allNeeds(path.join(ai, 'agents.ts')).has(tools)).toBe(true)
  expect(wrong).toEqual([])
})

// Modules that import each other in a circle only work when the right one is loaded first, which nobody notices until something loads another.
it('loads every service, workflow and AI file, whichever comes first', async () => {
  const all = ['services', 'workflows', 'ai'].flatMap(f => readdirSync(path.join(ROOT, 'server', f)).filter(n => n.endsWith('.ts')).map(n => `/server/${f}/${n}`))
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', SCRIPT, pathToFileURL(ROOT).href, ...all], { env: { ...process.env, CRM_DATA_DIR: dir }, maxBuffer: 1e8 })
  expect(all.length).toBeGreaterThan(40)
  expect(JSON.parse(stdout.split('\nBroken:')[1])).toEqual([])
}, 300_000)
