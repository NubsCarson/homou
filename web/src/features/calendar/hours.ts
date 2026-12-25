import { TZDate } from '@date-fns/tz'
import { addDays, format } from 'date-fns'
import type { BookingRules } from '@shared/inputs'
import type { AppointmentView, Calendar, DayKey, GoogleEvent } from '@shared/types'

export const DAY_KEYS: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
export type Range = [start: number, end: number]

/** When at least one of these types can be booked, joined up and in order. Hours are kept in the account's timezone, which may not be this computer's. */
export function openHours(types: Pick<Calendar, 'availability'>[], daysOff: BookingRules['daysOff'], from: number, to: number, timezone: string): Range[] {
  const found: Range[] = []
  for (let day = new TZDate(from, timezone); ; day = addDays(day, 1)) {
    const at = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return new TZDate(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, timezone).getTime() }
    if (at('00:00') >= to) break
    const key = format(day, 'yyyy-MM-dd')
    if (daysOff.some(d => d.from <= key && key <= d.to)) continue
    for (const type of types) for (const r of type.availability[DAY_KEYS[day.getDay()]] ?? []) found.push([at(r.start), at(r.end)])
  }
  const joined: Range[] = []
  for (const [start, end] of found.sort((a, b) => a[0] - b[0])) {
    const last = joined.at(-1)
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else joined.push([start, end])
  }
  return joined
}
/** The gaps between open hours, for shading. */
export function closedHours(open: Range[], from: number, to: number): Range[] {
  const out: Range[] = []
  let at = from
  for (const [start, end] of open) {
    if (start > at) out.push([at, Math.min(start, to)])
    at = Math.max(at, end)
  }
  if (at < to) out.push([at, to])
  return out
}

export const isLive = (status: AppointmentView['status']) => status !== 'cancelled' && status !== 'invalid'
type Taken = { title: string; startAt: number; endAt: number }
/** What a time would run into. Google events only count when they are marked busy. */
export function findConflicts(time: { id?: string | null; startAt: number; endAt: number }, appointments: AppointmentView[] = [], google: GoogleEvent[] = []): Taken[] {
  const hit = (t: Taken) => t.startAt < time.endAt && t.endAt > time.startAt
  return [...appointments.filter(a => a.id !== time.id && isLive(a.status) && hit(a)), ...google.filter(g => g.busy && hit(g))]
}
/** What someone booked over without knowing, because the page had not heard of it yet. Sharing a time that several may have is no clash. */
export function clashOf(a: AppointmentView, appointments: AppointmentView[] = [], google: GoogleEvent[] = [], types: Pick<Calendar, 'id' | 'perSlot' | 'conflictIds'>[] = []): Taken | undefined {
  if (a.source !== 'booking' || !isLive(a.status) || a.endAt < Date.now()) return
  const type = types.find(t => t.id === a.calendarId), counts = (g: GoogleEvent) => !type?.conflictIds || type.conflictIds.includes(g.calendarId ?? 'main/primary')
  return findConflicts(a, appointments.filter(b => !(b.calendarId === a.calendarId && b.startAt === a.startAt && b.contactId && (type?.perSlot ?? 1) > 1)), google.filter(counts))[0]
}
