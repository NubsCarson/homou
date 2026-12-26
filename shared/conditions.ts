import type { Condition, ConditionGroup, Operator } from './types.ts'

const DAY = 86_400_000
const isEmpty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0)
/** A webhook's reply can be a whole object. It is read the way a merge tag shows it. */
const text = (v: unknown): string => (Array.isArray(v) ? v.map(text).join(', ') : v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')).trim().toLowerCase()
const list = (v: unknown): string[] => (isEmpty(v) ? [] : Array.isArray(v) ? v.map(text) : [text(v)])
const num = (v: unknown) => (isEmpty(v) ? NaN : Number(v))
const DAY_TEXT = /^(\d{4})-(\d\d)-(\d\d)$/
/** "2026-06-20" is that day here. Date itself would read it as midnight in London. */
const time = (v: unknown) => (isEmpty(v) ? NaN : typeof v === 'number' ? v : new Date(DAY_TEXT.test(String(v)) ? `${v}T00:00` : String(v)).getTime())
const midnight = (ms: number, days = 0) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime() }
/** That many days from now. A calendar day counts as a whole, so today is in the last days as well as in the next. */
const edge = (t: number, days: number, now: number) => (t === midnight(t) ? midnight(now, days) : now + days * DAY)
/** A birthday comes round every year, so the one closest to today counts: the last one or the next. February 29 is the 28th in other years. */
function moment(field: string, actual: unknown, now: number, which: 'last' | 'next') {
  const born = field === 'contact.date_of_birth' && DAY_TEXT.exec(String(actual))
  if (!born) return time(actual)
  const year = new Date(now).getFullYear(), month = Number(born[2])
  const all = [year - 1, year, year + 1].map(y => new Date(y, month - 1, Math.min(Number(born[3]), new Date(y, month, 0).getDate())).getTime())
  return (which === 'next' ? all.find(t => t >= midnight(now)) : all.findLast(t => t <= now))!
}

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')
/** What a phone field of your own holds, which is kept the way it was typed. */
const NUMBER = /^\+?[\d\s().-]{7,}$/
/** A phone number with and without its country code and the way it is shown, so it is found however it is typed. */
const numbers = (ctx: Record<string, any>, field: string) => [getPath(ctx, field), getPath(ctx, `${field}_raw`)].map(digits).filter(Boolean).flatMap(d => [d, d.replace(/^1(?=\d{10}$)/, '')])
function matchesPhone(ctx: Record<string, any>, { field, op, value }: Condition) {
  const typed = digits(value), known = numbers(ctx, field)
  // Something without a digit in it is not a number, and would otherwise be found in every one.
  // Elsewhere people write 020 7946 0958 for +44 20 7946 0958.
  const local = /^0(\d+)$/.exec(typed)?.[1], abroad = local && new RegExp(`${op === 'contains' ? '' : '^\\d{1,3}'}${local}${op === 'is' || op === 'is_not' ? '$' : ''}`)
  const hit = !!typed && known.some(n => (op === 'contains' ? n.includes(typed) : op === 'starts_with' ? n.startsWith(typed) : n === typed) || (abroad && abroad.test(n)))
  return op === 'is_not' ? !hit : hit
}

/** Whether a time of day, "HH:MM", falls in a stretch of the day, which may run past midnight. Null when either is missing. */
function inHours(at: unknown, hours: unknown): boolean | null {
  const { start, end } = (hours ?? {}) as { start?: string; end?: string }
  if (typeof at !== 'string' || !start || !end) return null
  return start <= end ? at >= start && at < end : at >= start || at < end
}

