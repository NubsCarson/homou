/**
 * When something can be booked. The CRM and the public booking page both use this one file, so they can never disagree.
 * It imports nothing, because it also runs on Cloudflare, where every millisecond counts.
 */
const MINUTE = 60_000, DAY = 86_400_000
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

const formats = new Map<string, Intl.DateTimeFormat>()
/** What the clock on the wall says at a moment, as if it were UTC. */
function wall(ms: number, timezone: string) {
  let format = formats.get(timezone)
  if (!format) formats.set(timezone, format = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }))
  const [month, day, year, hour, minute, second] = format.format(ms).match(/\d+/g)!.map(Number)
  return Date.UTC(year, month - 1, day, hour, minute, second)
}
const offsetAt = (ms: number, timezone: string) => wall(ms, timezone) - Math.floor(ms / 1000) * 1000
/**
 * The moment a clock on the wall shows this time. `wanted` is that time as if it were UTC. A time that is skipped when the
 * clocks go forward becomes the one an hour later. One that comes twice means the first.
 */
function moment(wanted: number, timezone: string) {
  const first = wanted - offsetAt(wanted - DAY, timezone), second = wanted - offsetAt(wanted + DAY, timezone)
  return first !== second && wall(first, timezone) !== wanted && wall(second, timezone) === wanted ? second : first
}
/** "2027-01-05", the day it is somewhere at a moment. */
export const dayIn = (ms: number, timezone: string) => new Date(wall(ms, timezone)).toISOString().slice(0, 10)
/** Midnight at the start of a "2027-01-05" day. */
export const dayStart = (day: string, timezone: string) => moment(Date.parse(`${day}T00:00:00Z`), timezone)

export type SlotRules = {
  id: string
  /** Weekly hours and days off are in this timezone. */
  timezone: string
  durationMin: number
  intervalMin: number
  bufferBeforeMin: number
  bufferAfterMin: number
  minNoticeMin: number
  maxDaysAhead: number
  /** How many people can share one time. */
  perSlot: number
  availability: Partial<Record<(typeof DAY_KEYS)[number], { start: string; end: string }[]>>
  /** Hours of single days, by "2027-01-05". When it is there only these days are open, and the weekly hours do not count. */
  dates?: Record<string, { start: string; end: string }[]>
  daysOff: { from: string; to: string }[]
  /** Most appointments with people in a day. */
  dailyLimit: number | null
}
/** `person`: with somebody. Without one it is time the owner blocked. The free time is what its own calendar wants around it. */
export type Booked = { calendarId: string; startAt: number; endAt: number; person: boolean; beforeMin: number; afterMin: number }
export type Busy = { startAt: number; endAt: number }

