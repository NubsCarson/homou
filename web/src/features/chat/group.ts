import type { ThreadRow } from './store'

const startOfDay = (ms: number, back = 0) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime() }
/** Pinned chats, then the rest by when they were last used. */
export function groupThreads(rows: ThreadRow[], now: number): { label: string; rows: ThreadRow[] }[] {
  const of = (t: ThreadRow): string => (t.pinned ? 'Pinned' : t.updatedAt >= startOfDay(now) ? 'Today' : t.updatedAt >= startOfDay(now, 1) ? 'Yesterday' : t.updatedAt >= startOfDay(now, 7) ? 'Last 7 days' : 'Older'), by = Map.groupBy(rows, of)
  return ['Pinned', 'Today', 'Yesterday', 'Last 7 days', 'Older'].flatMap(label => (by.has(label) ? [{ label, rows: by.get(label)! }] : []))
}
