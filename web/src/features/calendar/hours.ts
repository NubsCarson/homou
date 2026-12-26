import { TZDate } from '@date-fns/tz'
import { addDays, format } from 'date-fns'
import type { BookingRules } from '@shared/inputs'
import type { GoogleEventView } from '@shared/booking'
import { FIRST_ID } from '@shared/team'
import type { AppointmentView, Calendar, DayKey } from '@shared/types'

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
type Google = Omit<GoogleEventView, 'memberId'> & { memberId?: string | null }
/** Who of the team is in it. What has nobody is from before there was a team, so it is the first person's. */
export const peopleIn = (a: Partial<Pick<AppointmentView, 'assignedId' | 'withIds'>>) => [a.assignedId ?? FIRST_ID, ...a.withIds ?? []]
/** What a time would run into. Google events only count when they are marked busy. `who`: only what is in the way of these teammates. */
export function findConflicts(time: { id?: string | null; startAt: number; endAt: number; who?: string[] }, appointments: AppointmentView[] = [], google: Google[] = []): Taken[] {
  const hit = (t: Taken) => t.startAt < time.endAt && t.endAt > time.startAt, theirs = (ids: string[]) => !time.who || ids.some(id => time.who!.includes(id))
  // What is in a colleague's own calendar is only ever "Busy".
  return [...appointments.filter(a => a.id !== time.id && isLive(a.status) && hit(a) && theirs(peopleIn(a))), ...google.filter(g => g.busy && hit(g) && theirs([g.memberId ?? FIRST_ID])).map(g => (g.title === 'Busy' ? { ...g, title: 'something else' } : g))]
}
/** What someone booked over without knowing, because the page had not heard of it yet. Sharing a time that several may have is no clash. */
export function clashOf(a: AppointmentView, appointments: AppointmentView[] = [], google: Google[] = [], types: Pick<Calendar, 'id' | 'perSlot' | 'conflictIds'>[] = []): Taken | undefined {
  if (a.source !== 'booking' || !isLive(a.status) || a.endAt < Date.now()) return
  const type = types.find(t => t.id === a.calendarId), counts = (g: Google) => !type?.conflictIds || type.conflictIds.includes(g.calendarId ?? 'main/primary')
  return findConflicts({ ...a, who: peopleIn(a) }, appointments.filter(b => !(b.calendarId === a.calendarId && b.startAt === a.startAt && b.contactId && (type?.perSlot ?? 1) > 1)), google.filter(counts))[0]
}