/** How many appointments with people a type has on each day. */
function countDays({ id, timezone }: SlotRules, booked: Booked[]) {
  const perDay = new Map<string, number>()
  for (const b of booked) if (b.calendarId === id && b.person) { const day = dayIn(b.startAt, timezone); perDay.set(day, (perDay.get(day) ?? 0) + 1) }
  return perDay
}
/** Start times that can be booked between two moments, in order. */
export function openSlots(rules: SlotRules, taken: { booked: Booked[]; busy: Busy[] }, from: number, to: number, now: number): number[] {
  const { timezone } = rules, length = rules.durationMin * MINUTE, step = Math.max(5, rules.intervalMin) * MINUTE
  const start = Math.max(from, now + rules.minNoticeMin * MINUTE), end = Math.min(to, now + rules.maxDaysAhead * DAY)
  if (start > end) return []
  const perDay = rules.dailyLimit ? countDays(rules, taken.booked) : new Map<string, number>()
  const out = new Set<number>(), offsets = new Map<number, number>()
  const offset = (ms: number) => { let o = offsets.get(ms); if (o === undefined) offsets.set(ms, o = offsetAt(ms, timezone)); return o }
  // Days are counted on the calendar, because some are 23 or 25 hours long. Hours that open late at night can run into the next one.
  for (let midnight = Math.floor(wall(start, timezone) / DAY) * DAY; ; midnight += DAY) {
    // The same on both sides of the day means that the clocks do not change in it. Asking once a day instead of ten times is most of the work saved.
    const before = offset(midnight - DAY), steady = before === offset(midnight + 2 * DAY)
    const at = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number), wanted = midnight + (h * 60 + m) * MINUTE; return steady ? wanted - before : moment(wanted, timezone) }
    const opens = at('00:00')
    if (opens > end) break
    const day = new Date(midnight).toISOString().slice(0, 10)
    if (rules.daysOff.some(d => d.from <= day && day <= d.to) || (perDay.get(day) ?? 0) >= (rules.dailyLimit ?? Infinity)) continue
    const blocks = (rules.dates ? rules.dates[day] : rules.availability[DAY_KEYS[new Date(midnight).getUTCDay()]]) ?? []
    if (!blocks.length) continue
    // Half a day more on both sides covers the longest free time around an appointment.
    const near = <T extends Busy>(all: T[]) => all.filter(b => b.startAt < opens + 2 * DAY && b.endAt > opens - DAY)
    const booked = near(taken.booked), busy = near(taken.busy)
    for (const block of blocks) {
      const close = at(block.end)
      for (let s = at(block.start); s + length <= close; s += step) {
        const e = s + length
        if (s < start || s > end) continue
        const lo = s - rules.bufferBeforeMin * MINUTE, hi = e + rules.bufferAfterMin * MINUTE
        if (busy.some(b => b.startAt < hi && b.endAt > lo)) continue
        // The gap applies both around the new time and around what is already booked.
        const clash = booked.filter(b => (b.startAt < hi && b.endAt > lo) || (b.startAt - b.beforeMin * MINUTE < e && b.endAt + b.afterMin * MINUTE > s))
        // An appointment without a person is time the owner blocked, so nobody can share it.
        if (clash.length && !(clash.length < rules.perSlot && clash.every(b => b.calendarId === rules.id && b.startAt === s && b.person))) continue
        out.add(s)
      }
    }
  }
  return [...out].sort((a, b) => a - b)
}

// ---- With a team ----

/** Days somebody does not work. With `hours` they do, at other hours than usual, and can be booked then also when the type is closed that day. */
export type DayOff = { from: string; to: string; hours?: { start: string; end: string }[] }
export const dayOffOn = (off: DayOff[], day: string) => off.find(d => d.from <= day && day <= d.to)
/** When a teammate works. Without hours of their own, whenever the type is open. */
export type WorkHours = { timezone: string; hours: SlotRules['availability'] | null; off: DayOff[]; awayUntil: number | null }
/**
 * When somebody does not work, as taken time. Free time around an appointment may reach into the evening, the same as it does with the hours of a type, so it is taken
 * off here: openSlots adds it to everything that is taken.
 */
export function notWorking(p: WorkHours, from: number, to: number, { bufferBeforeMin, bufferAfterMin }: Pick<SlotRules, 'bufferBeforeMin' | 'bufferAfterMin'>): Busy[] {
  const out: Busy[] = [], closed = (startAt: number, endAt: number) => { if (endAt > startAt) out.push({ startAt: startAt + bufferAfterMin * MINUTE, endAt: endAt - bufferBeforeMin * MINUTE }) }
  if ((p.awayUntil ?? 0) > from) closed(from, p.awayUntil!)
  if (!p.hours && !p.off.length) return out
  for (let midnight = Date.parse(dayIn(from, p.timezone)); ; midnight += DAY) {
    const at = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return moment(midnight + (h * 60 + m) * MINUTE, p.timezone) }
    const day = new Date(midnight).toISOString().slice(0, 10), end = at('24:00')
    let open = at('00:00')
    if (open >= to) return out
    const other = dayOffOn(p.off, day), works = other ? other.hours ?? [] : p.hours ? p.hours[DAY_KEYS[new Date(midnight).getUTCDay()]] ?? [] : [{ start: '00:00', end: '24:00' }]
    for (const w of [...works].sort((a, b) => a.start.localeCompare(b.start))) { closed(open, at(w.start)); open = Math.max(open, at(w.end)) }
    closed(open, end)
  }
}
/** A teammate and what is in their way: their calendars, and when they do not work. `own`: the days on which they work at other hours. */
export type Seat = { id: string; busy: Busy[]; own?: Pick<WorkHours, 'timezone' | 'off'> }
const eachDay = ({ from, to }: DayOff) => Array.from({ length: Math.min(366, Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1) }, (_, i) => new Date(Date.parse(from) + i * DAY).toISOString().slice(0, 10))
/**
 * Start times of a type that is with somebody of the team, in order, and who has time at each. `booked` says who is in it. `together`: only when all of them have time.
 * The most per day is for the type, so everybody's appointments count for it.
 */
