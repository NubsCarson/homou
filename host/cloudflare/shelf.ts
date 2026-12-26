import path from 'node:path'
import { place } from './place.ts'

/** Takes the place of server/host/shelf.ts, and disk.ts builds on it. There is no disk, so files lie in the same database, cut into pieces: no second service, no card, and they go wherever the data goes. */
export const PIECE = 1024 * 1024
/** The same as in server/lib/paths.ts, which cannot be asked here because it asks the disk itself. */
const FILES_DIR = '/app/data/files'
export const ask = (text: string, ...values: unknown[]) => { const cursor = place.storage.sql.exec(text, ...values), rows = cursor.toArray(); place.meter?.(text, cursor); return rows }
/** Whatever starts with this is about the place and not about the CRM, so it never moves. */
export const OWN = 'host_'
ask('create table if not exists host_files (path text primary key, size integer not null, mtime integer not null) without rowid')
ask('create table if not exists host_file_parts (path text not null, n integer not null, data blob not null, primary key (path, n)) without rowid')
export const row = (file: string) => ask('select size, mtime from host_files where path = ?', file)[0] as { size: number; mtime: number } | undefined
export const inside = (dir: string) => ask('select path from host_files where path >= ? and path < ?', `${dir}/`, `${dir}0`).map(r => (r.path as string).slice(dir.length + 1).split('/')[0])
const note = (file: string, size: number) => ask('insert or replace into host_files values (?, ?, ?)', file, size, Date.now())
export function piece(file: string, n: number): Buffer { const [found] = ask('select data from host_file_parts where path = ? and n = ?', file, n); return found ? Buffer.from(found.data as ArrayBuffer) : Buffer.alloc(0) }
export function take(file: string, from: number, bytes: number): Buffer {
  const out: Buffer[] = [], end = Math.min(from + bytes, row(file)?.size ?? 0)
  for (let at = from; at < end;) { const start = at % PIECE, part = piece(file, Math.floor(at / PIECE)).subarray(start, start + end - at); if (!part.length) break; out.push(part); at += part.length }
  return out.length === 1 ? out[0] : Buffer.concat(out)
}
export function put(file: string, from: number, data: Uint8Array) {
  place.storage.transactionSync(() => {
    if (!from) drop(file)
    for (let done = 0; done < data.length;) {
      const at = from + done, n = Math.floor(at / PIECE), start = at % PIECE, part = data.subarray(done, done + PIECE - start), before = start ? piece(file, n) : null
      if (before && before.length < start) throw new Error('A piece of this file is missing')
      ask('insert or replace into host_file_parts values (?, ?, ?)', file, n, before ? Buffer.concat([before.subarray(0, start), part, before.subarray(start + part.length)]) : part)
      done += part.length
    }
    note(file, Math.max(row(file)?.size ?? 0, from + data.length))
  })
}
export function drop(file: string) { ask('delete from host_file_parts where path = ?', file); ask('delete from host_files where path = ?', file) }
export function move(from: string, to: string) {
  place.storage.transactionSync(() => { drop(to); ask('update host_file_parts set path = ? where path = ?', to, from); ask('update host_files set path = ? where path = ?', to, from) })
}
export const touch = (file: string, at: number) => { ask('update host_files set mtime = ? where path = ?', at, file) }

const at = (name: string, dir = FILES_DIR) => path.join(dir, path.basename(name))
export const size = (name: string, dir?: string): number | null => row(at(name, dir))?.size ?? null
export const read = (name: string, from: number, bytes: number, dir?: string): Buffer => take(at(name, dir), from, bytes)
export const write = (name: string, from: number, data: Uint8Array, dir?: string) => put(at(name, dir), from, data)
export const remove = (name: string, dir?: string) => drop(at(name, dir))
export const list = (dir = FILES_DIR): string[] => [...new Set(inside(dir))]
