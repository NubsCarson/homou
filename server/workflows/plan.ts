import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'
import type { Wording } from '../../shared/campaigns.ts'
import type { DayKey, Sending } from '../../shared/types.ts'
import { firstMidnight } from '../lib/day.ts'
import { chance, toPlain } from '../services/email-text.ts'

export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
const DAYS: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

// ---- When ----

/** "HH:MM" on that calendar day, `plus` days later. Built from the calendar, so daylight saving never shifts it. */
const clock = (day: TZDate, hhmm: string, plus = 0) => { const [h, m] = hhmm.split(':').map(Number); return new TZDate(day.getFullYear(), day.getMonth(), day.getDate() + plus, h, m, 0, day.timeZone).getTime() }
/** 0 is Sunday. */
export const weekday = (ms: number, timezone: string) => new TZDate(ms, timezone).getDay()
export const dayOf = (ms: number, timezone: string) => format(new TZDate(ms, timezone), 'yyyy-MM-dd')
export const startOfDay = (ms: number, timezone: string, plus = 0) => firstMidnight(clock(new TZDate(ms, timezone), '00:00', plus), timezone)
const noon = (day: string, timezone: string) => { const [y, m, d] = day.split('-').map(Number); return new TZDate(y, m - 1, d, 12, timezone) }

export type Hours = Pick<Sending, 'windows' | 'timezone' | 'startDate' | 'endDate'>
/** `ms` itself when it may send then, or else the next moment it may. Null: never again. */
export function opening(s: Hours, ms: number): number | null {
  const today = dayOf(ms, s.timezone), from = noon(s.startDate && s.startDate > today ? s.startDate : today, s.timezone)
  for (let i = 0; i < 8; i++) {
    const day = new TZDate(from.getFullYear(), from.getMonth(), from.getDate() + i, 12, s.timezone)
    if (s.endDate && format(day, 'yyyy-MM-dd') > s.endDate) return null
    // The first one that is not over yet. Where two overlap, the one that began earlier has it.
    const open = s.windows.filter(w => w.days.includes(DAYS[day.getDay()])).map(w => ({ from: clock(day, w.start), to: clock(day, w.end) })).filter(w => w.from < w.to && ms < w.to).map(w => w.from)
    if (open.length) return Math.max(ms, Math.min(...open))
  }
  return null
}
export const isOpen = (s: Hours, ms: number) => opening(s, ms) === ms
/** In practice a day takes a minute, so a whole automation can be watched. */
export const PRACTICE_DAY = MINUTE
/** That many calendar days later, as soon as the hours open. Null: never again. */
export const dueAfter = (s: Hours, from: number, days: number) => opening(s, startOfDay(from, s.timezone, days))

const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }
/** Minutes it may send on each weekday, overlaps once. */
const minutesOn = (s: Pick<Sending, 'windows'>, day: DayKey) => {
  let until = 0, n = 0
  for (const w of s.windows.filter(w => w.days.includes(day)).map(w => [minutes(w.start), minutes(w.end)]).sort((a, b) => a[0] - b[0])) { n += Math.max(0, w[1] - Math.max(w[0], until)); until = Math.max(until, w[1]) }
  return n
}
/** The weekdays it sends on. */
export const sendingDays = (s: Pick<Sending, 'windows'>) => DAYS.filter(d => minutesOn(s, d) > 0)
/** How many minutes such a day has for sending, on average. */
export const minutesADay = (s: Pick<Sending, 'windows'>) => { const days = sendingDays(s); return days.reduce((n, d) => n + minutesOn(s, d), 0) / (days.length || 1) }

/** At least these minutes, and a little more that is different after every email. */
export const gapAfter = (messageId: string, gapMin: number, extra = gapMin / 2) => Math.round(MINUTE * (gapMin + extra * chance(`gap:${messageId}`)))

// ---- What ----

/** A wording that can go out. One without any text or picture cannot. */
export const usable = (w: Pick<Wording, 'html'>) => /<img/i.test(w.html) || !!toPlain(w.html).trim()
/**
 * The wording for the next email of a step, when `sent` of them went out before. In every round each wording comes up once, in an
 * order that differs, so the split is even and no wording always lands on the same mailbox or time of day.
 */
export function pickWording<W extends Pick<Wording, 'id'>>(stepId: string, all: W[], sent: number): W | undefined {
  const round = Math.floor(sent / all.length)
  return all.map(w => ({ w, at: chance(`${stepId}:${round}:${w.id}`) })).sort((a, b) => a.at - b.at)[sent % all.length]?.w
}

// ---- How long ----

/** Days until everyone got every email, with follow-ups first. `after` is how many people get which step next, `perDay` how many emails fit into each day. */
export function daysToFinish(steps: { waitDays: number }[], left: { fresh: number; after: Map<number, number> }, perDay: (day: number) => number, newPerDay: number | null, days: DayKey[], from: number): number | null {
  if (!days.length || newPerDay === 0) return null
  const due = new Map<number, number[]>()
  const plan = (day: number, step: number, n: number) => { if (step < steps.length && n) { const at = due.get(day) ?? Array(steps.length).fill(0); at[step] += n; due.set(day, at) } }
  let { fresh } = left, last = 0
  for (const [step, n] of left.after) plan(1, step, n)
  const late = Array(steps.length).fill(0) as number[]
  for (let day = 1; day <= 1000; day++) {
    due.get(day)?.forEach((n, step) => { late[step] += n })
    due.delete(day)
    if (!fresh && !due.size && late.every(n => !n)) return last || null
    if (!days.includes(DAYS[(from + day - 1) % 7])) continue
    let room = perDay(day)
    for (let step = steps.length - 1; step > 0; step--) { const n = Math.min(room, late[step]); if (!n) continue; late[step] -= n; room -= n; last = day; plan(day + Math.max(1, steps[step + 1]?.waitDays ?? 1), step + 1, n) }
    const n = Math.min(room, fresh, newPerDay ?? Infinity)
    if (n) { fresh -= n; last = day; plan(day + Math.max(1, steps[1]?.waitDays ?? 1), 1, n) }
  }
  return null
}
