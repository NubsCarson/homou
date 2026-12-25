import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { BACKUP_DIR, DB_FILE } from '../lib/paths.ts'
import * as schema from './schema.ts'
import { bringUpToDate, STEPS, take, UpdateError } from './update.ts'

const file = process.env.CRM_DB_MEMORY ? undefined : DB_FILE
function open() {
  if (file) bringUpToDate(file)
  const sqlite = new Database(file ?? ':memory:', { timeout: 600_000 })
  sqlite.pragma('journal_mode = WAL')
  if (!file) take(sqlite, STEPS)
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('busy_timeout = 5000')
  // get() on "insert ... returning" stops at the record and never hears that keeping it failed, such as on a full disk. all() does.
  const prepare = sqlite.prepare.bind(sqlite)
  sqlite.prepare = ((sql: string) => { const s = prepare(sql); if (s.reader && !s.readonly) s.get = (...values: unknown[]) => s.all(...values)[0]; return s }) as typeof sqlite.prepare
  return sqlite
}
const isDamaged = (err: unknown) => /^SQLITE_(NOTADB|CORRUPT)/.test((err as { code?: string }).code ?? '')
const DAMAGED = `The file with your data is damaged and cannot be opened. There is a copy from each of the last days in the folder ${BACKUP_DIR}. To go back to one, take everything that starts with "crm.db" out of the folder around it, put the newest copy there and name it crm.db. Then start again.`
function openOrSay() {
  try { return open() } catch (err) {
    const known = err instanceof UpdateError ? err.message : isDamaged(err) ? DAMAGED : null
    if (!known || process.env.VITEST) throw err
    console.error(`\n${known}\n`)
    // The Mac app knows by this number that the last words are meant for you.
    process.exit(78)
  }
}
export const sqlite = openOrSay()
export const db = drizzle(sqlite, { schema, casing: 'snake_case' })

export * from './schema.ts'
