import fs from 'node:fs'
import Database from 'better-sqlite3'
import { between, DATA, take, versionOf } from '../db/update.ts'
import { AppError } from '../lib/errors.ts'
import type { About } from './pack.ts'

/** A database with every table and nothing in it, at a version of the past or of now. What comes back from an online copy that was not updated yet goes in there. */
export function emptyAt(file: string, version: number): Database.Database {
  for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true })
  const db = new Database(file)
  fs.chmodSync(file, 0o600)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = OFF')
  db.transaction(() => take(db, between(0, version)))()
  if (versionOf(db) !== version) { db.close(); throw new Error(`This program does not know version ${version} of the data`) }
  return db
}
/**
 * Brings a copy of the online data up to this version, before the online copy itself is touched. Whatever would go wrong there goes wrong here, where it does
 * no harm. Throws why it may not be done.
 */
export function tryOut(db: Database.Database, was: About) {
  db.pragma('foreign_keys = OFF')
  db.transaction(() => take(db, between(versionOf(db), DATA)))()
  const loose = (db.pragma('foreign_key_check') as unknown[]).length
  if (loose > was.loose) throw new AppError('Some records would lose what they belong to')
  if (db.pragma('quick_check', { simple: true }) !== 'ok') throw new AppError('The data would be damaged')
  // People, messages, deals and files never become fewer by an update.
  for (const t of ['contacts', 'companies', 'conversations', 'messages', 'opportunities', 'tasks', 'appointments', 'notes', 'files']) {
    const now = db.prepare(`select 1 from sqlite_master where name = ?`).get(t) ? (db.prepare(`select count(*) n from "${t}"`).get() as { n: number }).n : 0
    if (now < (was.tables[t] ?? 0)) throw new AppError(`${was.tables[t] - now} of ${was.tables[t]} rows in ${t} would be lost`)
  }
}
