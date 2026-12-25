import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import Database from 'better-sqlite3'
import { between, changesRecords, DATA, placeFor, renamed, STEPS, take, tidyCopies } from '../db/update.ts'
import { DATA_DIR } from '../lib/paths.ts'
import { access, link, saveLink } from './state.ts'
import { rpc, SupabaseError, tableList, timing } from './supabase.ts'
import { LOCAL_COLUMNS, LOCAL_TABLES, shareSetting, TABLES, tableOf, toWire, type Kind, type Table, type Wire } from './tables.ts'

/**
 * Brings what is in Supabase to a newer version. The same migrations that ran on this computer run on a copy of what is in there, and only
 * the difference goes back. So it comes out right whatever this computer had or had not heard of, and it happens once, however many
 * computers there are: the one that does the work brings it, the others take over the result.
 */

type Shape = { name: string; pk: string[]; columns: Record<string, string> }
type Page = { lost?: true; rows: { t: string; gone?: string; row?: Wire }[]; next: number; more: boolean }
const PG: Record<Kind, string> = { text: 'text', int: 'bigint', real: 'double precision', bool: 'boolean', json: 'jsonb' }
export const portion = { rows: 500, bytes: 1_500_000, secs: 15 }

const columnsOf = (db: Database.Database, table: string) => db.pragma(`table_info("${table}")`) as { name: string; type: string; notnull: number; dflt_value: string | null }[]
const tablesIn = (db: Database.Database) => db.prepare(`select name from pragma_table_list where schema = 'main' and type = 'table' and name not glob '[_]*' and name not glob 'sqlite[_]*'`).pluck().all() as string[]
const shapeOf = (db: Database.Database) => new Map(tablesIn(db).map(t => [t, columnsOf(db, t).map(c => c.name)]))
/** The newest version whose tables and columns are all there. Only for what was connected before the versions had a number. */
export function versionWith(has: Record<string, string[]>): number {
  const db = new Database(':memory:')
  let found = STEPS[0].when
  for (const step of STEPS) {
    take(db, [step])
    if ([...shapeOf(db)].every(([t, cols]) => LOCAL_TABLES.includes(t) || cols.every(c => has[t]?.includes(c) || LOCAL_COLUMNS[t]?.includes(c)))) found = step.when
  }
  db.close()
  return found
}