export function getPath(ctx: Record<string, any>, path: string): unknown {
  let value: any = ctx
  for (const part of path.split('.')) {
    if (value == null || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined
    value = value[part]
  }
  return value
}

export function matchesCondition(ctx: Record<string, any>, { field, op, value }: Condition, now = Date.now()): boolean {
  let actual = getPath(ctx, field)
  // Only the day counts, also when a workflow or AI saved it with a time.
  if (field === 'opportunity.expected_close_at' && typeof actual === 'number') actual = midnight(actual)
  if ((field.endsWith('.phone') || (NUMBER.test(text(actual)) && NUMBER.test(text(value)))) && ['is', 'is_not', 'contains', 'starts_with'].includes(op)) return matchesPhone(ctx, { field, op, value })
  switch (op) {
    case 'between': return inHours(actual, value) === true
    case 'not_between': return inHours(actual, value) === false
    case 'is_empty': return isEmpty(actual)
    case 'is_not_empty': return !isEmpty(actual)
    case 'is_true': return actual === true
    case 'is_false': return actual !== true
    case 'is': return Array.isArray(actual) ? list(actual).includes(text(value)) : text(actual) === text(value)
    case 'is_not': return Array.isArray(actual) ? !list(actual).includes(text(value)) : text(actual) !== text(value)
    case 'contains': return !isEmpty(value) && text(actual).includes(text(value))
    case 'not_contains': return !text(actual).includes(text(value))
    case 'starts_with': return !isEmpty(value) && text(actual).startsWith(text(value))
    case 'gt': return num(actual) > num(value)
    case 'lt': return num(actual) < num(value)
    case 'gte': return num(actual) >= num(value)
    case 'lte': return num(actual) <= num(value)
    case 'includes_any': return list(value).some(v => list(actual).includes(v))
    case 'includes_all': return list(value).every(v => list(actual).includes(v))
    case 'includes_none': return !list(value).some(v => list(actual).includes(v))
    case 'before': return time(actual) < time(value)
    case 'after': return time(actual) > time(value)
    case 'in_last_days': { const t = moment(field, actual, now, 'last'); return t >= edge(t, -num(value), now) && t <= edge(t, 0, now) }
    case 'not_in_last_days': { const t = moment(field, actual, now, 'last'); return isEmpty(actual) || t < edge(t, -num(value), now) }
    case 'in_next_days': { const t = moment(field, actual, now, 'next'); return t >= edge(t, 0, now) && t <= edge(t, num(value), now) }
  }
}

export function matches(ctx: Record<string, any>, group: ConditionGroup | null | undefined, now = Date.now()): boolean {
  if (!group?.conditions.length) return true
  const test = (c: Condition) => matchesCondition(ctx, c, now)
  return group.match === 'any' ? group.conditions.some(test) : group.conditions.every(test)
}

/** Stands for whoever asks, in a filter by person. That way a list with "me" in it fits everybody. */
export const ME = 'me'
/** Puts the person who asks in place of "me". `own`: the paths of own fields that hold a teammate. Anywhere else "me" is just a word. */
export function withMe(group: ConditionGroup, id: string, own: string[] = []): ConditionGroup {
  const swap = (v: unknown): unknown => (Array.isArray(v) ? v.map(swap) : v === ME ? id : v)
  return { ...group, conditions: group.conditions.map(c => (c.field.endsWith('.assigned_id') || c.field === 'contact.follower_ids' || own.includes(c.field) ? { ...c, value: swap(c.value) } : c)) }
}

export const OPERATOR_LABELS: Record<Operator, string> = {
  is: 'is', is_not: 'is not', contains: 'contains', not_contains: 'does not contain', starts_with: 'starts with',
  is_empty: 'is empty', is_not_empty: 'is not empty', gt: 'is more than', lt: 'is less than', gte: 'is at least', lte: 'is at most',
  includes_any: 'has any of', includes_all: 'has all of', includes_none: 'has none of',
  before: 'is before', after: 'is after', in_last_days: 'in the last (days)', not_in_last_days: 'not in the last (days)', in_next_days: 'in the next (days)',
  is_true: 'is yes', is_false: 'is no', between: 'is between', not_between: 'is outside',
}
export const NO_VALUE_OPERATORS: Operator[] = ['is_empty', 'is_not_empty', 'is_true', 'is_false']
