// Runs test files of the project inside Cloudflare's own runtime: CRM_MINIFLARE=... node host/cloudflare/tests/suite/run.mjs tests/core.test.ts ...
// The clock there is UTC and there is no disk, so what a test does with files of its own is skipped by name below.
import fs from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'
import { brought, common, COMPATIBLE, FILES, make, PACKAGES, swap } from '../../../../scripts/build-cloudflare.mjs'
import { MASTER, runtime } from '../start.ts'

const here = import.meta.dirname, root = path.resolve(here, '../../../..'), own = f => path.join(here, '../..', f)
const swaps = { ...Object.fromEntries(Object.entries(PACKAGES).map(([k, v]) => [k, own(v)])), vitest: path.join(here, 'vitest.ts'), 'node:http': path.join(here, 'http.ts'), 'node:https': path.join(here, 'http.ts') }
const files = Object.fromEntries(Object.entries(FILES).map(([k, v]) => [path.join(root, k), own(v)]))
/** The end of a call that opens at `open`. Good enough for the style of this project. */
function endOf(text, open) { let depth = 0; for (let i = open; i < text.length; i++) { const c = text[i]; if (c === "'" || c === '"' || c === '`') { for (i++; text[i] !== c; i++) if (text[i] === '\\') i++; continue } if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); continue } if (c === '(') depth++; else if (c === ')' && !--depth) return i + 1 } }

