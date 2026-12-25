import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { format } from 'date-fns'
import { sqlite } from '../db/index.ts'
import { refuseNewer } from '../db/update.ts'
import { AppError } from './errors.ts'
import { holdIn } from './hold.ts'
import { BACKUP_DIR, DATA_DIR, DB_FILE } from './paths.ts'

const KEEP = 14
export const listBackups = () => fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.db')).sort().reverse().map(name => ({ name, size: fs.statSync(path.join(BACKUP_DIR, name)).size, createdAt: fs.statSync(path.join(BACKUP_DIR, name)).mtimeMs })).sort((a, b) => b.createdAt - a.createdAt)
export async function backupNow() {
  const name = `crm-${format(new Date(), 'yyyy-MM-dd-HH-mm-ss')}.db`
  const file = path.join(BACKUP_DIR, name)
  try { await sqlite.backup(file) } catch (err) {
    // Without any room SQLite cannot even begin, and only says that it could not open the file. Writing one says why.
    const probe = `${file}.try`
    try { fs.writeFileSync(probe, Buffer.alloc(1_000_000)) } finally { fs.rmSync(probe, { force: true }) }
    throw err
  }
  fs.chmodSync(file, 0o600)
  for (const old of listBackups().slice(KEEP)) fs.rmSync(path.join(BACKUP_DIR, old.name))
  return name
}
export async function backupIfDue() {
  const latest = listBackups()[0]
  if (!latest || Date.now() - latest.createdAt > 24 * 3_600_000) await backupNow()
}

/** The backup that takes the place of the data once nothing uses it any more. */
const NEXT = path.join(DATA_DIR, 'crm-next.db')
/** Windows cannot start a program in the place of a running one, so there you start the CRM yourself. The desktop app does it for you everywhere. */
const inApp = !!process.env.CRM_APP, startsAgain = inApp || process.platform !== 'win32'
let waiting = false
/** Goes back to a backup. So much of the data is in use that only a fresh start can do it. What is here now is saved first. */
export async function putBack(name: string) {
  const to = listBackups().find(b => b.name === name)
  if (!to) throw new AppError('That backup is not there any more', { status: 404, code: 'not_found' })
  // A copy, because saving what is here now can throw out the oldest one.
  fs.copyFileSync(path.join(BACKUP_DIR, name), NEXT)
  fs.chmodSync(NEXT, 0o600)
  try {
    refuseNewer(NEXT)
    const copy = new Database(NEXT)
    try { if (copy.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('damaged') } finally { copy.close() }
  } catch (err) {
    fs.rmSync(NEXT, { force: true })
    throw new AppError(/newer version/.test(String(err)) ? 'That backup is from a newer version of the CRM. Update the CRM first.' : 'That backup is damaged. Nothing was changed.')
  }
  const undo = await backupNow(), copy = new Database(NEXT)
  try { holdIn(copy, to, undo) } finally { copy.close() }
  waiting = true
  return { startsAgain }
}
/** Right after the database was closed at the end. */
export function finishPutBack() {
  if (!waiting) return
  for (const end of ['-wal', '-shm']) fs.rmSync(DB_FILE + end, { force: true })
  fs.renameSync(NEXT, DB_FILE)
  if (startsAgain && !inApp) process.execve!(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], process.env)
}