const FILE = path.join(DATA_DIR, 'supabase-update.db'), AFTER = `${FILE}.after`
const forget = (...files: string[]) => { for (const f of files) for (const end of ['', '-journal', '-wal', '-shm']) fs.rmSync(f + end, { force: true }) }
/** Everything in Supabase the way it was, in a database of that version. It stays on disk, so a long download goes on where it was. */
class Before {
  db: Database.Database
  private put = new Map<string, Database.Statement>()
  private had: Map<string, Shape>
  constructor(version: number, epoch: string, had: Map<string, Shape>) {
    this.had = had
    this.db = new Database(FILE)
    this.db.pragma('foreign_keys = OFF')
    this.db.exec('create table if not exists _place (epoch text, version integer, after integer)')
    const place = this.db.prepare('select epoch, version from _place').get() as { epoch: string; version: number } | undefined
    if (place?.epoch === epoch && place.version === version) return
    this.db.close()
    forget(FILE)
    this.db = new Database(FILE)
    fs.chmodSync(FILE, 0o600)
    this.db.pragma('foreign_keys = OFF')
    this.db.transaction(() => {
      take(this.db, between(0, version))
      // What a migration puts into every new database is only there if Supabase has it too.
      for (const t of tablesIn(this.db)) if (had.has(t)) this.db.exec(`delete from "${t}"`)
      this.db.exec('create table _place (epoch text, version integer, after integer)')
      this.db.prepare('insert into _place values (?, ?, 0)').run(epoch, version)
    })()
  }
  after() { return this.db.prepare('select after from _place').pluck().get() as number }
  add(page: Page) {
    this.db.transaction(() => {
      for (const { t, row, gone } of page.rows) {
        const shape = this.had.get(t)
        // Of a table that is gone, or that this version did not have yet.
        if (!shape || !columnsOf(this.db, t).length) continue
        if (row) this.save(t, shape, row)
        else { const parts = shape.pk.length === 1 ? [gone!] : JSON.parse(gone!) as string[]; this.db.prepare(`delete from "${t}" where ${shape.pk.map(c => `"${c}" = ?`).join(' and ')}`).run(parts) }
      }
      this.db.prepare('update _place set after = ?').run(page.next)
    })()
  }
  private save(t: string, shape: Shape, row: Wire) {
    const here = columnsOf(this.db, t)
    let stmt = this.put.get(t)
    if (!stmt) this.put.set(t, stmt = this.db.prepare(`insert or replace into "${t}" (${here.map(c => `"${c.name}"`).join(', ')}) values (${here.map(c => `coalesce(@${c.name}, ${c.notnull ? c.dflt_value ?? (/int|real/i.test(c.type) ? 0 : `''`) : 'null'})`).join(', ')})`))
    stmt.run(Object.fromEntries(here.map(({ name }) => { const v = row[name], type = shape.columns[name]; return [name, v == null || !type ? null : type === 'jsonb' ? JSON.stringify(v) : type === 'boolean' ? Number(v) : v] })))
  }
  /** Runs the update on a copy and says what it changed, in the order it can be put in. */
  *changes(version: number, remade: Set<string>): Generator<{ t: Table; row?: Wire; gone?: Wire }> {
    this.db.close()
    this.put.clear()
    forget(AFTER)
    fs.copyFileSync(FILE, AFTER, fs.constants.COPYFILE_FICLONE)
    this.db = new Database(FILE)
    const db = new Database(AFTER)
    try {
      db.pragma('foreign_keys = OFF')
      db.transaction(() => take(db, between(version, DATA)))()
      db.prepare('attach ? as old').run(FILE)
      const was = shapeOf(this.db), same = (t: Table) => t.pk.map(c => `o."${c}" = n."${c}"`).join(' and ')
      for (const t of TABLES) {
        const values: unknown[] = [], had = was.has(t.name) && this.had.has(t.name) && !remade.has(t.name)
        const differs = t.columns.map(c => {
          if (this.had.get(t.name)?.columns[c.name] && was.get(t.name)!.includes(c.name)) return `n."${c.name}" is not o."${c.name}"`
          // Supabase gives a new column its default by itself.
          values.push(c.default === undefined ? null : c.type === 'json' ? JSON.stringify(c.default) : c.type === 'bool' ? Number(c.default) : c.default)
          return `n."${c.name}" is not ?`
        })
        const find = had ? db.prepare(`select n.* from main."${t.name}" n left join old."${t.name}" o on ${same(t)} where o."${t.pk[0]}" is null or ${differs.join(' or ')}`).iterate(...values) : db.prepare(`select * from main."${t.name}"`).iterate()
        for (const raw of find as Iterable<Wire>) { const wire = toWire(t, raw), row = t.name === 'settings' ? shareSetting(wire) : wire; if (row) yield { t, row } }
      }
      for (const t of TABLES.toReversed()) if (was.has(t.name) && this.had.has(t.name) && !remade.has(t.name)) for (const gone of db.prepare(`select ${t.pk.map(c => `o."${c}"`).join(', ')} from old."${t.name}" o left join main."${t.name}" n on ${same(t)} where n."${t.pk[0]}" is null`).iterate() as Iterable<Wire>) yield { t, gone }
    } finally { db.close(); forget(AFTER) }
  }
  close() { this.db.close() }
}

async function ask<T>(name: string, p: object = {}): Promise<T> {
  const l = link()!
  for (let look = 0; ; look++) try { return await rpc<T>(access()!, name, { device: l.device, epoch: l.epoch, ...p }) } catch (err) {
    // The Data API takes a moment to notice functions that were just made.
    if (!(err instanceof SupabaseError) || err.kind !== 'tables' || look >= timing.looks) throw err
    await sleep(timing.lookMs)
  }
}

type Upgraded = { done?: boolean; again?: true; lost?: true; left?: number }
/** What was laid aside goes in, in as many calls as it takes. Any computer with the new version can carry on with it. */
async function goOn(first: Upgraded, tell: (share: number) => void): Promise<boolean> {
  let r = first
  const all = r.left ?? 0
  while (r.left !== undefined) { tell(0.8 + 0.2 * (1 - r.left / (all || 1))); r = await ask<Upgraded>('sync_upgrade', { secs: portion.secs }) }
  return !!r.done
}
export const finish = async (tell: (share: number) => void) => goOn(await ask<Upgraded>('sync_upgrade', { secs: portion.secs }), tell)

