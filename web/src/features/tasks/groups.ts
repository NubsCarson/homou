import { addDays, endOfWeek, nextFriday, startOfDay } from 'date-fns'
import type { ListSort, TaskView } from '@shared/types'
import { endOfDay } from './parse'

export const GROUPS = { overdue: 'Overdue', today: 'Today', tomorrow: 'Tomorrow', week: 'This week', later: 'Later', none: 'No date' }
export type GroupKey = keyof typeof GROUPS
const weekEnd = (now: number) => endOfWeek(now, { weekStartsOn: 1 }).getTime()
export function groupOf(dueAt: number | null, now: number): GroupKey {
  if (!dueAt) return 'none'
  if (dueAt < now) return 'overdue'
  const day = startOfDay(dueAt).getTime()
  return day === startOfDay(now).getTime() ? 'today' : day === startOfDay(addDays(now, 1)).getTime() ? 'tomorrow' : dueAt <= weekEnd(now) ? 'week' : 'later'
}
/** What a new task under this heading is due, so it stays where it was put. */
export function startDue(group: GroupKey, now: number): number | null {
  if (group === 'today') return endOfDay(now)
  if (group === 'tomorrow') return endOfDay(addDays(now, 1))
  if (group === 'week') { const friday = endOfDay(nextFriday(now)); return groupOf(friday, now) === 'week' ? friday : endOfDay(weekEnd(now)) }
  // Counted from tomorrow, because on a Sunday the new week starts there.
  if (group === 'later') return endOfDay(addDays(Math.max(weekEnd(now), addDays(now, 1).getTime()), 1))
  return null
}

const TYPES = ['todo', 'call', 'sms', 'email'], PRIORITIES = ['none', 'low', 'medium', 'high']
const VALUE: Record<string, (t: TaskView) => string | number | null> = {
  title: t => t.title, contact: t => t.contactName ?? t.opportunityName ?? t.companyName, dueAt: t => t.dueAt, type: t => TYPES.indexOf(t.type), priority: t => PRIORITIES.indexOf(t.priority), notes: t => t.description,
}
/** Blank ones are last, whichever way it goes. Where two are the same, the order they came in stays. */
export function sortTasks(tasks: TaskView[], { by, dir }: ListSort, nameOf: (id: string | null) => string = () => '') {
  const value = by === 'assigned' ? (t: TaskView) => nameOf(t.assignedId) || null : VALUE[by] ?? VALUE.dueAt, turn = dir === 'desc' ? -1 : 1
  return tasks.toSorted((a, b) => {
    const x = value(a), y = value(b)
    if (x === null || y === null) return Number(x === null) - Number(y === null)
    return turn * (typeof x === 'string' ? x.localeCompare(String(y), undefined, { sensitivity: 'base', numeric: true }) : x - Number(y))
  })
}
export function groupByDue(tasks: TaskView[], now: number, sort: ListSort, nameOf?: (id: string | null) => string) {
  const by = Map.groupBy(tasks, t => groupOf(t.dueAt, now))
  return (Object.keys(GROUPS) as GroupKey[]).map(key => ({ key, label: GROUPS[key], tasks: sortTasks(by.get(key) ?? [], sort, nameOf) }))
}
