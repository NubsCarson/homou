import { addDays, addHours, addMinutes, addMonths, addWeeks, format, getHours, getMinutes, isThisYear, nextMonday, set, startOfDay, startOfWeek } from 'date-fns'
import type { MemberLite } from '@shared/team'
import type { Task, TaskRepeat, TaskView } from '@shared/types'
import { dayLabel, timeLabel } from '@/lib/format'

/** A due date without a time is stored as 11:59 pm, so it only turns overdue once the day is over. */
export const endOfDay = (d: Date | number) => set(d, { hours: 23, minutes: 59, seconds: 0, milliseconds: 0 }).getTime()
export const hasTime = (ms: number) => !(getHours(ms) === 23 && getMinutes(ms) === 59)
export function dueLabel(ms: number, now = Date.now()) {
  const days = Math.round((startOfDay(ms).getTime() - startOfDay(now).getTime()) / 86_400_000)
  const day = days > 1 && days < 7 ? format(ms, 'EEEE') : isThisYear(ms) || days < 7 ? dayLabel(ms) : format(ms, 'MMM d, yyyy')
  return hasTime(ms) ? `${day}, ${timeLabel(ms).replace(':00', '')}` : day
}
export function repeatLabel({ every, n }: TaskRepeat) {
  if (every === 'weekday') return 'Every weekday'
  return n === 1 ? `Every ${every}` : `Every ${n} ${every}s`
}

export type Skip = 'date' | 'repeat' | 'priority'
export type Parsed = { title: string; type: Task['type']; priority: Task['priority']; dueAt: number | null; repeat: TaskRepeat | null; who: string | null }

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const LONG_DAY = DAYS.join('|'), ANY_DAY = `${LONG_DAY}|sun|mon|tues?|wed|thu|thurs?|fri|sat`
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const TIME = String.raw`(?:at\s+)?(?:(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)\b|(\d{1,2}):(\d{2})\b|(noon|midday)\b)`
const PARTS: Record<string, number> = { morning: 9, afternoon: 14, evening: 18, night: 19 }
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }
const TYPES: [RegExp, Task['type']][] = [[/^(?:call|phone|ring)\b/i, 'call'], [/^(?:text|sms|message)\b/i, 'sms'], [/^(?:e-?mail|mail)\b/i, 'email']]

