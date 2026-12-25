import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'
import { getPath } from '../../shared/conditions.ts'
import { getAccount } from './settings.ts'

export const inCurrency = (value: number) => value.toLocaleString('en-US', { style: 'currency', currency: getAccount().currency, maximumFractionDigits: value % 1 ? 2 : 0 })
const DATE_KEYS = /(_at|_time|date_of_birth)$/

function display(path: string, value: unknown, timezone: string): string {
  if (value == null) return ''
  if (Array.isArray(value)) return value.map(v => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  // A field called "Drive time" holds 45, not a moment in 1970.
  if (typeof value === 'number' && value > 1e11 && DATE_KEYS.test(path)) return format(new TZDate(value, timezone), 'EEE, MMM d, yyyy h:mm a')
  if (path === 'opportunity.value' && typeof value === 'number') return inCurrency(value)
  return String(value)
}

/** Fills {{contact.first_name}} style tags. {{contact.first_name | there}} uses "there" when the value is blank. */
export function render(template: string | null | undefined, ctx: Record<string, any>): string {
  if (!template) return ''
  const { timezone } = getAccount()
  return template.replace(/\{\{\s*([\w.-]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g, (_, path: string, fallback?: string) =>
    display(path, getPath(ctx, path), timezone) || (fallback ?? '').replace(/^["']|["']$/g, ''))
}

/** Tags used in a template that have no value, so a send can be flagged before it goes out half blank. */
export function missingTags(template: string, ctx: Record<string, any>): string[] {
  const out = new Set<string>()
  for (const m of template.matchAll(/\{\{\s*([\w.-]+)\s*(\|[^}]*)?\}\}/g)) if (!m[2] && !display(m[1], getPath(ctx, m[1]), 'UTC')) out.add(m[1])
  return [...out]
}