export function openWith(rules: SlotRules, seats: Seat[], together: boolean, booked: (Booked & { who: string[] })[], from: number, to: number, now: number): Map<number, string[]> {
  const full = rules.dailyLimit ? [...countDays(rules, booked)].filter(([, n]) => n >= rules.dailyLimit!).map(([day]) => ({ from: day, to: day })) : [], all = { ...rules, dailyLimit: null, daysOff: [...rules.daysOff, ...full] }
  const out = new Map<number, string[]>()
  for (const { id, busy, own } of seats) {
    const taken = { booked: booked.filter(b => b.who.includes(id)), busy }, days = own?.off.filter(d => d.hours) ?? [], slots = openSlots(days.length ? { ...all, daysOff: [...all.daysOff, ...days] } : all, taken, from, to, now)
    if (days.length) slots.push(...openSlots({ ...all, timezone: own!.timezone, dates: Object.fromEntries(days.flatMap(d => eachDay(d).map(day => [day, d.hours!]))) }, taken, from, to, now))
    for (const s of new Set(slots)) out.set(s, [...out.get(s) ?? [], id])
  }
  return new Map([...out].filter(([, who]) => !together || who.length === seats.length).sort((a, b) => a[0] - b[0]))
}
/** How often somebody had their turn, and when the last time was. */
export type Turn = { id: string; share: number; priority: number; given: number; at: number }
/** Whose turn it is among those who have time. The same order as `nextPerson` in the CRM, for the page, which cannot ask it. */
export const whoseTurn = (all: Turn[], by: 'free' | 'even') => all.filter(p => p.share > 0).map((p, i) => ({ p, i })).sort((a, b) => (by === 'free' ? a.p.priority - b.p.priority : (a.p.given + 1) / a.p.share - (b.p.given + 1) / b.p.share) || a.p.at - b.p.at || a.i - b.i)[0]?.p.id

/** Joined up and in order, which is shorter and says nothing about how many events there are. */
export function joinBusy(all: Busy[]): Busy[] {
  const out: Busy[] = []
  for (const b of [...all].sort((x, y) => x.startAt - y.startAt)) {
    const last = out.at(-1)
    if (last && b.startAt <= last.endAt) last.endAt = Math.max(last.endAt, b.endAt)
    else out.push({ startAt: b.startAt, endAt: b.endAt })
  }
  return out
}

// ---- Google events ----

type When = { date?: string; dateTime?: string }
/** What is needed of an event as Google's API gives it. */
export type EventTimes = { id: string; status?: string; transparency?: string; eventType?: string; start?: When; end?: When; attendees?: { self?: boolean; responseStatus?: string }[] }
/** All-day events only have days. They count in the owner's timezone, and their end day is not part of them. */
export function eventTimes(e: EventTimes, timezone: string): Busy {
  const at = (when: When | undefined) => (when?.dateTime ? Date.parse(when.dateTime) : dayStart(when!.date!, timezone))
  const startAt = at(e.start)
  return { startAt, endAt: Math.max(at(e.end), startAt + MINUTE) }
}
/** Not when it is marked as free or the owner said no to it. */
export const eventIsBusy = (e: EventTimes) => e.status !== 'cancelled' && e.eventType !== 'workingLocation' && e.transparency !== 'transparent' && !e.attendees?.some(p => p.self && p.responseStatus === 'declined')
/** Our events get an id made from the appointment's, so creating one twice is impossible, whoever does it. */
export const eventIdFor = (appointmentId: string) => `crm${appointmentId.replaceAll('-', '')}`