/** Reads one typed line: "call Maya tomorrow 3pm", "send invoice every friday !high". Whatever it understands is taken out of the title. */
export function parseTask(input: string, now = new Date(), skip: Skip[] = []): Parsed {
  let text = ` ${input.trim().replace(/\s+/g, ' ')} `
  const take = (pattern: string, makesSense: (m: RegExpExecArray) => boolean = () => true) => {
    const m = new RegExp(String.raw`(?<=\s)(?:${pattern})(?=[\s,.;!?])`, 'i').exec(text)
    if (!m || !makesSense(m)) return null
    text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ')
    return m
  }
  const today = startOfDay(now)
  const weekday = (name: string) => DAYS.findIndex(d => d.startsWith(name.toLowerCase().slice(0, 3)))
  /** The next such day, not counting today. */
  const upcoming = (day: number) => addDays(today, ((day - today.getDay() + 6) % 7) + 1)

  let priority: Task['priority'] = 'none'
  if (!skip.includes('priority')) {
    const m = take('!(high|medium|low|1|2|3)|(!{1,3})|p([123])|(urgent|high|medium|low) priority|(urgent)')
    const word = (m?.[1] ?? m?.[4] ?? m?.[5])?.toLowerCase()
    const level = m?.[2]?.length ?? { high: 3, urgent: 3, medium: 2, low: 1, 1: 3, 2: 2, 3: 1 }[word ?? m?.[3] ?? '']
    if (m) priority = m[2] ? 'high' : (['none', 'low', 'medium', 'high'] as const)[level ?? 0]
  }

  let repeat: TaskRepeat | null = null
  let day: Date | null = null
  if (!skip.includes('repeat')) {
    let m = take(`every (?:(other)|(\\d{1,2})) (day|week|month|year)s?|every (day|weekday|week|month|year)|(daily|weekly|monthly|yearly)`)
    if (m) repeat = { every: (m[3] ?? m[4] ?? { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[m[5].toLowerCase()]!).toLowerCase() as TaskRepeat['every'], n: m[1] ? 2 : Math.min(52, Math.max(1, Number(m[2] ?? 1))) }
    else if ((m = take(`every (other )?(${ANY_DAY})s?`))) { repeat = { every: 'week', n: m[1] ? 2 : 1 }; day = upcoming(weekday(m[2])) }
  }

  let dueAt: number | null = null
  if (!skip.includes('date')) {
    let m: RegExpExecArray | null
    let hour: number | null = null, minute = 0
    if ((m = take(String.raw`in (\d{1,3}|an?|one|two|three|four|five|six) (minute|min|hour|hr|day|week|month)s?`))) {
      const n = NUMBERS[m[1].toLowerCase()] ?? Number(m[1]), unit = m[2].toLowerCase()
      if (unit.startsWith('min')) dueAt = set(addMinutes(now, n), { seconds: 0, milliseconds: 0 }).getTime()
      else if (unit.startsWith('h')) dueAt = set(addHours(now, n), { seconds: 0, milliseconds: 0 }).getTime()
      else day = unit === 'day' ? addDays(today, n) : unit === 'week' ? addWeeks(today, n) : addMonths(today, n)
    } else if ((m = take('(?:due |by |on )?(today|tonight|tomorrow|tmrw|tmr)(?: (morning|afternoon|evening|night))?'))) {
      day = /^to(day|night)/i.test(m[1]) ? today : addDays(today, 1)
      hour = /tonight/i.test(m[1]) ? PARTS.night : m[2] ? PARTS[m[2].toLowerCase()] : null
    } else if ((m = take(`(?:due |by |on )?(this |next )?(${LONG_DAY})(?: (morning|afternoon|evening|night))?|(?:due |by |on |this )(${ANY_DAY})|(next )(${ANY_DAY})|(${ANY_DAY})(?=\\s*$)|(${ANY_DAY})(?= ${TIME})`))) {
      const target = weekday(m[2] ?? m[4] ?? m[6] ?? m[7] ?? m[8])
      day = upcoming(target)
      // "next friday" means the one in the coming week, not the one two days from now.
      if (/next/i.test(m[1] ?? m[5] ?? '') && day < addWeeks(startOfWeek(today, { weekStartsOn: 1 }), 1)) day = addWeeks(day, 1)
      if (m[3]) hour = PARTS[m[3].toLowerCase()]
    } else if (take('(?:due |by |on )?next week')) day = nextMonday(today)
    else if (take('(?:due |by |on )?next month')) day = set(addMonths(today, 1), { date: 1 })
    else if (take('(?:due |by |on )?this weekend')) day = today.getDay() === 6 ? today : upcoming(6)
    else {
      const read = (month: number, date: number, year?: string) => {
        const at = new Date(year ? Number(year) : today.getFullYear(), month, date)
        if (month < 0 || month > 11 || at.getDate() !== date) return false
        day = !year && at < today ? new Date(today.getFullYear() + 1, month, date) : at
        return true
      }
      const byName = (name: string) => MONTHS.indexOf(name.toLowerCase().slice(0, 3))
      // "1/5" counts as a date only at the end, before a time, or after "on", so "chapter 4/5 of the book" stays as typed.
      void (take(String.raw`(?:due |by |on )?${MONTH} (\d{1,2})(?:st|nd|rd|th)?(?:,? (20\d\d))?`, m => read(byName(m[1]), Number(m[2]), m[3]))
        ?? take(String.raw`(?:due |by |on )?(\d{1,2})(?:st|nd|rd|th)? ${MONTH}(?:,? (20\d\d))?`, m => read(byName(m[2]), Number(m[1]), m[3]))
        ?? take(String.raw`(?:due |by |on )(\d{1,2})/(\d{1,2})(?:/(20\d\d))?|(\d{1,2})/(\d{1,2})(?:/(20\d\d))?(?=\s*$|\s+${TIME})`, m => read(Number(m[1] ?? m[4]) - 1, Number(m[2] ?? m[5]), m[3] ?? m[6])))
    }
    if (dueAt === null) {
      const loose = String.raw`at (\d{1,2})(?::(\d{2}))?`
      if ((m = take(TIME))) {
        if (m[6]) hour = 12
        else if (m[3]) { hour = (Number(m[1]) % 12) + (m[3].toLowerCase().startsWith('p') ? 12 : 0); minute = Number(m[2] ?? 0) }
        else { hour = Number(m[4]); minute = Number(m[5]) }
      } else if ((m = take(loose))) { hour = Number(m[1]); minute = Number(m[2] ?? 0); if (hour >= 1 && hour <= 7) hour += 12 }
      if (hour !== null && hour > 23) hour = null
      if (hour !== null) {
        const at = set(day ?? today, { hours: hour, minutes: minute, seconds: 0, milliseconds: 0 })
        // A time that has already passed today means tomorrow.
        dueAt = (!day && at <= now ? addDays(at, 1) : at).getTime()
      } else if (day) dueAt = endOfDay(day)
      else if (repeat) dueAt = endOfDay(repeat.every === 'weekday' && [0, 6].includes(today.getDay()) ? nextMonday(today) : today)
    }
  }

  let title = text.trim().replace(/\s+([,.;!?])/g, '$1').replace(/(?:[\s,;-]+(?:on|at|by|due|in))?[\s,;-]*$/i, m => (dueAt === null && repeat === null ? m : '')).trim()
  if (!title) title = input.trim()
  title = title[0] ? title[0].toUpperCase() + title.slice(1) : title
  const type = TYPES.find(([re]) => re.test(title))?.[1] ?? 'todo'
  const verb = type === 'todo' ? /\b(?:with|to|for|from)\s+((?:\p{Lu}[\p{L}'-]*\s?){1,3})/u.exec(title)?.[1] : /^\S+\s+(?:(?:back|to)\s+)?(.+?)(?=\s+(?:about|re|regarding|on|with|for|to|and|the|that|before|after|if|a|an|her|his|their)\b|[,:;.?!-]|$)/i.exec(title)?.[1]
  return { title, type, priority, dueAt, repeat, who: verb?.trim() || null }
}

/** What is typed where only a date belongs: "tomorrow 3pm", "every friday". Null when any part of it is not one, so a typo never ends up as another day. */
export function readDue(text: string, now = new Date()) {
  // With nothing else in it, only the word in front is left as the title.
  const { title, dueAt, repeat } = parseTask(`x ${text}`, now, ['priority'])
  return title === 'X' && dueAt ? { dueAt, repeat } : null
}

/** "@kim" is for that teammate, and goes out of the words. Only when it can be nobody else, or it stays as it was typed. */
export function forWhom(text: string, team: Pick<MemberLite, 'id' | 'name' | 'status'>[]): { rest: string; assignedId?: string } {
  for (const m of text.matchAll(/(?<=^|\s)@([\p{L}'’-]+)(?:\s+(\p{L}[\p{L}'’-]*))?/gu)) {
    const first = m[1].toLowerCase(), here = team.filter(p => p.status === 'active' || p.status === 'invited').map(p => ({ id: p.id, words: p.name.toLowerCase().split(/\s+/) })), fits = here.filter(p => p.words[0] === first)
    // Two Kims: "@kim lee" says which.
    const full = m[2] && fits.find(p => p.words.at(-1) === m[2].toLowerCase()), found = full || (fits.length === 1 ? fits[0] : undefined)
    if (found) return { rest: `${text.slice(0, m.index)}${text.slice(m.index + (full ? m[0].length : m[1].length + 1))}`.replace(/\s+/g, ' ').trim(), assignedId: found.id }
  }
  return { rest: text }
}

/** What a new task is made of, apart from its words. */
export type Filled = Partial<Pick<TaskView, 'contactId' | 'contactName' | 'companyName' | 'opportunityId' | 'opportunityName' | 'dueAt' | 'type' | 'priority' | 'repeat' | 'description' | 'assignedId'>> & { /** Someone who is not in the CRM yet. */ typed?: string }
/**
 * Fills in the rest of a new task from its words. What was filled in by hand stays, and a part that was emptied by hand
 * goes back into the title: "Watch Tomorrow Never Dies" is not due tomorrow. `start` is what the row began with.
 */
export function understand(text: string, hand: Filled, start: Filled = {}, now = new Date(), team: Pick<MemberLite, 'id' | 'name' | 'status'>[] = []) {
  const { rest, assignedId } = forWhom(text, team), p = parseTask(rest, now, [...(hand.dueAt === null ? ['date' as const] : []), ...(hand.repeat === null ? ['repeat' as const] : []), ...(hand.priority === 'none' ? ['priority' as const] : [])])
  const chosen = { ...start, ...hand }, byHand = hand.contactId !== undefined || !!hand.typed || !!start.contactId
  return {
    ...chosen, title: p.title,
    dueAt: hand.dueAt !== undefined ? hand.dueAt : p.dueAt ?? start.dueAt ?? null,
    repeat: hand.repeat !== undefined ? hand.repeat : p.repeat,
    type: hand.type ?? (p.type === 'todo' ? start.type : p.type) ?? 'todo',
    priority: hand.priority ?? (p.priority === 'none' ? start.priority : p.priority) ?? 'none',
    ...((hand.assignedId !== undefined || assignedId) && { assignedId: hand.assignedId !== undefined ? hand.assignedId : assignedId }),
    /** Whom the words name, to look up. */
    who: !byHand && p.who && p.who.length > 1 ? p.who : null,
  }
}
/** Only a whole first, last or full name counts, so "call the bank" means nobody. */
export function named<T extends { name: string }>(people: T[], who: string) {
  const w = who.toLowerCase()
  return people.filter(c => { const name = c.name.toLowerCase(); return name === w || name.split(' ').includes(w) || (w.includes(' ') && name.startsWith(w)) })
}