/** False when another computer took over meanwhile. `check`: also when the version is right already, to make again what is missing. */
export async function convert(tell: (share: number) => void, check: boolean): Promise<boolean> {
  const closed = await ask<{ lost?: true; from: number | null; rows: number; tables: Shape[] }>('sync_close')
  if (closed.lost) return false
  const had = new Map(closed.tables.map(t => [t.name, t])), from = closed.from ?? versionWith(Object.fromEntries(closed.tables.map(t => [t.name, Object.keys(t.columns)])))
  const db = new Database(':memory:')
  take(db, between(0, from))
  const then = shapeOf(db)
  db.close()
  const missing = TABLES.filter(t => then.has(t.name) && (!had.has(t.name) || t.columns.some(c => then.get(t.name)!.includes(c.name) && !had.get(t.name)!.columns[c.name]))).map(t => t.name)
  // Written down first: once the tables are there again, nobody could tell any more that what was in them is not.
  if (missing.length) saveLink({ resend: { tables: [...new Set([...link()!.resend?.tables ?? [], ...missing])], at: Date.now() } })
  const gone = {
    tables: [...then.keys()].filter(t => had.has(t) && !tableOf.has(t)),
    columns: TABLES.flatMap(t => (then.get(t.name) ?? []).filter(c => had.get(t.name)?.columns[c] && !t.columns.some(x => x.name === c)).map(c => [t.name, c])),
    // What was deleted in it before stays deleted, also for a computer that has not heard of it yet.
    renamed: renamed(between(from, DATA)),
  }
  const remake = TABLES.filter(t => t.columns.some(c => { const type = had.get(t.name)?.columns[c.name]; return type && type !== PG[c.type] })).map(t => t.name)
  const upgrade = (parts: number, seen?: number) => ask<Upgraded>('sync_upgrade', { seen, parts, from, gone, remake, ...tableList(), secs: portion.secs, ...(check && { again: true }) })
  if (!remake.length && !changesRecords(between(from, DATA))) return goOn(await upgrade(0), tell)

  const before = new Before(from, link()!.epoch, had)
  try {
    for (let round = 0, read = 0, limit = portion.rows; ; round++) {
      for (let more = true; more;) {
        const after = before.after()
        let page: Page
        try { page = await ask<Page>('sync_read', { after, limit }) } catch (err) {
          if (!(err instanceof SupabaseError) || err.kind !== 'slow' || limit === 1) throw err
          limit = Math.ceil(limit / 4)
          continue
        }
        if (page.lost) return false
        before.add(page)
        tell(Math.min(0.6, 0.6 * (read += page.rows.length) / (closed.rows || 1)))
        more = page.more
      }
      const seen = before.after()
      const parts = await layAside(before.changes(from, new Set(remake)), tell)
      if (parts === null) return false
      const r = await upgrade(parts, seen)
      if (r.again && round < 20) continue
      if (!await goOn(r, tell)) return false
      break
    }
  } finally { before.close() }
  // From before the update, in case it is ever needed. The daily copies only cover this computer.
  fs.renameSync(FILE, placeFor('supabase'))
  tidyCopies()
  return true
}
/** Says in how many parts it went over, or null when another computer took over. */
async function layAside(changes: Generator<{ t: Table; row?: Wire; gone?: Wire }>, tell: (share: number) => void): Promise<number | null> {
  type Part = { n: number; t: string; rows?: Wire[]; gone?: Wire[] }
  let parts: Part[] = [], size = 0, count = 0, n = 0, first = true
  const send = async () => { const r = await ask<{ lost?: true }>('sync_stage', { first, parts }); first = false; parts = []; size = count = 0; return !r.lost }
  for (const { t, row, gone } of changes) {
    const kind = row ? 'rows' : 'gone'
    let part = parts.at(-1)
    if (part?.t !== t.name || !part[kind]) parts.push(part = { n: n++, t: t.name, [kind]: [] })
    part[kind]!.push((row ?? gone)!)
    size += JSON.stringify(row ?? gone).length
    if (++count >= portion.rows || size > portion.bytes) { if (!await send()) return null; tell(0.7) }
  }
  return await send() ? n : null
}
/** Nothing of an earlier attempt is left behind, after connecting to something else. */
export const forgetAttempt = () => forget(FILE, AFTER)
