import fs from 'node:fs'
import path from 'node:path'
import { eq, lt } from 'drizzle-orm'
import { db, files, sqlite, syncConflicts, syncFiles as known, withDeleted } from '../db/index.ts'
import { changed } from '../lib/bus.ts'
import { duty } from '../lib/duty.ts'
import { FILES_DIR } from '../lib/paths.ts'
import { access, link } from './state.ts'
import { download, listObjects, removeObjects, SupabaseError, upload } from './supabase.ts'

const DAY = 86_400_000, AGAIN = 10 * 60_000
type Todo = { path: string; name: string; mime: string; size: number }
/** Files whose bytes are not known to be in both places yet, newest first. */
const todo = (limit: number) => withDeleted(() => sqlite.prepare(`select f.path, max(f.name) name, max(f.mime) mime, max(f.size) size from files f left join sync_files s on s.path = f.path
  where s.path is null or (s.state = 'missing' and s.tried_at < ?) group by f.path order by max(f.created_at) desc limit ?`).all(Date.now() - AGAIN, limit) as Todo[])
export const filesWaiting = () => withDeleted(() => sqlite.prepare(`select count(distinct f.path) from files f left join sync_files s on s.path = f.path where s.path is null or s.state = 'missing'`).pluck().get() as number)
export const filesTooBig = () => db.selectDistinct({ name: files.name, size: files.size }).from(files).innerJoin(known, eq(known.path, files.path)).where(eq(known.state, 'too_big')).all()

const mark = (file: string, state: typeof known.$inferSelect['state']) => { const row = { state, triedAt: Date.now() }; db.insert(known).values({ path: file, ...row }).onConflictDoUpdate({ target: known.path, set: row }).run() }
let busy = false
/** Takes files up that are only here, and brings those down that are not. */
export async function syncFiles() {
  if (busy) return
  busy = true
  try {
    for (let list = todo(20); list.length; list = todo(20)) for (const f of list) {
      const to = access(), l = link()
      if (!to || !l || l.apart || l.phase === 'down') return
      // The name on disk is one the CRM made up. Anything else did not come from it.
      if (!/^[\w-]+$/.test(f.path)) { mark(f.path, 'done'); continue }
      const local = path.join(FILES_DIR, f.path)
      try {
        if (fs.existsSync(local)) { await upload(to, f.path, local, f.mime); mark(f.path, 'done') } else mark(f.path, await download(to, f.path, local) ? 'done' : 'missing')
      } catch (err) {
        if (!(err instanceof SupabaseError) || err.kind !== 'slow') throw err
        mark(f.path, 'too_big')
      }
      if (link()?.device !== l.device) { sqlite.exec('delete from sync_files'); return }
    }
    changed('files')
  } finally { busy = false }
}

let tidiedAt = 0
/** Once a day, on the computer that does the work: old conflicts go, and files nobody uses any more leave Supabase after 30 days. */
export async function tidyUp() {
  const to = access()
  if (!to || link()?.phase !== 'live' || !duty.mine() || Date.now() - tidiedAt < DAY) return
  tidiedAt = Date.now()
  db.delete(syncConflicts).where(lt(syncConflicts.createdAt, Date.now() - 30 * DAY)).run()
  const used = new Set(withDeleted(() => db.select({ path: files.path }).from(files).all()).map(f => f.path)), gone: string[] = []
  for (let from = 0; ; from += 1000) {
    const list = await listObjects(to, from)
    gone.push(...list.filter(o => !used.has(o.name) && Date.now() - Date.parse(o.created_at) > 30 * DAY).map(o => o.name))
    if (list.length < 1000) break
  }
  for (let i = 0; i < gone.length; i += 100) await removeObjects(to, gone.slice(i, i + 100))
}
