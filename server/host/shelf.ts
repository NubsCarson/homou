import fs from 'node:fs'
import path from 'node:path'
import { FILES_DIR } from '../lib/paths.ts'

/**
 * The files of the CRM, piece by piece, so a large one is never in memory as a whole. A host without a disk brings its own shelf.ts with the same functions
 * (scripts/build-<host>.mjs puts it in the place of this one). A name is what `files.path` says, without any folder.
 */
const at = (name: string, dir = FILES_DIR) => path.join(dir, path.basename(name))
/** Null: not here. */
export const size = (name: string, dir?: string): number | null => { try { return fs.statSync(at(name, dir)).size } catch { return null } }
export function read(name: string, from: number, bytes: number, dir?: string): Buffer {
  const fd = fs.openSync(at(name, dir), 'r')
  try { const piece = Buffer.alloc(bytes); return piece.subarray(0, fs.readSync(fd, piece, 0, bytes, from)) } finally { fs.closeSync(fd) }
}
/** Always starts at 0 and goes on without a gap. From 0 it begins the file anew, so a piece that comes twice does no harm. */
export function write(name: string, from: number, piece: Uint8Array, dir?: string) {
  const file = at(name, dir), fd = fs.openSync(file, from ? 'r+' : 'w', 0o600)
  try { fs.writeSync(fd, piece, 0, piece.length, from) } finally { fs.closeSync(fd) }
}
export const remove = (name: string, dir?: string) => fs.rmSync(at(name, dir), { force: true })
export const list = (dir = FILES_DIR): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
