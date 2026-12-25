import { sql } from 'drizzle-orm'
import type { Share } from '../../shared/team.ts'
import { db } from '../db/index.ts'

type Options = {
  /** Not here at all: carried along, so nobody gets everything on their first day back. */
  away?: (id: string) => boolean
  /** Can take this one. Somebody who was only busy catches up. */
  can?: (id: string) => boolean
  by?: 'even' | 'free'
  now?: number
}
/**
 * Whose turn it is, and takes it. Null: nobody can. For everything that is shared out: automations, calendars, new people, website chat.
 * Call it in the same transaction as what the person gets. When shares are saved, the count starts again: delete the rows of the list.
 */
export const nextPerson = (listId: string, all: Share[], { away = () => false, can = () => true, by = 'even', now = Date.now() }: Options = {}): string | null => db.transaction(() => {
  const people = all.filter(p => p.share > 0)
  // Taken off the list. Back on it later, they start level with the others.
  db.run(sql`delete from turns where list_id = ${listId} and member_id not in (select value from json_each(${JSON.stringify(people.map(p => p.id))}))`)
  const rows = new Map(db.all<{ id: string; given: number; at: number }>(sql`select member_id id, given, last_at at from turns where list_id = ${listId}`).map(r => [r.id, r]))
  const here = people.filter(p => !away(p.id)), known = people.filter(p => rows.has(p.id)), present = known.filter(p => here.includes(p))
  // Where most of them stand, by their next turn. Not the lowest: somebody who is always busy would pull everybody new down to where they stopped.
  const next = (present.length ? present : known).map(p => ({ share: p.share, turn: (rows.get(p.id)!.given + 1) / p.share })).sort((a, b) => b.turn - a.turn)
  let half = next.reduce((sum, p) => sum + p.share, 0) / 2
  const level = next.find(p => (half -= p.share) <= 0)?.turn ?? 0
  // Somebody new, and somebody away, stands level with the others.
  for (const p of people) {
    const had = rows.get(p.id), given = Math.max(0, Math.ceil(level * p.share - 1e-9) - 1)
    if (had && !(away(p.id) && had.given < given)) continue
    rows.set(p.id, { id: p.id, given, at: had?.at ?? 0 })
    db.run(sql`insert into turns (list_id, member_id, given, last_at) values (${listId}, ${p.id}, ${given}, 0) on conflict (list_id, member_id) do update set given = ${given}`)
  }
  const [to] = here.filter(p => can(p.id)).map((p, i) => ({ p, i, ...rows.get(p.id)! })).sort((a, b) => (by === 'free' ? (a.p.priority ?? 2) - (b.p.priority ?? 2) : (a.given + 1) / a.p.share - (b.given + 1) / b.p.share) || a.at - b.at || a.i - b.i)
  if (!to) return null
  // Always after the one before, also when the clock was put back. Or one person would wait until it caught up.
  const at = Math.max(now, ...[...rows.values()].map(r => r.at + 1))
  db.run(sql`update turns set given = given + 1, last_at = ${at} where list_id = ${listId} and member_id = ${to.p.id}`)
  return to.p.id
})
