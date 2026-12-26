import type Database from 'better-sqlite3'
import { and, eq, lt, ne, or, sql } from 'drizzle-orm'
import type { HoldView } from '../../shared/views.ts'
import { agents, db, messages, workflowRuns, workflows } from '../db/index.ts'
import { onTopics } from './bus.ts'
import { duty } from './duty.ts'
import { getSetting, setSetting } from './settings.ts'

/**
 * Going back to a backup brings back everything that was waiting then, and most of it has gone out since. So nothing automatic goes out
 * until the owner says so. This is kept with the data: every computer that shares it knows, and the copy from before is free of it.
 */
type WentBack = {
  at: number
  /** When that backup was made. */
  to: number
  /** The backup of how it was before. Going back to that one is taking it all back, so nothing has to wait. */
  undo: string
  on: boolean
}
const KEY = 'went_back', DAY = 86_400_000
let known: WentBack | null | undefined
onTopics(topics => { if (topics.includes('settings')) known = undefined })
const wentBack = () => (known === undefined ? (known = getSetting<WentBack>(KEY)) : known)
duty.held = () => !!wentBack()?.on
/** Whether that happened between the backup and going back to it. Mail comes in a second time then, and what was due was done already. */
export const doneBefore = (at: number) => { const w = wentBack(); return !!w && at >= w.to && at < w.at }

/** Into the backup that is about to take the place of the data. */
export function holdIn(copy: Database.Database, to: { name: string; createdAt: number }, undo: string) {
  if (duty.held() && wentBack()!.undo === to.name) return
  const at = Date.now(), put = copy.prepare('insert into settings (key, value, secret, updated_at) values (?, ?, 0, ?) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at')
  put.run(KEY, JSON.stringify({ at, to: to.createdAt, undo, on: true } satisfies WentBack), at)
  // How far automations got with what starts at a time. Whatever was due until now was done.
  put.run('workflow_clock', JSON.stringify(at), at)
  put.run('campaign_silence_until', JSON.stringify({ false: at - 3 * DAY, true: at }), at)
  // It may be the data in use right now (host/move.ts), and nothing may go out before that is noticed.
  known = undefined
}

/** What was planned back then. What you plan yourself after going back goes out as always. */
export const heldMessages = () => { const w = wentBack(); return w?.on ? or(ne(messages.source, 'me'), lt(messages.createdAt, w.at)) : undefined }
export function holdView(): HoldView | null {
  const w = wentBack()
  if (!w?.on) return null
  const count = (n = sql<number>`count(*)`) => ({ n })
  return {
    at: w.at, to: w.to,
    waiting: {
      // Also whoever is on a list and did not start yet.
      people: db.get<{ n: number }>(sql`select count(distinct who) n from (select coalesce(contact_id, id) who from ${workflowRuns} where status in ('active', 'waiting') and test = 0
        union all select p.contact_id from workflow_people p join workflows w on w.id = p.workflow_id where w.status = 'published' and p.run_id is null and p.left_out is null)`).n,
      campaigns: db.select(count()).from(workflows).where(and(eq(workflows.status, 'published'), sql`json_type(${workflows.settings}, '$.sending') = 'object'`)).get()!.n,
      messages: db.select(count()).from(messages).where(and(eq(messages.status, 'scheduled'), heldMessages())).get()!.n,
      agents: db.select(count()).from(agents).where(eq(agents.enabled, true)).get()!.n,
    },
  }
}
export function turnOn() {
  const w = wentBack()
  if (w?.on) setSetting(KEY, known = { ...w, on: false })
}
