import path from 'node:path'
import { Readable } from 'node:stream'
import { place } from './place.ts'
import * as shelf from './shelf.ts'
import { DOWNLOAD, dropSide } from './sqlite.ts'

/** Stands in for node:fs. What came with the program is read from the program, and everything else lies on the shelf (shelf.ts). */
const clean = (p: unknown) => path.resolve('/app', p instanceof URL ? p.pathname : String(p))
const missing = (p: string, call: string) => Object.assign(new Error(`ENOENT: no such file or directory, ${call} '${p}'`), { code: 'ENOENT' })
/** Folders are only known by what is in them. One that was just made counts as well. */
const made = new Set(['/app/data', '/app/data/files', '/app/data/backups'])
const isDir = (p: string) => made.has(p) || shelf.inside(p).length > 0

export function existsSync(p: unknown) { const f = clean(p); return f in place.brought || !!shelf.row(f) || isDir(f) }
export function readFileSync(p: unknown, how?: any): any {
  const f = clean(p), as = typeof how === 'string' ? how : how?.encoding, row = f in place.brought ? null : shelf.row(f)
  if (!row && !(f in place.brought)) throw missing(f, 'open')
  const data = row ? shelf.take(f, 0, row.size) : Buffer.from(place.brought[f])
  return as ? data.toString(as) : data
}
export const writeFileSync = (p: unknown, data: string | Uint8Array) => shelf.put(clean(p), 0, typeof data === 'string' ? Buffer.from(data) : data)
export function statSync(p: unknown) {
  const f = clean(p), r = shelf.row(f)
  if (!r && !isDir(f)) throw missing(f, 'stat')
  return { size: r?.size ?? 0, mtimeMs: r?.mtime ?? 0, birthtimeMs: r?.mtime ?? 0, mtime: new Date(r?.mtime ?? 0), isFile: () => !!r, isDirectory: () => !r }
}
export function readdirSync(p: unknown) {
  const f = clean(p)
  if (!isDir(f)) throw missing(f, 'scandir')
  return [...new Set(shelf.inside(f))]
}
export function rmSync(p: unknown, { force = false } = {}) {
  const f = clean(p)
  if (f.endsWith(`/${DOWNLOAD}`)) return dropSide('download')
  if (!shelf.row(f) && !force) throw missing(f, 'rm')
  shelf.drop(f)
}
export function renameSync(a: unknown, b: unknown) {
  const from = clean(a)
  if (!shelf.row(from)) throw missing(from, 'rename')
  shelf.move(from, clean(b))
}
export function copyFileSync(a: unknown, b: unknown) {
  const from = clean(a), size = shelf.row(from)?.size
  if (size === undefined) throw missing(from, 'copyfile')
  for (let at = 0; !at || at < size; at += shelf.PIECE) shelf.put(clean(b), at, shelf.take(from, at, shelf.PIECE))
}
export const utimesSync = (p: unknown, _a: unknown, m: Date | number) => shelf.touch(clean(p), Number(m))
export const mkdirSync = (p: unknown) => { made.add(clean(p)) }
export const mkdtempSync = (p: string) => { const dir = `${p}${crypto.randomUUID().slice(0, 6)}`; made.add(clean(dir)); return dir }
export const chmodSync = () => undefined
export const unlinkSync = (p: unknown) => rmSync(p)
export const openAsBlob = async (p: unknown, { type = '' } = {}) => new Blob([readFileSync(p)], { type })
/** Piece by piece, so a large file is never in memory as a whole. */
export const createReadStream = (p: unknown) => {
  const f = clean(p), size = shelf.row(f)?.size ?? 0
  if (!existsSync(f)) return new Readable({ read() { this.destroy(missing(f, 'open')) } })
  return Readable.from((function* (): Generator<Buffer> { if (f in place.brought) return yield readFileSync(f) as Buffer; for (let at = 0; at < size; at += shelf.PIECE) yield shelf.take(f, at, shelf.PIECE) })(), { highWaterMark: 1 })
}
const no = () => { throw new Error('There is no disk here') }
export const createWriteStream = no, openSync = no, statfsSync = no
export const promises = { readFile: async (p: unknown, how?: any) => readFileSync(p, how), writeFile: async (p: unknown, d: any) => writeFileSync(p, d), rename: async (a: unknown, b: unknown) => renameSync(a, b), readdir: async (p: unknown) => readdirSync(p), lstat: async (p: unknown) => statSync(p), stat: async (p: unknown) => statSync(p), rm: async (p: unknown, o?: any) => rmSync(p, o), mkdir: async (p: unknown) => mkdirSync(p) }
export default { createReadStream, createWriteStream, openSync, statfsSync, existsSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync, renameSync, copyFileSync, utimesSync, mkdirSync, mkdtempSync, chmodSync, unlinkSync, openAsBlob, promises }
