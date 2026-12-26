import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { AppError } from '../lib/errors.ts'
import { ROOT } from '../lib/paths.ts'

/**
 * The program of this CRM as one file for a Linux machine at a host: the server as it is here, the screens, and the packages it uses. Made on the spot from what is
 * in this folder or in the app, so what goes online is always the version one has, and nobody needs any tools.
 */
/** Only used in the browser, in the Mac app or for the Claude sign-in of a computer. */
const NOT = new Set(['electron-updater', 'cn', 'next-themes', 'react-resizable-panels'])
const LEFT_OUT = /\.(map|md|markdown|d\.[cm]?ts|tsbuildinfo|flow)$|^(LICEN[CS]E|CHANGELOG|HISTORY)/i
/** What the program is made of. Where it is run from its source, other things may lie next to it, such as keys, and whoever knows the name of the file that goes up can fetch it. */
const CODE = /\.(ts|js|json|sql)$/
type Entry = { name: string; from: string }

function* under(dir: string, name: string, skip: (rel: string, entry: fs.Dirent) => boolean): Generator<Entry> {
  for (const e of fs.readdirSync(path.join(dir, name), { withFileTypes: true })) {
    const rel = `${name}/${e.name}`
    if (skip(rel, e)) continue
    if (e.isDirectory()) yield* under(dir, rel, skip)
    else if (e.isFile()) yield { name: rel, from: path.join(dir, rel) }
  }
}
/** Every package the server uses, and what those use, each from where Node would find it. */
function packages(): Map<string, string> {
  const found = new Map<string, string>()
  const find = (name: string, from: string) => { for (let dir = from; ; dir = path.dirname(dir)) { const at = path.join(dir, 'node_modules', name); if (fs.existsSync(path.join(at, 'package.json'))) return at; if (path.dirname(dir) === dir) return null } }
  const visit = (name: string, from: string, to: string) => {
    if (NOT.has(name) || /^@anthropic-ai\/claude-agent-sdk-/.test(name)) return
    const real = find(name, from)
    if (!real) return
    // As flat as they lie here. A second version of the same package stays below the one that wants it.
    const top = `node_modules/${name}`, at = !found.has(top) || found.get(top) === real ? top : `${to}/node_modules/${name}`
    if (found.has(at)) return
    found.set(at, real)
    const json = JSON.parse(fs.readFileSync(path.join(real, 'package.json'), 'utf8')) as { dependencies?: object; optionalDependencies?: object; peerDependencies?: object }
    for (const next of Object.keys({ ...json.dependencies, ...json.optionalDependencies })) visit(next, real, at)
  }
  for (const name of Object.keys((JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { dependencies: object }).dependencies)) visit(name, ROOT, '.')
  return found
}
function entries(): Entry[] {
  const out: Entry[] = [{ name: 'package.json', from: path.join(ROOT, 'package.json') }]
  for (const part of ['server', 'shared', 'cloud', 'dist', 'host/vercel']) if (fs.existsSync(path.join(ROOT, part))) out.push(...under(ROOT, part, (rel, e) => e.name.startsWith('.') || (e.isFile() && part !== 'dist' && !CODE.test(e.name)) || rel === 'host/vercel/door'))
  for (const [name, real] of packages()) for (const e of under(real, '.', (rel, d) => d.name === 'node_modules' || LEFT_OUT.test(d.name) || (name.endsWith('/better-sqlite3') && (/^\.\/(deps|src)$/.test(rel) || (rel.endsWith('.node') && !rel.endsWith('/linux-x64.node')))))) out.push({ name: `${name}${e.name.slice(1)}`, from: e.from })
  return out.sort((a, b) => (a.name < b.name ? -1 : 1))
}
/** The start of a file in a tar. The same files always give the same bytes, so nothing goes up twice. */
function head(name: string, size: number): Buffer {
  const b = Buffer.alloc(512), bytes = Buffer.from(name)
  let file = bytes, front = Buffer.alloc(0)
  if (bytes.length > 100) { const cut = name.indexOf('/', name.length - 100); front = Buffer.from(name.slice(0, cut)); file = Buffer.from(name.slice(cut + 1)); if (cut < 0 || front.length > 155) throw new Error(`The name is too long: ${name}`) }
  file.copy(b, 0)
  b.write('0000644\0' + '0000000\0' + '0000000\0' + `${size.toString(8).padStart(11, '0')}\0` + '00000000000\0' + '        0', 100, 'latin1')
  b.write('ustar\x0000', 257, 'latin1')
  front.copy(b, 345)
  b.write(`${b.reduce((sum, n) => sum + n, 0).toString(8).padStart(6, '0')}\0 `, 148, 'latin1')
  return b
}
const small = promisify(gzip) as (b: Buffer, o: object) => Promise<Buffer>
let made: Promise<{ file: Buffer; sum: string }> | null = null
export const program = () => (made ??= make().finally(() => { setTimeout(() => { made = null }, 60_000).unref() }))
async function make() {
  const all = entries(), linux = 'node_modules/better-sqlite3/prebuilds/linux-x64.node'
  for (const must of ['dist/index.html', 'host/vercel/main.ts', linux]) if (!all.some(e => e.name === must)) throw new AppError(`This CRM cannot be put online, because a part of it is missing: ${must}. ${process.env.CRM_APP ? 'Download Homou again and install it over this one.' : 'Close it, run "npm install" in its folder, then start it with "npm start".'}`)
  const chunks: Buffer[] = [], done: Buffer[] = []
  let size = 0
  const flush = async (last = false) => { if (size || last) done.push(await small(Buffer.concat([...chunks.splice(0), ...(last ? [Buffer.alloc(1024)] : [])]), { level: 6 })); size = 0 }
  for (const e of all) {
    const data = await fs.promises.readFile(e.from)
    chunks.push(head(e.name, data.length), data, Buffer.alloc((512 - (data.length % 512)) % 512))
    if ((size += data.length) > 4_000_000) await flush()
  }
  await flush(true)
  const file = Buffer.concat(done)
  return { file, sum: createHash('sha256').update(file).digest('hex') }
}