async function one(file) {
  const { Miniflare, convertV4MiniflareOptions, Response, Log, LogLevel } = await runtime(), abs = path.resolve(root, file), mocks = new Map()
  let source = fs.readFileSync(abs, 'utf8'), front = ''
  // vitest moves these to the top before anything is loaded.
  for (let m; (m = /^(?:const [^\n=]+= vi\.hoisted\(|vi\.mock\()/m.exec(source));) {
    const end = endOf(source, m.index + m[0].length - 1), text = source.slice(m.index, end)
    source = source.slice(0, m.index) + source.slice(end).replace(/^;/, '')
    if (text.startsWith('const')) { front += `export ${text}\n`; continue }
    const spec = /vi\.mock\(\s*'([^']+)'/.exec(text)[1], id = spec.startsWith('.') ? path.resolve(path.dirname(abs), spec) : spec
    mocks.set(id, spec)
    front += `await __mock(${JSON.stringify(id)}, () => import(${JSON.stringify(`real:${id}`)}), ${text.slice(text.indexOf(',') + 1, -1)})\n`
  }
  const borrowed = front ? [...source.matchAll(/^import \{([^}]*)\} from '([^']+)'/gm)].flatMap(([, list, from]) => list.split(',').map(n => n.trim()).filter(n => n && !n.startsWith('type ') && from !== 'vitest' && new RegExp(`\\b${n.split(' as ').pop()}\\b`).test(front)).map(n => `import { ${n} } from '${from}'\n`)).join('') : ''
  const names = [...front.matchAll(/^export const (\{[^}]*\}|\w+)/gm)].flatMap(m => m[1].replace(/[{}\s]/g, '').split(',').map(n => n.split(':').pop()))
  const plugin = { name: 'one test', setup(b) {
    b.onResolve({ filter: /^real:/ }, async a => { const id = a.path.slice(5); if (id.startsWith('/')) return { path: files[id] ?? id }; if (id in swaps) return { path: swaps[id] }; return id.startsWith('node:') ? { path: id, external: true } : b.resolve(id, { resolveDir: root, kind: 'import-statement', pluginData: 'real' }) })
    b.onResolve({ filter: /^crm:front$/ }, () => ({ path: 'front', namespace: 'front' }))
    b.onLoad({ filter: /.*/, namespace: 'front' }, () => ({ loader: 'ts', resolveDir: path.dirname(abs), contents: `import { vi } from 'vitest'\n${borrowed}async function __mock(id: string, real: () => Promise<any>, make?: any) { const r = await real(); (globalThis as any).__real[id] = r.default && Object.keys(r).length === 1 ? r.default : r; (globalThis as any).__mocks[id] = make ? await make(async () => r) : r }\n${front}` }))
    b.onResolve({ filter: /.*/ }, a => {
      if (a.pluginData === 'real' || a.namespace === 'mocked') return
      const full = a.path.startsWith('.') ? path.resolve(a.resolveDir, a.path) : a.path
      if (mocks.has(full)) return { path: full, namespace: 'mocked' }
      if (a.path in swaps && a.importer !== swaps[a.path]) return { path: swaps[a.path] }
      if (full in files && a.importer !== files[full]) return { path: files[full] }
      if (/^(@\/|@shared\/)/.test(a.path)) return b.resolve(`./${a.path.replace('@shared/', 'shared/').replace('@/', 'web/src/')}`, { resolveDir: root, kind: a.kind })
    })
    b.onLoad({ filter: /.*/, namespace: 'mocked' }, async a => {
      const keys = a.path.startsWith('/') ? [...fs.readFileSync(a.path, 'utf8').matchAll(/^export (?:async )?(?:function\*?|const|let|class) (\w+)/gm)].map(m => m[1]) : a.path.startsWith('@anthropic') ? ['query', 'createSdkMcpServer', 'tool'] : [...new Set([...Object.keys(await import(a.path)), 'default'])]
      return { loader: 'js', contents: `Object.defineProperty(exports, '__esModule', { value: true })\nfor (const k of ${JSON.stringify(keys)}) Object.defineProperty(exports, k, { enumerable: true, get: () => (k in (globalThis.__mocks[${JSON.stringify(a.path)}] ?? {}) ? globalThis.__mocks : globalThis.__real)[${JSON.stringify(a.path)}]?.[k] })` }
    })
    b.onLoad({ filter: new RegExp(`${path.basename(abs).replaceAll('.', '\\.')}$`) }, () => ({ loader: 'ts', resolveDir: path.dirname(abs), contents: `${front ? `import ${names.length ? `{ ${names.join(', ')} } from ` : ''}'crm:front'\n` : ''}${source}` }))
  } }
  const made = await build({ ...common, metafile: false, format: 'esm', target: 'esnext', inject: [own('date.ts')], logLevel: 'error', jsx: 'automatic', plugins: [plugin, swap({}, {})], banner: { js: "import { createRequire as __make } from 'node:module'; const require = __make('/app/x.js');" },
    stdin: { resolveDir: root, loader: 'ts', contents: `import { runAll } from 'vitest'\nexport { loopback } from 'node:http'\nexport async function run() { await import(${JSON.stringify(abs)}); return runAll() }` } })
  const { modules } = await parts, reader = modules.find(m => m.name === 'reader.js').code
  const all = [['worker.js', fs.readFileSync(path.join(here, 'worker.js'), 'utf8')], ['test.js', made.outputFiles[0].text], ['reader.js', reader], ['files.js', `export default ${JSON.stringify(await brought())}`]]
  const flare = new Miniflare({ telemetry: { enabled: false }, ...convertV4MiniflareOptions({ cf: false, name: 'crm', host: '127.0.0.1', port: 0, log: new Log(process.env.LOUD ? LogLevel.INFO : LogLevel.NONE), modulesRoot: '/w', modules: all.map(([p, contents]) => ({ type: 'ESModule', path: `/w/${p}`, contents })), compatibilityDate: COMPATIBLE, compatibilityFlags: ['nodejs_compat'], durableObjects: { CRM: { className: 'Crm', useSQLite: true, unsafePreventEviction: true } }, bindings: { CRM_MASTER_KEY: MASTER }, outboundService: () => new Response('no', { status: 503 }) }) })
  try { await flare.ready; const text = await (await flare.dispatchFetch('http://x/')).text(); try { return JSON.parse(text) } catch { throw new Error(text.slice(0, 600)) } } catch (err) { return [{ name: 'runtime', ok: false, error: String(err?.stack ?? err) }] } finally { await flare.dispose() }
}
const parts = make({ minify: false }), wanted = process.argv.slice(2).filter(a => !a.startsWith('-'))
let failed = 0
for (const f of wanted) {
  let r
  try { r = await one(f) } catch (err) { r = [{ name: 'build', ok: false, error: String(err?.message ?? err).slice(0, 800) }] }
  const bad = r.filter(x => !x.ok), skipped = r.filter(x => x.skipped).length
  failed += bad.length
  console.log(`${f}: ${r.length - bad.length - skipped} of ${r.length} passed${skipped ? `, ${skipped} skipped` : ''}`)
  for (const b of bad.slice(0, Number(process.env.SHOW ?? 5))) console.log(`   x ${b.name}\n     ${b.error.split('\n').slice(0, Number(process.env.LINES_OF ?? 2)).join('\n     ').slice(0, Number(process.env.WIDE ?? 900))}`)
}
process.exit(failed ? 1 : 0)
